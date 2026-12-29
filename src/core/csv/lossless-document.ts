// SPDX-License-Identifier: MIT
import {
  FIELD_STRIDE,
  FLAG_MALFORMED,
  FLAG_QUOTED,
  RECORD_STRIDE,
  materializeDiagnostics,
  asciiString,
  detectDelimiter,
  unescapeQuotedBytes,
  type DelimiterId,
  type Diagnostic,
  type FieldNode,
  type ParsedIndex,
} from './byte-csv-parser';
import { getCsvEngine } from './engine';
import {
  decodeBytes,
  decodesCleanly,
  detectEncoding,
  hasUtf8Bom,
  isUtf16,
  startsWithBom,
  type EncodingId,
} from './encoding';
import { countLeadingNoteRows } from './leading-notes';
import { readRecords, type JsonlEdit, type JsonlProblem, type JsonlTable } from './jsonl';
import { deletedRanges, deletionProblem, type RowDeletionCheck } from './row-deletion';
import { utf16ToTableBytes } from './utf16';
import type { SheetFilter } from '../workbook/filter';
import type { SheetSort } from '../workbook/sort';

export interface DocumentInterpretation {
  encoding: EncodingId;
  hasBom: boolean;
  delimiter: DelimiterId;
}

/** The bytes the engine reads for a file in `encoding`: the file's own, except for UTF-16 (see `utf16.ts`). */
function tableBytesOf(bytes: Uint8Array, encoding: EncodingId): Uint8Array {
  return isUtf16(encoding) ? utf16ToTableBytes(bytes, encoding) : bytes;
}

export interface RecordSpan {
  start: number;
  end: number;
  termStart: number;
  termEnd: number;
  fieldCount: number;
}

/** Cap on the number of lazily materialized FieldNodes kept in memory. */
const FIELD_CACHE_LIMIT = 100_000;

/**
 * A byte-preserving CSV document. The original bytes are kept verbatim and
 * edits are stored as an overlay keyed by cell position, so a document with
 * no edits can always be saved as the exact original byte sequence.
 *
 * Deleted rows are a second overlay: a flag per record of the original
 * parse. Every public row number is a *visible* row — the rows that remain,
 * numbered from 0 — so callers never see a deleted row. Edits are keyed by
 * the original record, so an edit in a deleted row comes back when the row
 * is restored (see knowledge/domains/csv-preservation-guarantee.md).
 *
 * Structure comes from the byte-level engine (Rust/WASM, with a JS fallback)
 * as flat offset arrays; cell values are decoded lazily so files with
 * hundreds of thousands of rows do not materialize millions of strings.
 *
 * The engine reads the *table bytes*: the file's own bytes, except that a
 * UTF-16 file is read through a one-to-one UTF-8 form of it (`utf16.ts`).
 * Every offset in this class is one into the table bytes; `serializer.ts`
 * edits them and turns the result back into the file's encoding.
 *
 * A JSON Lines file, or a JSON array of objects, is such a document too: its
 * table bytes are a CSV made from its records, whose first row holds the
 * keys, and a save goes through {@link jsonl} instead (`jsonl.ts`).
 */
export class LosslessDocument {
  readonly kind = 'csv' as const;
  /** The file, exactly as read. */
  readonly bytes: Uint8Array;
  /** What the engine reads: `bytes`, or for a UTF-16 file its UTF-8 form, or for a JSONL file or a JSON array its table. */
  readonly tableBytes: Uint8Array;
  /** The encoding of the file. */
  readonly encoding: EncodingId;
  /** The encoding of {@link tableBytes}: the file's own, or UTF-8 for a UTF-16 file. */
  readonly tableEncoding: EncodingId;
  /** The records of a JSON Lines file or a JSON array, which a save writes back into; null for CSV and TSV. */
  readonly jsonl: JsonlTable | null;
  readonly hasBom: boolean;
  readonly delimiter: DelimiterId;
  readonly lineEndings: ParsedIndex['lineEndings'];
  readonly hasFinalNewline: boolean;
  readonly bomLength: number;
  /** Highest field count over all records of the original parse. */
  private readonly allColumnCount: number;
  /** Name of the engine that parsed this document ('wasm' or 'js'). */
  readonly engineName: string;
  /**
   * The table's sort and filter (the Data menu). They only change
   * which rows show and in what order: they are never written to the file,
   * so saving gives the same bytes with or without them. Set through
   * `AppState` (`setSort` / `setFilter`), never directly.
   */
  sort: SheetSort | null = null;
  filter: SheetFilter | null = null;
  /** Bumped on every value change, so views can cache per revision. */
  private revision = 0;

