// SPDX-License-Identifier: MIT
import { RECORD_STRIDE, type DelimiterId, type FieldNode } from './byte-csv-parser';
import { getCsvEngine } from './engine';
import {
  UTF8_BOM,
  encodeText,
  decodeBytes,
  findUnrepresentableChars,
  isUtf16,
  replaceUnrepresentableChars,
  type EncodingId,
} from './encoding';
import type { JsonlTable } from './jsonl';
import type { LosslessDocument } from './lossless-document';
import { tableBytesToUtf16 } from './utf16';

export interface SaveOptions {
  encoding: 'keep' | EncodingId;
  /** For UTF-8 only. A UTF-16 file keeps the BOM it has, and one written in UTF-16 gets one. */
  bom: 'keep' | 'add' | 'remove';
  lineEnding: 'keep' | 'crlf' | 'lf' | 'cr';
}

export const KEEP_SAVE_OPTIONS: SaveOptions = { encoding: 'keep', bom: 'keep', lineEnding: 'keep' };

export interface UnrepresentableCell {
  row: number;
  col: number;
  chars: string[];
}

export interface NcrCellReport {
  row: number;
  col: number;
  count: number;
}

export type SerializeResult =
  | { ok: true; bytes: Uint8Array; mode: 'identity' | 'patch' | 'reencode'; ncrReplacements: NcrCellReport[] }
  | { ok: false; unrepresentable: UnrepresentableCell[] };

const NO_BYTES = new Uint8Array(0);

/**
 * Thrown by `serializeDocument` when a save with deleted rows would not read
 * back as the rows that remain (see `checkSurvivors`). Nothing was written.
 */
export class ReadBackError extends Error {
  constructor() {
    super('Not saved: the saved file would not read back as the rows that remain.');
    this.name = 'ReadBackError';
  }
}

const LINE_ENDING_BYTES = {
  crlf: new Uint8Array([0x0d, 0x0a]),
  lf: new Uint8Array([0x0a]),
  cr: new Uint8Array([0x0d]),
} as const;

function needsQuoting(value: string, delimiter: DelimiterId): boolean {
  return value.includes(delimiter) || value.includes('"') || value.includes('\r') || value.includes('\n');
}

