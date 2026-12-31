// SPDX-License-Identifier: MIT
/**
 * Adding and deleting columns of a CSV file
 * (knowledge/domains/csv-preservation-guarantee.md).
 *
 * Only the bytes of these columns, and the delimiters that go with them, are
 * written or left out. Every other byte is copied: quotes, spaces, line
 * endings and characters that cannot be read stay as the file has them. So
 * adding columns and deleting them again gives the very bytes there were.
 *
 * The rows a deletion or an earlier save left out are changed like the
 * others, so that the parse keeps one shape. Notes above the table are not
 * part of it and keep their bytes, and so does a record that has another
 * number of fields than the table; no row that shows may be such a one.
 */
import { decodeBytes, encodeText, isUtf16, type EncodingId } from './encoding';
import { ByteWriter } from './json-bytes';
import type { LosslessDocument } from './lossless-document';
import { readIndex } from './pieces';
import { escapeQuotes, needsQuoting, QUOTED_EMPTY } from './serializer';
import type { TableIndex } from './table-index';
import { tableBytesToUtf16 } from './utf16';
import { asPart, type PacedWork } from '../paced-work';

/**
 * Columns to add at `at` or to delete from there. `fill` gives what the
 * `n`-th added column holds in `row`, a row of the table that shows; without
 * it, and in all other rows, they are empty.
 */
export type ColumnChange =
  | { kind: 'add'; at: number; count: number; fill?: (row: number, n: number) => string }
  | { kind: 'delete'; at: number; count: number };

/** Records changed between two pauses. */
const PAUSE_RECORDS = 4096;

const [LF, CR] = [0x0a, 0x0d];

/** How many fields the rows of the table have: those of its first row, below any notes. */
export function tableWidth(doc: LosslessDocument): number {
  return doc.fieldCount(doc.leadingNoteRows);
}

/**
 * `doc` with `change` made; `doc` stays as it is. Null when it cannot be
 * made: a row of the table that shows has malformed quotes or another number
 * of fields than the first one (`LosslessDocument.diagnostics` tells which),
 * no column would be left, or the result would not read as the same rows
 * with these columns added or deleted.
 */
export function* changeColumns(
  doc: LosslessDocument,
  change: ColumnChange,
): PacedWork<LosslessDocument | null> {
  const width = tableWidth(doc);
  const { kind, at, count } = change;
  const after = kind === 'add' ? width + count : width - count;
  if (doc.jsonl !== null || width < 1 || count < 1 || after < 1 || at < 0 || at > Math.min(width, after)) {
    return null;
  }
  const { index, tableEncoding, delimiter } = doc;
  const written = yield* asPart(writeChanged(doc, change, width), 0, 0.4);
  if (written === null) {
    return null;
  }
  const { bytes, leftAlone, unwritten } = written;
  const how = { delimiter, encoding: tableEncoding, ...(index.isClean ? { isClean: true as const } : {}) };
  const next = yield* asPart(readIndex(bytes, how), 0.4, 1);
  if (!readsAs(next, index, leftAlone, after)) {
    return null;
  }
  const fileBytes = isUtf16(doc.encoding) ? tableBytesToUtf16(bytes, doc.encoding) : bytes;
  const changed = doc.withColumns(fileBytes, next, { kind, at, count }, leftAlone);
  for (const { row, col, value } of unwritten) {
    changed.setValue(row, col, value);
  }
  return changed;
}

interface Changed {
  bytes: Uint8Array;
  /** One flag per record, 1 for each that keeps its bytes. */
  leftAlone: Uint8Array;
  /** Values of added columns that the encoding cannot hold: they stay edits, which a save asks about. */
  unwritten: Array<{ row: number; col: number; value: string }>;
}