  private readonly index: ParsedIndex;
  private readonly edits = new Map<string, string>();
  private readonly fieldCache = new Map<number, FieldNode>();
  private diagnosticsCache: Diagnostic[] | null = null;
  private diagnosticsByField: Map<string, Diagnostic[]> | null = null;
  private undecodableCache: boolean | null = null;
  /** One flag per record (original numbering), 1 when deleted; null until a row is deleted. */
  private deletedFlags: Uint8Array | null = null;
  private deletedTotal = 0;
  /** Visible row → record while any row is deleted (rebuilt lazily). */
  private survivorsCache: Uint32Array | null = null;
  private columnCountCache: number | null = null;
  private liveDiagnosticsCache: Diagnostic[] | null = null;
  /**
   * Rows of notes above the table in the original parse (`countLeadingNoteRows`):
   * the field-count check measures rows against the row after them.
   */
  private readonly noteRecords: number;

  /** `source` holds the table bytes when the caller already has them, or the records of a JSONL file or a JSON array. */
  constructor(
    bytes: Uint8Array,
    interpretation: DocumentInterpretation,
    source: Uint8Array | JsonlTable = tableBytesOf(bytes, interpretation.encoding),
  ) {
    const jsonl = 'tableBytes' in source ? source : null;
    const tableBytes = 'tableBytes' in source ? source.tableBytes : source;
    this.bytes = bytes;
    this.tableBytes = tableBytes;
    this.jsonl = jsonl;
    this.encoding = interpretation.encoding;
    this.tableEncoding = isUtf16(this.encoding) ? 'utf-8' : this.encoding;
    this.hasBom = interpretation.hasBom;
    this.delimiter = interpretation.delimiter;
    const engine = getCsvEngine();
    this.engineName = engine.name;
    this.index = engine.parseIndex(tableBytes, this.delimiter, this.tableEncoding === 'utf-8');
    this.lineEndings = (jsonl ?? this.index).lineEndings;
    this.hasFinalNewline = (jsonl ?? this.index).hasFinalNewline;
    this.bomLength = jsonl ? (this.hasBom ? 3 : 0) : this.index.bomLength;
    let maxFields = 0;
    const records = this.index.records;
    for (let i = RECORD_STRIDE - 1; i < records.length; i += RECORD_STRIDE) {
      if (records[i] > maxFields) maxFields = records[i];
    }
    this.allColumnCount = maxFields;
    this.noteRecords = jsonl ? 0 : countLeadingNoteRows(tableBytes, this.index);
  }

  static fromBytes(bytes: Uint8Array, interpretation?: Partial<DocumentInterpretation>): LosslessDocument {
    const detected = detectEncoding(bytes);
    const encoding = interpretation?.encoding ?? detected.encoding;
    const tableBytes = tableBytesOf(bytes, encoding);
    return new LosslessDocument(
      bytes,
      {
        encoding,
        hasBom: interpretation?.hasBom ?? startsWithBom(bytes, encoding),
        delimiter: interpretation?.delimiter ?? detectDelimiter(tableBytes),
      },
      tableBytes,
    );
  }

  /**
   * A JSON Lines file, or a JSON array of objects, as a table (`jsonl.ts`), or why it cannot be one.
   * `known` names columns to have first whether or not the file has them.
   */
  static fromRecords(
    bytes: Uint8Array,
    format: JsonlTable['format'],
    known?: readonly string[],
  ): { ok: true; doc: LosslessDocument } | { ok: false; problem: JsonlProblem } {
    const read = readRecords(bytes, format, known);
    if (!read.ok) {
      return read;
    }
    const interpretation = { encoding: 'utf-8', hasBom: hasUtf8Bom(bytes), delimiter: ',' } as const;
    return { ok: true, doc: new LosslessDocument(bytes, interpretation, read.table) };
  }