function escapeQuotes(value: string): string {
  return value.replace(/"/g, '""');
}

/** `""`: an empty value written so that its row still reads as a row. */
export const QUOTED_EMPTY = new Uint8Array([0x22, 0x22]);

/**
 * Whether `row`, a row of one field written as no bytes, must have that
 * field written as `""` to read back as a row. As nothing, it reads as no
 * row when it is the last row and nothing ends it, and it joins the row
 * before when that row ends in a lone CR and this one's line ending starts
 * with LF (the two read as one CRLF). Anywhere else an empty line reads as
 * a row with one empty field, so the bytes stay as they are.
 */
function emptyRowNeedsQuotes(doc: LosslessDocument, row: number, options: SaveOptions): boolean {
  const span = doc.recordSpan(row);
  if (!span || span.fieldCount !== 1) {
    return false;
  }
  if (span.termStart === span.termEnd || (doc.dropsLastLineEnding && row === doc.rowCount - 1)) {
    return true;
  }
  const before = row > 0 ? doc.recordSpan(row - 1) : null;
  return (
    options.lineEnding === 'keep' &&
    !!before &&
    before.termEnd - before.termStart === 1 &&
    doc.tableBytes[before.termStart] === 0x0d &&
    doc.tableBytes[span.termStart] === 0x0a
  );
}

/**
 * The rows without an edit that need `""` all the same. Undo past a save can
 * bring back a row that ends in a lone CR in front of an empty line ending in
 * LF, while the rows between the two, which an earlier save left out, stay out.
 * A deletion that would bring the two together is refused (`deletionProblem`).
 */
function emptyLinesNeedingQuotes(doc: LosslessDocument, options: SaveOptions): Set<number> {
  const rows = new Set<number>();
  const deletedSince = doc.deletedRecords();
  let at = 0;
  doc.leftOutRecords().forEach((record, i) => {
    if (record === deletedSince[at]) {
      at += 1;
      return;
    }
    const row = record - i; // The first one after `record` that shows, or none.
    const span = doc.recordSpan(row);
    if (span && span.start === span.end && !doc.isEdited(row, 0) && emptyRowNeedsQuotes(doc, row, options)) {
      rows.add(row);
    }
  });
  return rows;
}

/** How many UTF-8 BOMs follow one another in the table bytes from `at`, up to `end`. */
function bomsAt(bytes: Uint8Array, at: number, end = bytes.length): number {
  let n = 0;
  while (
    at + n * 3 + 3 <= end &&
    bytes[at + n * 3] === 0xef &&
    bytes[at + n * 3 + 1] === 0xbb &&
    bytes[at + n * 3 + 2] === 0xbf
  ) {
    n += 1;
  }
  return n;
}

/**
 * The bytes of the first remaining field for a save that removes the BOM,
 * when that field starts with BOM bytes too (they show as nothing): removing
 * only the file's BOM would leave one at the start, and the file would still
 * read as having a BOM. The field is written without any of them — its own
 * bytes when they read the same without, otherwise again from its value
 * (which then starts with a quote, so it is quoted).
 */
function firstFieldWithoutBoms(doc: LosslessDocument, field: FieldNode, options: SaveOptions): Uint8Array {
  const value = doc.getValue(0, 0).replace(/^\uFEFF+/, '');
  let bytes: Uint8Array;
  if (!doc.isEdited(0, 0) && !/^[ \t]*"/.test(value)) {
    bytes = doc.tableBytes.subarray(
      field.start + bomsAt(doc.tableBytes, field.start, field.end) * 3,
      field.end,
    );
  } else {
    bytes = encodeText(
      needsQuoting(value, doc.delimiter) ? `"${escapeQuotes(value)}"` : value,
      doc.tableEncoding,
    );
  }
  return bytes.length === 0 && emptyRowNeedsQuotes(doc, 0, options) ? QUOTED_EMPTY : bytes;
}

/**
 * `text`, a field's image for a re-encode, with the characters `encoding`
 * cannot hold written as `&#…;` references. A reference holds a `;`, so in
 * a `;`-separated file a field whose image is not one well-formed quoted
 * value is written again from its value, quoted, or the `;` would split it.
 */
function withReferences(
  doc: LosslessDocument,
  field: FieldNode,
  row: number,
  col: number,
  text: string,
  encoding: EncodingId,
): { text: string; count: number } {
  const replaced = replaceUnrepresentableChars(text, encoding);
  const edited = doc.isEdited(row, col);
  const quotedImage = edited
    ? field.quoted || needsQuoting(doc.getValue(row, col), doc.delimiter)
    : field.quoted && !field.malformed;
  if (doc.delimiter !== ';' || quotedImage) {
    return replaced;
  }
  const value = replaceUnrepresentableChars(doc.getValue(row, col), encoding);
  return { text: `"${escapeQuotes(value.text)}"`, count: value.count };
}

interface Replacement {
  start: number;
  end: number;
  bytes: Uint8Array;
}

/**
 * Apply byte-range replacements through the CSV engine (Rust/WASM
 * serialization planning, with an identical JS fallback). Bytes outside the
 * replaced ranges are copied verbatim from the original input.
 */
function applyReplacements(bytes: Uint8Array, replacements: Replacement[]): Uint8Array {
  const ranges = new Uint32Array(replacements.length * 2);
  const payloadLens = new Uint32Array(replacements.length);
  let payloadTotal = 0;
  for (let i = 0; i < replacements.length; i++) {
    ranges[i * 2] = replacements[i].start;
    ranges[i * 2 + 1] = replacements[i].end;
    payloadLens[i] = replacements[i].bytes.length;
    payloadTotal += replacements[i].bytes.length;
  }
  const payload = new Uint8Array(payloadTotal);
  let off = 0;
  for (const r of replacements) {
    payload.set(r.bytes, off);
    off += r.bytes.length;
  }
  return getCsvEngine().applyReplacements(bytes, ranges, payload, payloadLens);
}

/**
 * Build the replacement bytes for a single edited field, preserving the
 * original quoting style and the original whitespace outside the quotes.
 */
function buildFieldBytes(
  doc: LosslessDocument,
  field: FieldNode,
  value: string,
  encoding: EncodingId,
): Uint8Array {
  const pieces: Uint8Array[] = [];
  if (field.quoted) {
    pieces.push(doc.tableBytes.subarray(field.start, field.prefixEnd));
    pieces.push(encodeText(`"${escapeQuotes(value)}"`, encoding));
    if (!field.malformed) {
      // Well-formed trailing whitespace is preserved; malformed trailing text
      // was part of the displayed value and is covered by the new value.
      pieces.push(doc.tableBytes.subarray(field.suffixStart, field.end));
    }
  } else if (needsQuoting(value, doc.delimiter)) {
    pieces.push(encodeText(`"${escapeQuotes(value)}"`, encoding));
  } else {
    pieces.push(encodeText(value, encoding));
  }
  let total = 0;
  for (const p of pieces) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of pieces) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Textual image of a field for the whole-document re-encode path. */
function fieldText(doc: LosslessDocument, field: FieldNode, row: number, col: number): string {
  if (!doc.isEdited(row, col)) {
    // Unmodified fields keep their exact textual image (quotes, whitespace,
    // escaped quotes, malformed trailing text). Undecodable bytes cannot
    // survive a re-encode and become replacement characters.
    const image = decodeBytes(doc.tableBytes.subarray(field.start, field.end), doc.tableEncoding);
    // BOM bytes at the start of a field show as nothing and are not written;
    // a value that would then start with a quote is quoted, or it would read
    // as a quoted field.
    if (!field.quoted && bomsAt(doc.tableBytes, field.start, field.end) > 0 && /^[ \t]*"/.test(image)) {
      return `"${escapeQuotes(image)}"`;
    }
    return image;
  }
  const value = doc.getValue(row, col);
  if (field.quoted) {
    const prefix = decodeBytes(doc.tableBytes.subarray(field.start, field.prefixEnd), doc.tableEncoding);
    const suffix = field.malformed
      ? ''
      : decodeBytes(doc.tableBytes.subarray(field.suffixStart, field.end), doc.tableEncoding);
    return `${prefix}"${escapeQuotes(value)}"${suffix}`;
  }
  if (needsQuoting(value, doc.delimiter)) {
    return `"${escapeQuotes(value)}"`;
  }
  return value;
}

/**
 * Serialize a document.
 *
 * - With no edits and all options set to "keep", the original bytes are
 *   returned as-is (identity), never reserialized.
 * - With edits but no encoding change, only the byte ranges of edited fields
 *   (and, when requested, record terminators) are replaced; every other byte
 *   is copied verbatim from the original file.
 * - Deleted rows are left out whole: each record with its own line ending.
 *   When the file had no final newline and its last record is deleted, the
 *   new last row's line ending goes too (`dropsLastLineEnding`), so the file
 *   still ends without one. Nothing else changes for the rows that remain.
 * - An explicit encoding change re-encodes the whole document while
 *   preserving quoting, whitespace, delimiters, and record structure.
 * - A UTF-16 file is edited in its table bytes and turned back at the end;
 *   that is one to one, so the same promises hold for it (`utf16.ts`).
 * - A cell that Undo took back past a save is written with the bytes the
 *   file had for it before (`LosslessDocument.restoreOriginal`), and a row
 *   it brought back likewise.
 *
 * A save with deleted rows reparses its own output before returning it and
 * throws if the rows read back differently from the rows that remain (see
 * `checkSurvivors`). `checkRowDeletion` refuses the deletions that would do
 * that, so this is a safety net: nothing is returned to be written.
 *
 * Characters the target encoding cannot represent cancel the save
 * (`ok: false`) unless `allowNcr` is set, in which case they are replaced by
 * numeric character references such as `&#128512;` and reported per cell
 * (in a `;`-separated file, the field is quoted so the `;` does not split it).
 *
 * Every saved row reads back as a row: a row of one field emptied by an edit
 * is written as `""` where nothing would read as no row or join the row
 * before (`emptyRowNeedsQuotes`). Removing the BOM leaves none, also when
 * the first value starts with BOM bytes (`firstFieldWithoutBoms`).
 */
export function serializeDocument(
  doc: LosslessDocument,
  options: SaveOptions = KEEP_SAVE_OPTIONS,
  allowNcr = false,
): SerializeResult {
  if (doc.jsonl) {
    return serializeJsonl(doc, doc.jsonl);
  }
  const encoding = options.encoding === 'keep' ? doc.encoding : options.encoding;
  if (encoding !== doc.encoding) {
    return serializeReencoded(doc, options, encoding, allowNcr);
  }
  // A UTF-16 file is told by its BOM, so no option takes it away or adds one.
  return serializePatched(doc, isUtf16(encoding) ? { ...options, bom: 'keep' } : options, allowNcr);
}

/** A JSON Lines file or a JSON array (`jsonl.ts`): the edited values change where they stand. It has no save options. */
function serializeJsonl(doc: LosslessDocument, jsonl: JsonlTable): SerializeResult {
  if (!doc.isDirty) {
    return { ok: true, bytes: doc.bytes, mode: 'identity', ncrReplacements: [] };
  }
  const bytes = jsonl.save(doc.listRecordEdits(), doc.leftOutRecords());
  if (bytes === null) {
    throw new ReadBackError();
  }
  return { ok: true, bytes, mode: 'patch', ncrReplacements: [] };
}

/** The file that table bytes (`LosslessDocument.tableBytes`, edited) stand for in `encoding`. */
function fileBytesOf(tableBytes: Uint8Array, encoding: EncodingId): Uint8Array {
  return isUtf16(encoding) ? tableBytesToUtf16(tableBytes, encoding) : tableBytes;
}

/**
 * The replacements for the BOM a save adds or removes, and the first field
 * when it is written again: removing the BOM from a file whose first
 * remaining value starts with BOM bytes too also writes that field without
 * them (`firstFieldWithoutBoms`).
 */
function bomReplacements(
  doc: LosslessDocument,
  options: SaveOptions,
): { replacements: Replacement[]; rewritten: boolean } {
  if (options.bom === 'add' && doc.bomLength === 0 && doc.encoding === 'utf-8') {
    return { replacements: [{ start: 0, end: 0, bytes: UTF8_BOM }], rewritten: false };
  }
  if (options.bom !== 'remove' || doc.bomLength === 0) {
    return { replacements: [], rewritten: false };
  }
  const replacements: Replacement[] = [{ start: 0, end: doc.bomLength, bytes: NO_BYTES }];
  const first = doc.getField(0, 0);
  if (!first || bomsAt(doc.tableBytes, first.start, first.end) === 0) {
    return { replacements, rewritten: false };
  }
  replacements.push({
    start: first.start,
    end: first.end,
    bytes: firstFieldWithoutBoms(doc, first, options),
  });
  return { replacements, rewritten: true };
}

/** Add to `out` a replacement for each line ending of the remaining rows that differs from `target`. */
function addLineEndingReplacements(
  out: Replacement[],
  doc: LosslessDocument,
  target: Uint8Array,
  dropLast: boolean,
): void {
  for (let r = 0; r < doc.rowCount; r++) {
    const record = doc.recordSpan(r);
    if (!record || record.termStart >= record.termEnd || (dropLast && r === doc.rowCount - 1)) continue;
    const current = doc.tableBytes.subarray(record.termStart, record.termEnd);
    if (current.length === target.length && current.every((b, i) => b === target[i])) continue;
    out.push({ start: record.termStart, end: record.termEnd, bytes: target });
  }
}

function serializePatched(doc: LosslessDocument, options: SaveOptions, allowNcr: boolean): SerializeResult {
  // The edits go into the table bytes, which for a UTF-16 file are UTF-8.
  const encoding = doc.tableEncoding;
  const replacements: Replacement[] = [];
  const unrepresentable: UnrepresentableCell[] = [];
  const ncrReplacements: NcrCellReport[] = [];

  // Removing BOMs from the first field writes that field again, edit included.
  const bom = bomReplacements(doc, options);
  replacements.push(...bom.replacements);
  const rewriteFirst = bom.rewritten;

  for (const { start, end } of doc.deletedByteRanges()) {
    replacements.push({ start, end, bytes: NO_BYTES });
  }
  const dropLast = doc.dropsLastLineEnding;
  if (dropLast) {
    const last = doc.recordSpan(doc.rowCount - 1);
    if (last) {
      replacements.push({ start: last.termStart, end: last.termEnd, bytes: NO_BYTES });
    }
  }

  const edits = doc.listEdits();
  for (const { row, col, value, bytes: own } of edits) {
    const field = doc.getField(row, col);
    if (!field || (rewriteFirst && row === 0 && col === 0)) continue;
    let text = value;
    const bad = own ? [] : findUnrepresentableChars(text, encoding);
    if (bad.length > 0) {
      if (!allowNcr) {
        unrepresentable.push({ row, col, chars: bad });
        continue;
      }
      const replaced = replaceUnrepresentableChars(text, encoding);
      text = replaced.text;
      ncrReplacements.push({ row, col, count: replaced.count });
    }
    const bytes = own ?? buildFieldBytes(doc, field, text, encoding);
    replacements.push({
      start: field.start,
      end: field.end,
      bytes: bytes.length === 0 && emptyRowNeedsQuotes(doc, row, options) ? QUOTED_EMPTY : bytes,
    });
  }

  if (unrepresentable.length > 0) {
    return { ok: false, unrepresentable };
  }

  const quoted = emptyLinesNeedingQuotes(doc, options);
  for (const row of quoted) {
    const { start, end } = doc.recordSpan(row)!;
    replacements.push({ start, end, bytes: QUOTED_EMPTY });
  }

  if (options.lineEnding !== 'keep') {
    addLineEndingReplacements(replacements, doc, LINE_ENDING_BYTES[options.lineEnding], dropLast);
  }

  if (replacements.length === 0) {
    return { ok: true, bytes: doc.sourceBytes, mode: 'identity', ncrReplacements };
  }
  const bytes = applyReplacements(doc.tableBytes, replacements);
  if (doc.leavesRowsOut) {
    const bomBytes =
      options.bom === 'remove' ? 0 : options.bom === 'add' && encoding === 'utf-8' ? 3 : doc.bomLength;
    const written = new Set([...edits.map((edit) => edit.row), ...quoted]);
    if (rewriteFirst) {
      written.add(0);
    }
    checkSurvivors(doc, bytes, encoding, bomBytes, written, true);
  }
  return { ok: true, bytes: fileBytesOf(bytes, doc.encoding), mode: 'patch', ncrReplacements };
}

/**
 * The safety net for a save with deleted rows: parse `out` the way the
 * saved file will be read (same delimiter, `encoding`) and confirm it holds
 * exactly the rows that remain — the same number of rows, the same number
 * of fields in each, and the BOM expected. With `compareBytes` (the patch
 * path), every row without an edit must also have exactly its original
 * bytes. Throws rather than returning bytes that would read differently.
 *
 * A save without deleted rows does not run this check: what it guards
 * against there (an emptied row that would read as no row or join the row
 * before, a `&#…;` reference splitting a field, a BOM left after removing
 * one) is prevented where the bytes are written.
 */
function checkSurvivors(
  doc: LosslessDocument,
  out: Uint8Array,
  encoding: EncodingId,
  bomLength: number,
  editedRows: ReadonlySet<number>,
  compareBytes: boolean,
): void {
  const index = getCsvEngine().parseIndex(out, doc.delimiter, encoding === 'utf-8');
  const records = index.records;
  const fail = (): never => {
    throw new ReadBackError();
  };
  const rows = doc.rowCount;
  const parsed = records.length / RECORD_STRIDE;
  if (parsed !== rows || (encoding === 'utf-8' && index.bomLength !== bomLength)) {
    fail();
  }
  for (let row = 0; row < rows; row++) {
    const base = row * RECORD_STRIDE;
    if (records[base + 5] !== doc.fieldCount(row)) {
      fail();
    }
    if (!compareBytes || editedRows.has(row)) {
      continue;
    }
    const span = doc.recordSpan(row);
    const start = records[base];
    const length = records[base + 1] - start;
    if (!span || span.end - span.start !== length) {
      fail();
      return;
    }
    for (let i = 0; i < length; i++) {
      if (out[start + i] !== doc.tableBytes[span.start + i]) {
        fail();
      }
    }
  }
}

function serializeReencoded(
  doc: LosslessDocument,
  options: SaveOptions,
  encoding: EncodingId,
  allowNcr: boolean,
): SerializeResult {
  const unrepresentable: UnrepresentableCell[] = [];
  const ncrReplacements: NcrCellReport[] = [];
  const parts: string[] = [];
  const dropLast = doc.dropsLastLineEnding;
  const quoted = emptyLinesNeedingQuotes(doc, options);

  for (let r = 0; r < doc.rowCount; r++) {
    const record = doc.recordSpan(r);
    if (!record) continue;
    for (let c = 0; c < record.fieldCount; c++) {
      if (c > 0) parts.push(doc.delimiter);
      const field = doc.getField(r, c);
      if (!field) continue;
      let text = fieldText(doc, field, r, c);
      const bad = findUnrepresentableChars(text, encoding);
      if (bad.length > 0) {
        if (!allowNcr) {
          unrepresentable.push({ row: r, col: c, chars: bad });
        } else {
          const replaced = withReferences(doc, field, r, c, text, encoding);
          text = replaced.text;
          ncrReplacements.push({ row: r, col: c, count: replaced.count });
        }
      }
      // An edit, or a field of only BOM bytes (shown as nothing), can make a
      // row that had bytes an empty line.
      if (
        text === '' &&
        (doc.isEdited(r, c) || field.end > field.start || quoted.has(r)) &&
        emptyRowNeedsQuotes(doc, r, options)
      ) {
        text = '""';
      }
      parts.push(text);
    }
    if (record.termStart < record.termEnd && !(dropLast && r === doc.rowCount - 1)) {
      // Only existing record terminators are rewritten; a missing final
      // newline stays missing (also after its last row was deleted).
      if (options.lineEnding === 'keep') {
        parts.push(decodeBytes(doc.tableBytes.subarray(record.termStart, record.termEnd), doc.tableEncoding));
      } else {
        parts.push(options.lineEnding === 'crlf' ? '\r\n' : options.lineEnding === 'lf' ? '\n' : '\r');
      }
    }
  }

  if (unrepresentable.length > 0) {
    return { ok: false, unrepresentable };
  }

  const tableEncoding = isUtf16(encoding) ? 'utf-8' : encoding;
  const body = encodeText(parts.join(''), tableEncoding);
  const wantBom =
    isUtf16(encoding) ||
    (encoding === 'utf-8' && (options.bom === 'add' || (options.bom === 'keep' && doc.bomLength > 0)));
  let out = body;
  if (wantBom) {
    out = new Uint8Array(UTF8_BOM.length + body.length);
    out.set(UTF8_BOM, 0);
    out.set(body, UTF8_BOM.length);
  }
  if (doc.leavesRowsOut) {
    const editedRows = new Set(doc.listEdits().map((edit) => edit.row));
    checkSurvivors(doc, out, tableEncoding, wantBom ? UTF8_BOM.length : 0, editedRows, false);
  }
  return { ok: true, bytes: fileBytesOf(out, encoding), mode: 'reencode', ncrReplacements };
}