/** The table bytes of `doc`, `width` fields wide, with `change` made; null when a row of the table is not sound. */
function* writeChanged(
  doc: LosslessDocument,
  change: ColumnChange,
  width: number,
): PacedWork<Changed | null> {
  const { index, tableBytes, tableEncoding, delimiter } = doc;
  const total = index.recordCount;
  const notes = doc.noteRecordCount;
  const leftAlone = new Uint8Array(total);
  for (const { row } of index.fieldProblems()) {
    leftAlone[row - 1] = 1;
  }
  const unwritten: Changed['unwritten'] = [];
  const delimByte = delimiter.charCodeAt(0);
  const { at, count } = change;
  const fill = change.kind === 'add' ? change.fill : undefined;
  const out = new ByteWriter(tableBytes.length + (change.kind === 'add' ? total * count * 3 : 2));
  let copied = 0;
  let row = -1;
  // Whether the record before, and the one before of those that show, end in a CR alone.
  let [isAfterCr, isShownAfterCr] = [false, false];
  for (let record = 0; record < total; record++) {
    if (record % PAUSE_RECORDS === PAUSE_RECORDS - 1) {
      yield record / total;
    }
    const isShown = !doc.isLeftOut(record);
    row += isShown ? 1 : 0;
    const wasAfterCr = isAfterCr || (isShown && isShownAfterCr);
    isAfterCr = endsInCr(index, record);
    isShownAfterCr = isShown ? isAfterCr : isShownAfterCr;
    if (record < notes || leftAlone[record] !== 0 || index.fieldCount(record) !== width) {
      if (isShown && record >= notes) {
        return null;
      }
      leftAlone[record] = 1;
      continue;
    }
    if (change.kind === 'delete') {
      const isLast = at + count === width;
      const from = isLast ? index.rangeOf(record, at - 1).end : index.rangeOf(record, at).start;
      const to = isLast ? index.rangeOf(record, width - 1).end : index.rangeOf(record, at + count).start;
      out.raw(tableBytes, copied, from);
      copied = to;
      if (becomesNoRow(index, record, to - from, wasAfterCr)) {
        out.raw(QUOTED_EMPTY, 0, QUOTED_EMPTY.length);
      }
      continue;
    }
    const isEnd = at === width;
    const place = isEnd ? index.rangeOf(record, width - 1).end : index.rangeOf(record, at).start;
    out.raw(tableBytes, copied, place);
    copied = place;
    const isQuoted = index.isAllQuoted(record);
    for (let n = 0; n < count; n++) {
      if (isEnd) out.byte(delimByte);
      const value = isShown && fill ? fill(row, n) : '';
      const encoded = value === '' ? null : encodedField(value, isQuoted, delimiter, tableEncoding);
      if (encoded) {
        out.raw(encoded, 0, encoded.length);
      } else if (isQuoted) {
        out.raw(QUOTED_EMPTY, 0, QUOTED_EMPTY.length);
      }
      if (value !== '' && !encoded) {
        unwritten.push({ row, col: at + n, value });
      }
      if (!isEnd) out.byte(delimByte);
    }
  }
  out.raw(tableBytes, copied, tableBytes.length);
  return { bytes: out.take(), leftAlone, unwritten };
}

/** Whether the line ending of `record` is a CR alone. */
function endsInCr(index: TableIndex, record: number): boolean {
  const { termStart, termEnd } = index.spanOf(record);
  return termEnd - termStart === 1 && index.bytes[termStart] === CR;
}

/**
 * Whether `record` would not be a row of its own any more once `removed`
 * bytes of it are gone: none is left, and it has no line ending, or one that
 * goes with the CR it comes after (`isAfterCr`).
 */
function becomesNoRow(index: TableIndex, record: number, removed: number, isAfterCr: boolean): boolean {
  const { start, end, termStart, termEnd } = index.spanOf(record);
  return end - start === removed && (termStart === termEnd || (isAfterCr && index.bytes[termStart] === LF));
}

/** `value` as the bytes of a field, or null when `encoding` cannot hold it. */
function encodedField(
  value: string,
  isQuoted: boolean,
  delimiter: LosslessDocument['delimiter'],
  encoding: EncodingId,
): Uint8Array | null {
  const text = isQuoted || needsQuoting(value, delimiter) ? `"${escapeQuotes(value)}"` : value;
  const bytes = encodeText(text, encoding);
  return decodeBytes(bytes, encoding) === text ? bytes : null;
}

/** Whether `next` has the records of `before`, each with `fields` fields but the ones left alone, and starts alike. */
function readsAs(next: TableIndex, before: TableIndex, leftAlone: Uint8Array, fields: number): boolean {
  if (next.recordCount !== before.recordCount || next.bomLength !== before.bomLength) {
    return false;
  }
  for (let record = 0; record < before.recordCount; record++) {
    const expected = leftAlone[record] === 0 ? fields : before.fieldCount(record);
    if (next.fieldCount(record) !== expected) {
      return false;
    }
  }
  return true;
}