  /**
   * The document a save of this one wrote as `bytes`, in `encoding`: read as
   * this one was, with the same delimiter, or the same columns in a JSONL file or a JSON array.
   */
  reread(bytes: Uint8Array, encoding: EncodingId = this.encoding): LosslessDocument {
    if (this.jsonl === null) {
      return LosslessDocument.fromBytes(bytes, { encoding, delimiter: this.delimiter });
    }
    const { format, keys } = this.jsonl;
    const read = LosslessDocument.fromRecords(bytes, format, keys);
    if (!read.ok) {
      throw new Error(`the saved ${format} file does not read back (${read.problem.kind})`);
    }
    return read.doc;
  }

  /** Reinterpret the same original bytes with a different encoding or delimiter. Edits and deleted rows are not carried over. */
  reinterpret(interpretation: Partial<DocumentInterpretation>): LosslessDocument {
    return new LosslessDocument(this.bytes, {
      encoding: interpretation.encoding ?? this.encoding,
      hasBom: interpretation.encoding ? startsWithBom(this.bytes, interpretation.encoding) : this.hasBom,
      delimiter: interpretation.delimiter ?? this.delimiter,
    });
  }

  /** Rows that remain: the records of the original parse less the deleted ones. */
  get rowCount(): number {
    return this.recordCount - this.deletedTotal;
  }

  /** Records in the original parse, deleted ones included. */
  get recordCount(): number {
    return this.index.records.length / RECORD_STRIDE;
  }

  /** Highest field count over the rows that remain. */
  get columnCount(): number {
    if (this.deletedTotal === 0) {
      return this.allColumnCount;
    }
    if (this.columnCountCache === null) {
      const records = this.index.records;
      let max = 0;
      for (const record of this.survivors()) {
        const count = records[record * RECORD_STRIDE + 5];
        if (count > max) max = count;
      }
      this.columnCountCache = max;
    }
    return this.columnCountCache;
  }

  /**
   * How many rows at the top are notes above the table that remain
   * (`countLeadingNoteRows`; deleted ones left out): rows 0 to this count,
   * less one, are notes. 0 when there are none.
   */
  get leadingNoteRows(): number {
    if (this.deletedFlags === null) {
      return this.noteRecords;
    }
    let rows = 0;
    for (let record = 0; record < this.noteRecords; record++) {
      if (this.deletedFlags[record] === 0) rows += 1;
    }
    return rows;
  }

  /** Number of fields in one row (0 for out-of-range rows). */
  fieldCount(row: number): number {
    const record = this.recordOf(row);
    if (record < 0 || record >= this.recordCount) {
      return 0;
    }
    return this.index.records[record * RECORD_STRIDE + 5];
  }

  /** Byte spans of one row's record in the table bytes, including its terminator. */
  recordSpan(row: number): RecordSpan | null {
    const record = this.recordOf(row);
    if (record < 0 || record >= this.recordCount) {
      return null;
    }
    return this.spanOfRecord(record);
  }

  private spanOfRecord(record: number): RecordSpan {
    const base = record * RECORD_STRIDE;
    const records = this.index.records;
    return {
      start: records[base],
      end: records[base + 1],
      termStart: records[base + 2],
      termEnd: records[base + 3],
      fieldCount: records[base + 5],
    };
  }

  /**
   * Structural diagnostics (materialized lazily from the parse index), with
   * row numbers of the rows that remain; those in deleted rows are left out.
   * They describe the file as opened: a field-count mismatch is counted
   * against the original first row, or the table's first row when notes
   * stand above it (`countLeadingNoteRows`), until the next save reparses.
   */
  get diagnostics(): Diagnostic[] {
    const all = this.originalDiagnostics();
    if (this.deletedTotal === 0) {
      return all;
    }
    this.liveDiagnosticsCache ??= all.flatMap((d) => {
      const row = this.rowOfRecord(d.row - 1);
      return row < 0 ? [] : [{ ...d, row: row + 1 }];
    });
    return this.liveDiagnosticsCache;
  }

