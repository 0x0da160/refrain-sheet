// SPDX-License-Identifier: MIT
import {
  FIELD_STRIDE,
  FLAG_MALFORMED,
  FLAG_QUOTED,
  RECORD_STRIDE,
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
import { ReplacedFields } from './replaced-fields';
import { deletedRanges, deletionProblem, TO_DELETE, type RowDeletionCheck } from './row-deletion';
import { RowOverlay } from './row-overlay';
import { TableProblems } from './table-problems';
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

/** An edited cell in the rows that remain. */
export interface CellEdit {
  row: number;
  col: number;
  value: string;
  /**
   * What a save writes for it, when Undo went back past a save: the bytes the
   * file had for this cell before. Without them a save writes `value`.
   */
  bytes?: Uint8Array;
}

/** What is known of the file while the document holds rows that an earlier save left out of it. */
interface FileFacts {
  bytes: Uint8Array;
  lineEndings: ParsedIndex['lineEndings'];
  hasFinalNewline: boolean;
  /** Its rows of notes above the table. */
  notes: number;
}

/** Cap on the number of lazily materialized FieldNodes kept in memory. */
const FIELD_CACHE_LIMIT = 100_000;

/**
 * A byte-preserving CSV document. The original bytes are kept verbatim and
 * edits are stored as an overlay keyed by cell position, so a document with
 * no edits can always be saved as the exact original byte sequence.
 *
 * Deleted rows are a second overlay (`row-overlay.ts`): a flag per record of
 * the original parse. Every public row number is a *visible* row — the rows that remain,
 * numbered from 0 — so callers never see a deleted row. Edits are keyed by
 * the original record, so an edit in a deleted row comes back when the row
 * is restored (see knowledge/domains/csv-preservation-guarantee.md).
 *
 * A save starts a new document from the file it wrote, which goes on from
 * the one before so that Undo reaches past the save: it knows what the
 * rewritten cells held ({@link restoreOriginal}) and keeps the deleted rows,
 * marked as not being in the file ({@link leaveOut}). `saved-document.ts`
 * makes it.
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
  /** The bytes the table was read from: {@link bytes}, with the rows an earlier save left out still in place. */
  readonly sourceBytes: Uint8Array;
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
  private readonly rows: RowOverlay;
  private file: FileFacts | null = null;
  private readonly edits = new Map<string, string>();
  /** The bytes of the edits that have their own (see {@link CellEdit}). */
  private readonly editBytes = new Map<string, Uint8Array>();
  /** What each save this document goes on from rewrote, oldest first. */
  private replaced: readonly ReplacedFields[] = [];
  /** How many of them were in another encoding, so that their bytes mean nothing in the file as it is now. */
  private bytesHoldFrom = 0;
  private readonly fieldCache = new Map<number, FieldNode>();
  private undecodableCache: boolean | null = null;
  private columnCountCache: number | null = null;
  private problems: TableProblems;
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
    this.sourceBytes = bytes;
    this.tableBytes = tableBytes;
    this.jsonl = jsonl;
    this.encoding = interpretation.encoding;
    this.tableEncoding = isUtf16(this.encoding) ? 'utf-8' : this.encoding;
    this.hasBom = interpretation.hasBom;
    this.delimiter = interpretation.delimiter;
    const engine = getCsvEngine();
    this.engineName = engine.name;
    this.index = engine.parseIndex(tableBytes, this.delimiter, this.tableEncoding === 'utf-8');
    this.rows = new RowOverlay(this.index.records.length / RECORD_STRIDE);
    this.bomLength = jsonl ? (this.hasBom ? 3 : 0) : this.index.bomLength;
    let maxFields = 0;
    const records = this.index.records;
    for (let i = RECORD_STRIDE - 1; i < records.length; i += RECORD_STRIDE) {
      if (records[i] > maxFields) maxFields = records[i];
    }
    this.allColumnCount = maxFields;
    this.noteRecords = jsonl ? 0 : countLeadingNoteRows(tableBytes, this.index);
    this.problems = new TableProblems(this.index, this.rows, this.noteRecords);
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

  /** The file, exactly as read or as last saved. */
  get bytes(): Uint8Array {
    return this.file?.bytes ?? this.sourceBytes;
  }

  get lineEndings(): ParsedIndex['lineEndings'] {
    return (this.file ?? this.jsonl ?? this.index).lineEndings;
  }

  get hasFinalNewline(): boolean {
    return (this.file ?? this.jsonl ?? this.index).hasFinalNewline;
  }

  /** This document with every row back, the ones an earlier save left out too, and the edits made in them. */
  withEveryRow(): LosslessDocument {
    const all = new LosslessDocument(this.sourceBytes, this, this.jsonl ?? this.tableBytes);
    this.edits.forEach((value, key) => all.edits.set(key, value));
    this.editBytes.forEach((bytes, key) => all.editBytes.set(key, bytes));
    return all;
  }

  /**
   * Take the rows `records` as not being in the file, which is `file`: they
   * stay here only for Undo to bring back. For a document a save starts.
   */
  leaveOut(records: Uint32Array, file: LosslessDocument): void {
    this.rows.delete(records);
    this.rows.markAbsent();
    const { bytes, lineEndings, hasFinalNewline, noteRecords: notes } = file;
    this.file = { bytes, lineEndings, hasFinalNewline, notes };
    this.problems = new TableProblems(this.index, this.rows, this.rows.recordOfFileRow(notes));
    this.rowsChanged();
  }

  /**
   * Go on from `doc`, whose edits a save wrote into the file this document
   * is: remember what the cells it rewrote held. `keepsBytes` tells that the
   * file is still in the encoding it was, so the old bytes still fit it.
   */
  goOnFrom(doc: LosslessDocument, keepsBytes: boolean): void {
    const cells = Array.from(doc.edits.keys(), (key) => {
      const [record, col] = key.split(',').map(Number);
      const field = doc.fieldIndexOf(record, col);
      return { record, col, value: doc.decodeField(field), bytes: doc.originalBytes(record, col) };
    });
    // A save that rewrote nothing leaves every value the file had where it was.
    this.replaced =
      cells.length === 0 && keepsBytes ? doc.replaced : [...doc.replaced, ReplacedFields.from(cells)];
    this.bytesHoldFrom = keepsBytes ? doc.bytesHoldFrom : this.replaced.length;
  }

  /** How many saves that rewrote cells came before: what an undo entry notes for {@link restoreOriginal}. */
  get savesBefore(): number {
    return this.replaced.length;
  }

  /** Edited cells in all rows, deleted ones included. */
  get overlaySize(): number {
    return this.edits.size;
  }

  /** The bytes of a cell in the file: a field of the CSV, or a value of a JSON record (none for a key it has not). */
  private originalBytes(record: number, col: number): Uint8Array {
    if (this.jsonl !== null) {
      return this.jsonl.valueBytes(record, col);
    }
    const f = this.fieldIndexOf(record, col) * FIELD_STRIDE;
    return this.tableBytes.subarray(this.index.fields[f], this.index.fields[f + 1]);
  }

  /**
   * Set a cell back to what the file held for it when `savesBefore` saves
   * had been made. That is the file's own value, unless a save since then
   * rewrote the cell: then the old value is an edit, saved as the very bytes
   * the file had.
   */
  restoreOriginal(row: number, col: number, savesBefore: number): void {
    const record = this.rows.recordOf(row);
    for (let i = savesBefore; i < this.replaced.length; i++) {
      const old = this.replaced[i].get(record, col);
      if (old !== null) {
        this.restoreValue(row, col, old.value, old.bytes, i);
        return;
      }
    }
    this.revert(row, col);
  }

  /** Set a cell to `value`, saved as the `bytes` it had when `savesBefore` saves had been made. */
  restoreValue(row: number, col: number, value: string, bytes: Uint8Array, savesBefore: number): void {
    if (savesBefore < this.bytesHoldFrom) {
      this.setValue(row, col, value);
      return;
    }
    this.revert(row, col);
    if (!sameBytes(bytes, this.originalBytes(this.rows.recordOf(row), col))) {
      this.edits.set(this.editKey(row, col), value);
      this.editBytes.set(this.editKey(row, col), bytes);
    }
  }

  /** The bytes a save writes for an edited cell that Undo gave its old ones back; undefined for any other cell. */
  ownBytes(row: number, col: number): Uint8Array | undefined {
    return this.editBytes.size === 0 ? undefined : this.editBytes.get(this.editKey(row, col));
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
    return this.rows.rowCount;
  }

  /** Records in the original parse, deleted ones included. */
  get recordCount(): number {
    return this.rows.recordCount;
  }

  /** Rows in the file, as read or as last saved. */
  get fileRowCount(): number {
    return this.rows.recordCount - this.rows.absentCount;
  }

  /** Highest field count over the rows that remain. */
  get columnCount(): number {
    if (!this.rows.hidesAny) {
      return this.allColumnCount;
    }
    if (this.columnCountCache === null) {
      const records = this.index.records;
      let max = 0;
      for (const record of this.rows.shown()) {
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
    if (this.file !== null && this.rows.restoredCount === 0 && this.rows.deletedCount === 0) {
      return this.file.notes;
    }
    let rows = 0;
    for (let record = 0; record < this.noteRecords; record++) {
      if (!this.rows.isDeleted(record)) rows += 1;
    }
    return rows;
  }

  /** Number of fields in one row (0 for out-of-range rows). */
  fieldCount(row: number): number {
    const record = this.rows.recordOf(row);
    if (record < 0 || record >= this.recordCount) {
      return 0;
    }
    return this.index.records[record * RECORD_STRIDE + 5];
  }

  /** Byte spans of one row's record in the table bytes, including its terminator. */
  recordSpan(row: number): RecordSpan | null {
    const record = this.rows.recordOf(row);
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
    return this.problems.shown;
  }

  /** Number of structural diagnostics (cheap while no row is deleted and no notes stand above the table). */
  get diagnosticCount(): number {
    return this.problems.count;
  }

  /** Structural diagnostics attached to one field (row/col are 0-based). */
  getFieldDiagnostics(row: number, col: number): Diagnostic[] {
    return this.problems.of(this.rows.recordOf(row), col);
  }

  /**
   * Materialize one field lazily: offsets come from the flat index, the
   * value is decoded on demand and cached (bounded cache).
   */
  getField(row: number, col: number): FieldNode | null {
    const fieldIndex = this.fieldIndexOf(this.rows.recordOf(row), col);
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

  /** The edit-overlay key of a visible cell: its record and column. */
  private editKey(row: number, col: number): string {
    return `${this.rows.recordOf(row)},${col}`;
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
    const fieldIndex = this.fieldIndexOf(this.rows.recordOf(row), col);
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
    this.editBytes.delete(key);
    if (value === field.value) {
      this.edits.delete(key);
    } else {
      this.edits.set(key, value);
    }
    this.revision += 1;
  }

  revert(row: number, col: number): void {
    this.edits.delete(this.editKey(row, col));
    this.editBytes.delete(this.editKey(row, col));
    this.revision += 1;
  }

  /** Changes each time a value changes. */
  get revisionCounter(): number {
    return this.revision;
  }

  /** Edited cells in the rows that remain (an edit in a deleted row is kept but not counted). */
  get editCount(): number {
    if (!this.rows.hidesAny) {
      return this.edits.size;
    }
    let count = 0;
    for (const key of this.edits.keys()) {
      if (!this.rows.isDeleted(parseInt(key, 10))) count += 1;
    }
    return count;
  }

  /** Rows deleted since the file was opened (or last saved). */
  get deletedRowCount(): number {
    return this.rows.deletedCount;
  }

  /** Rows that Undo brought back and the file as last saved does not have. */
  get restoredRowCount(): number {
    return this.rows.restoredCount;
  }

  /** Whether a save leaves any record of {@link sourceBytes} out. */
  get leavesRowsOut(): boolean {
    return this.rows.hidesAny;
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

  /** The records deleted since the last save, ascending: what `restoreRecords` takes to bring them back. */
  deletedRecords(): Uint32Array {
    return this.rows.deletedRecords();
  }

  /** The rows that Undo brought back and the file does not have: what `deleteRecords` takes to leave them out again. */
  restoredRecords(): Uint32Array {
    return this.rows.restoredRecords();
  }

  /** Every record a save leaves out, ascending. */
  leftOutRecords(): Uint32Array {
    return this.rows.leftOut();
  }

  /** The rows deleted since the last save: each one's row number in the file, and its record. */
  listDeletedRows(): Array<{ row: number; record: number }> {
    const records = this.rows.deletedRecords();
    return this.rows.fileRowsOf(records).map((row, i) => ({ row, record: records[i] }));
  }

  /** Whether a save would write other bytes than the file has. */
  get isDirty(): boolean {
    if (this.rows.deletedCount > 0 || this.rows.restoredCount > 0) {
      return true;
    }
    // An edit in a row that an earlier save left out changes nothing in the file.
    return this.edits.size > 0 && (this.file === null || this.editCount > 0);
  }

  /** All current edits in the rows that remain, in row/column order. */
  listEdits(): CellEdit[] {
    const out: CellEdit[] = [];
    for (const [key, value] of this.edits) {
      const [record, col] = key.split(',').map(Number);
      const row = this.rows.rowOf(record);
      if (row >= 0) {
        const bytes = this.editBytes.get(key);
        out.push(bytes ? { row, col, value, bytes } : { row, col, value });
      }
    }
    out.sort((a, b) => a.row - b.row || a.col - b.col);
    return out;
  }

  /** The edits of {@link listEdits}, by the record (original numbering) each is in. */
  listRecordEdits(): JsonlEdit[] {
    return this.listEdits().map(({ row, ...edit }) => ({ record: this.rows.recordOf(row), ...edit }));
  }

  /** Edited cells of a JSONL file or a JSON array whose new text no longer fits their value's type, so it becomes text. */
  listJsonlTypeChanges(): Array<{ row: number; col: number }> {
    const changes = this.jsonl?.typeChanges(this.listRecordEdits()) ?? [];
    return changes.map(({ record, col }) => ({ row: this.rows.rowOf(record), col }));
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
    const combined = this.rows.deletedFlags?.slice() ?? new Uint8Array(total);
    const picked: number[] = [];
    for (const row of rows) {
      if (!Number.isInteger(row) || row < 0 || row >= this.rowCount) {
        return { ok: false, reason: 'out-of-range' };
      }
      const record = this.rows.recordOf(row);
      if (combined[record] === 0) {
        combined[record] = TO_DELETE;
        picked.push(record);
      }
    }
    if (picked.length >= this.rowCount) {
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

  /** Delete records (original numbering), as `checkRowDeletion` named them (see `RowOverlay.delete`). */
  deleteRecords(records: Uint32Array): void {
    this.rows.delete(records);
    this.rowsChanged();
  }

  /** Restore deleted records (original numbering); the inverse of {@link deleteRecords}. */
  restoreRecords(records: Uint32Array): void {
    this.rows.restore(records);
    this.rowsChanged();
  }

  private rowsChanged(): void {
    this.columnCountCache = null;
    this.problems.rowsChanged();
    this.revision += 1;
  }

  /** Byte ranges of the deleted records in the table bytes, in file order (see `deletedRanges`). */
  deletedByteRanges(): Array<{ start: number; end: number }> {
    return deletedRanges(this.rows.deletedFlags, (record) => this.spanOfRecord(record));
  }

  /**
   * True when saving drops the line ending of the row that is now last, so
   * a file without a final newline still ends without one: its last record
   * is deleted and had no line ending. Not when the new last row is empty,
   * or Undo made it the empty line it was, because dropping its line ending
   * would drop the row itself. When an earlier save left that record out, the
   * file as it was saved then says.
   */
  get dropsLastLineEnding(): boolean {
    const total = this.recordCount;
    const wasKept = this.file?.hasFinalNewline && this.rows.isAbsent(total - 1);
    if (!this.rows.isDeleted(total - 1) || this.rowCount === 0 || wasKept) {
      return false;
    }
    const removed = this.spanOfRecord(total - 1);
    if (removed.termStart < removed.termEnd) {
      return false;
    }
    const last = this.spanOfRecord(this.rows.shown()[this.rowCount - 1]);
    const isEmptyAgain = last.fieldCount === 1 && this.ownBytes(this.rowCount - 1, 0)?.length === 0;
    return last.end > last.start && !isEmptyAgain && last.termStart < last.termEnd;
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

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}