  private originalDiagnostics(): Diagnostic[] {
    if (!this.diagnosticsCache) {
      const parsed = materializeDiagnostics(this.index);
      // The engines count every row against row 1. With notes above the
      // table, row 1 is a note: count the table's rows against its first
      // row instead, and the notes against nothing. The engines report
      // field counts after every other diagnostic, so the order holds.
      this.diagnosticsCache =
        this.noteRecords === 0
          ? parsed
          : [
              ...parsed.filter((d) => d.type !== 'inconsistent-field-count'),
              ...this.tableFieldCountDiagnostics(),
            ];
    }
    return this.diagnosticsCache;
  }

  /** Field-count mismatches against the table's first row, the one after the notes. */
  private tableFieldCountDiagnostics(): Diagnostic[] {
    const records = this.index.records;
    const total = this.recordCount;
    const first = this.noteRecords;
    const expected = records[first * RECORD_STRIDE + 5];
    const out: Diagnostic[] = [];
    for (let record = first + 1; record < total; record++) {
      const actual = records[record * RECORD_STRIDE + 5];
      if (actual !== expected) {
        out.push({
          row: record + 1,
          column: 1,
          type: 'inconsistent-field-count',
          expected,
          actual,
          reference: first + 1,
        });
      }
    }
    return out;
  }

  /** Number of structural diagnostics (without materializing them while no row is deleted and no notes stand above the table). */
  get diagnosticCount(): number {
    return this.deletedTotal === 0 && this.noteRecords === 0
      ? this.index.diagnostics.length / 5
      : this.diagnostics.length;
  }

  /** Structural diagnostics attached to one field (row/col are 0-based). */
  getFieldDiagnostics(row: number, col: number): Diagnostic[] {
    if (!this.diagnosticsByField) {
      const map = new Map<string, Diagnostic[]>();
      for (const d of this.originalDiagnostics()) {
        const key = `${d.row - 1},${d.column - 1}`;
        const list = map.get(key);
        if (list) {
          list.push(d);
        } else {
          map.set(key, [d]);
        }
      }
      this.diagnosticsByField = map;
    }
    return this.diagnosticsByField.get(`${this.recordOf(row)},${col}`) ?? [];
  }

  /**
   * Materialize one field lazily: offsets come from the flat index, the
   * value is decoded on demand and cached (bounded cache).
   */
  getField(row: number, col: number): FieldNode | null {
    const fieldIndex = this.fieldIndexOf(this.recordOf(row), col);
    if (fieldIndex < 0) {
      return null;
    }
    const cached = this.fieldCache.get(fieldIndex);
    if (cached) {
      return cached;
    }
    const f = fieldIndex * FIELD_STRIDE;
    const fields = this.index.fields;
    const start = fields[f];
    const end = fields[f + 1];
    const contentStart = fields[f + 2];
    const contentEnd = fields[f + 3];
    const flags = fields[f + 6];
    const quoted = (flags & FLAG_QUOTED) !== 0;
    const malformed = (flags & FLAG_MALFORMED) !== 0;
    const suffixStart = fields[f + 5];
    const value = this.decodeField(fieldIndex);
    // A file that decodes cleanly as a whole has no undecodable field (see
    // hasUndecodableAnywhere), so the per-field strict decode only runs for
    // the rare file that does contain undecodable bytes.
    let hasUndecodable = false;
    if (this.hasUndecodableAnywhere()) {
      const raw = quoted
        ? unescapeQuotedBytes(this.tableBytes.subarray(contentStart, contentEnd))
        : this.tableBytes.subarray(contentStart, contentEnd);
      hasUndecodable = !decodesCleanly(raw, this.tableEncoding);
      if (quoted && malformed && suffixStart < end) {
        hasUndecodable =
          hasUndecodable || !decodesCleanly(this.tableBytes.subarray(suffixStart, end), this.tableEncoding);
      }
    }

    const node: FieldNode = {
      start,
      end,
      quoted,
      contentStart,
      contentEnd,
      prefixEnd: fields[f + 4],
      suffixStart,
      value,
      hasUndecodable,
      malformed,
    };
    if (this.fieldCache.size >= FIELD_CACHE_LIMIT) {
      this.fieldCache.clear();
    }
    this.fieldCache.set(fieldIndex, node);
    return node;
  }

  /** Flat index of a field in the parse index, or -1 when (record, col) holds none. */
  private fieldIndexOf(record: number, col: number): number {
    const records = this.index.records;
    const base = record * RECORD_STRIDE;
    if (record < 0 || base >= records.length || col < 0 || col >= records[base + 5]) {
      return -1;
    }
    return records[base + 4] + col;
  }

  /**
   * The record (original numbering) shown at visible `row`. While no row is
   * deleted this is `row` itself, unchecked (callers bound it); otherwise -1
   * outside the rows.
   */
  private recordOf(row: number): number {
    if (this.deletedTotal === 0) {
      return row;
    }
    return row >= 0 && row < this.rowCount ? this.survivors()[row] : -1;
  }

  /** The visible row showing `record`, or -1 when it is deleted or out of range. */
  private rowOfRecord(record: number): number {
    if (record < 0 || record >= this.recordCount) {
      return -1;
    }
    if (this.deletedTotal === 0) {
      return record;
    }
    if (this.deletedFlags![record] !== 0) {
      return -1;
    }
    const survivors = this.survivors();
    let lo = 0;
    let hi = survivors.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (survivors[mid] < record) lo = mid + 1;
      else if (survivors[mid] > record) hi = mid - 1;
      else return mid;
    }
    return -1;
  }

  /** The records that remain, in order (only while some row is deleted). */
  private survivors(): Uint32Array {
    if (!this.survivorsCache) {
      const flags = this.deletedFlags!;
      const out = new Uint32Array(this.rowCount);
      let n = 0;
      for (let record = 0; record < flags.length; record++) {
        if (flags[record] === 0) out[n++] = record;
      }
      this.survivorsCache = out;
    }
    return this.survivorsCache;
  }

  /** The edit-overlay key of a visible cell: its record and column. */
  private editKey(row: number, col: number): string {
    return `${this.recordOf(row)},${col}`;
  }

  /**
   * Decode one field's displayed value. Short all-ASCII fields — the bulk of
   * a typical CSV — are built directly from the bytes: every supported
   * encoding maps ASCII bytes to the same code points, so this is exactly
   * what `TextDecoder` returns, without a view allocation and a native call
   * per field. Anything else goes through the encoding's decoder.
   */
  private decodeField(fieldIndex: number): string {
    const f = fieldIndex * FIELD_STRIDE;
    const fields = this.index.fields;
    const contentStart = fields[f + 2];
    const contentEnd = fields[f + 3];
    const flags = fields[f + 6];
    const bytes = this.tableBytes;
    if ((flags & FLAG_QUOTED) === 0) {
      return (
        asciiString(bytes, contentStart, contentEnd, false) ??
        decodeBytes(bytes.subarray(contentStart, contentEnd), this.tableEncoding)
      );
    }
    let value =
      asciiString(bytes, contentStart, contentEnd, true) ??
      decodeBytes(unescapeQuotedBytes(bytes.subarray(contentStart, contentEnd)), this.tableEncoding);
    const end = fields[f + 1];
    const suffixStart = fields[f + 5];
    if ((flags & FLAG_MALFORMED) !== 0 && suffixStart < end) {
      // Junk after the closing quote is part of the displayed value.
      value +=
        asciiString(bytes, suffixStart, end, false) ??
        decodeBytes(bytes.subarray(suffixStart, end), this.tableEncoding);
    }
    return value;
  }

  /** Original decoded value of a cell. */
  getOriginalValue(row: number, col: number): string {
    // Value-only reads (whole-sheet scans, conversion, rendering) skip the
    // FieldNode and its cache: decoding is cheaper than the bookkeeping.
    const fieldIndex = this.fieldIndexOf(this.recordOf(row), col);
    if (fieldIndex < 0) {
      return '';
    }
    return this.fieldCache.get(fieldIndex)?.value ?? this.decodeField(fieldIndex);
  }

  /** Current value of a cell: the edited value if present, otherwise the original. */
  getValue(row: number, col: number): string {
    if (this.edits.size === 0) {
      return this.getOriginalValue(row, col);
    }
    return this.edits.get(this.editKey(row, col)) ?? this.getOriginalValue(row, col);
  }

  /** Displayed value; identical to getValue for CSV documents (no formulas). */
  getDisplayValue(row: number, col: number): string {
    return this.getValue(row, col);
  }

  isEdited(row: number, col: number): boolean {
    return this.edits.size > 0 && this.edits.has(this.editKey(row, col));
  }

  /**
   * Set a cell's current value. Setting a cell back to its original value
   * removes the edit, so the dirty state reflects real differences only.
   */
  setValue(row: number, col: number, value: string): void {
    const field = this.getField(row, col);
    if (!field) {
      return;
    }
    const key = this.editKey(row, col);
    if (value === field.value) {
      this.edits.delete(key);
    } else {
      this.edits.set(key, value);
    }
    this.revision += 1;
  }

  revert(row: number, col: number): void {
    this.edits.delete(this.editKey(row, col));
    this.revision += 1;
  }

  /** Drop every value edit. Deleted rows stay deleted. */
  revertAll(): void {
    this.edits.clear();
    this.revision += 1;
  }

  /** Changes each time a value changes. */
  get revisionCounter(): number {
    return this.revision;
  }

  /** Edited cells in the rows that remain (an edit in a deleted row is kept but not counted). */
  get editCount(): number {
    if (this.deletedTotal === 0) {
      return this.edits.size;
    }
    let count = 0;
    for (const key of this.edits.keys()) {
      if (this.deletedFlags![parseInt(key, 10)] === 0) count += 1;
    }
    return count;
  }

  /** Rows deleted since the file was opened (or last saved). */
  get deletedRowCount(): number {
    return this.deletedTotal;
  }

  /** The values `record` (original numbering, deleted or not) holds in the file as opened, or [] outside the records. */
  originalRecordValues(record: number): string[] {
    const records = this.index.records;
    const base = record * RECORD_STRIDE;
    if (!Number.isInteger(record) || record < 0 || base >= records.length) {
      return [];
    }
    const first = records[base + 4];
    return Array.from(
      { length: records[base + 5] },
      (_, col) => this.fieldCache.get(first + col)?.value ?? this.decodeField(first + col),
    );
  }

  /** The deleted records (original numbering), ascending: what `restoreRecords` takes to bring every row back. */
  deletedRecords(): Uint32Array {
    const flags = this.deletedFlags;
    const out = new Uint32Array(this.deletedTotal);
    if (!flags) {
      return out;
    }
    let n = 0;
    for (let record = 0; record < flags.length; record++) {
      if (flags[record] !== 0) out[n++] = record;
    }
    return out;
  }

  get isDirty(): boolean {
    return this.deletedTotal > 0 || this.edits.size > 0;
  }

  /** All current edits in the rows that remain as [row, col, value] triples, in row/column order. */
  listEdits(): Array<{ row: number; col: number; value: string }> {
    const out: Array<{ row: number; col: number; value: string }> = [];
    for (const [key, value] of this.edits) {
      const [record, col] = key.split(',').map(Number);
      const row = this.rowOfRecord(record);
      if (row >= 0) {
        out.push({ row, col, value });
      }
    }
    out.sort((a, b) => a.row - b.row || a.col - b.col);
    return out;
  }

  /** The edits of {@link listEdits}, by the record (original numbering) each is in. */
  listRecordEdits(): JsonlEdit[] {
    return this.listEdits().map(({ row, col, value }) => ({ record: this.recordOf(row), col, value }));
  }

  /** Edited cells of a JSONL file or a JSON array whose new text no longer fits their value's type, so it becomes text. */
  listJsonlTypeChanges(): Array<{ row: number; col: number }> {
    const changes = this.jsonl?.typeChanges(this.listRecordEdits()) ?? [];
    return changes.map(({ record, col }) => ({ row: this.rowOfRecord(record), col }));
  }

  /** Edited cells whose original bytes contained undecodable sequences. */
  listEditedUndecodable(): Array<{ row: number; col: number }> {
    return this.listEdits()
      .filter(({ row, col }) => this.getField(row, col)?.hasUndecodable)
      .map(({ row, col }) => ({ row, col }));
  }

  /**
   * Check deleting the visible `rows` (in any order, repeats ignored) and
   * name the records that would go. Refused when nothing is named, a row is
   * out of range, every row would go, or the bytes that remain would read
   * differently from the rows that remain (see {@link RowDeletionCheck}).
   * The check covers the whole result, rows deleted earlier included.
   */
  checkRowDeletion(rows: readonly number[]): RowDeletionCheck {
    if (rows.length === 0) {
      return { ok: false, reason: 'empty' };
    }
    const total = this.recordCount;
    const combined = this.deletedFlags ? this.deletedFlags.slice() : new Uint8Array(total);
    const picked: number[] = [];
    for (const row of rows) {
      if (!Number.isInteger(row) || row < 0 || row >= this.rowCount) {
        return { ok: false, reason: 'out-of-range' };
      }
      const record = this.recordOf(row);
      if (combined[record] === 0) {
        combined[record] = 1;
        picked.push(record);
      }
    }
    if (this.deletedTotal + picked.length >= total) {
      return { ok: false, reason: 'all-rows' };
    }
    const reason = deletionProblem(this.tableBytes, this.bomLength > 0, combined, (r) =>
      this.spanOfRecord(r),
    );
    if (reason !== null) {
      return { ok: false, reason };
    }
    picked.sort((a, b) => a - b);
    return { ok: true, records: Uint32Array.from(picked) };
  }

  /**
   * Delete records (original numbering), as `checkRowDeletion` named them.
   * Throws when a record is out of range or already deleted: history replays
   * these in order, so a mismatch is a bug, never something to guess at.
   */
  deleteRecords(records: Uint32Array): void {
    const flags = (this.deletedFlags ??= new Uint8Array(this.recordCount));
    for (const record of records) {
      if (record >= flags.length || flags[record] !== 0) {
        throw new Error(`record ${record} cannot be deleted`);
      }
    }
    for (const record of records) {
      flags[record] = 1;
    }
    this.deletedTotal += records.length;
    this.rowsChanged();
  }

  /** Restore deleted records (original numbering); the inverse of {@link deleteRecords}. */
  restoreRecords(records: Uint32Array): void {
    const flags = this.deletedFlags;
    for (const record of records) {
      if (!flags || record >= flags.length || flags[record] === 0) {
        throw new Error(`record ${record} is not deleted`);
      }
    }
    if (!flags) {
      return;
    }
    for (const record of records) {
      flags[record] = 0;
    }
    this.deletedTotal -= records.length;
    if (this.deletedTotal === 0) {
      this.deletedFlags = null;
    }
    this.rowsChanged();
  }

  private rowsChanged(): void {
    this.survivorsCache = null;
    this.columnCountCache = null;
    this.liveDiagnosticsCache = null;
    this.revision += 1;
  }

  /** Byte ranges of the deleted records in the table bytes, in file order (see `deletedRanges`). */
  deletedByteRanges(): Array<{ start: number; end: number }> {
    return deletedRanges(this.deletedFlags, (record) => this.spanOfRecord(record));
  }

  /**
   * True when saving drops the line ending of the row that is now last, so
   * a file without a final newline still ends without one: its last record
   * is deleted and had no line ending. Not when the new last row is empty,
   * because dropping its line ending would drop the row itself.
   */
  get dropsLastLineEnding(): boolean {
    const flags = this.deletedFlags;
    const total = this.recordCount;
    if (!flags || flags[total - 1] === 0 || this.rowCount === 0) {
      return false;
    }
    const removed = this.spanOfRecord(total - 1);
    if (removed.termStart < removed.termEnd) {
      return false;
    }
    const last = this.spanOfRecord(this.survivors()[this.rowCount - 1]);
    return last.end > last.start && last.termStart < last.termEnd;
  }

  /**
   * True when the file contains byte sequences the current encoding cannot
   * decode. Structural bytes (quotes, delimiters, terminators, BOM) are
   * ASCII and always decodable, so a whole-file check is equivalent to
   * checking every field, without materializing any of them.
   */
  hasUndecodableAnywhere(): boolean {
    this.undecodableCache ??= !decodesCleanly(this.tableBytes, this.tableEncoding);
    return this.undecodableCache;
  }
}
