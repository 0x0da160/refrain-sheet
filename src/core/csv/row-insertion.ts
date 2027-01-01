// SPDX-License-Identifier: MIT
/**
 * Adding rows to a CSV file where it stands
 * (knowledge/domains/csv-preservation-guarantee.md).
 *
 * The new rows are written between two records, as the rows beside them are:
 * with the same line ending, and between quotes where every value of the row
 * beside them is. No other byte changes, with one exception that cannot be
 * avoided: in a file whose last row has no line ending, that row gets one
 * when rows are added below it, and the new last row goes without.
 *
 * A row that is added is a record the file does not have yet
 * (`RowOverlay.withAdded`): the next save writes it, and deleting it again
 * before that gives the very bytes there were.
 */
import { isUtf16 } from './encoding';
import { ByteWriter } from './json-bytes';
import type { LosslessDocument } from './lossless-document';
import { readAgain } from './pieces';
import { encodedField, QUOTED_EMPTY } from './serializer';
import type { TableIndex } from './table-index';
import { tableBytesToUtf16 } from './utf16';
import type { PacedWork } from '../paced-work';

/** Rows to add: `count` of them, so that the first is row `at` of the rows that show. */
export interface RowInsertion {
  at: number;
  count: number;
  /** What the `n`-th added row holds, from its first column on; empty without it. What the table has no column for is left out. */
  values?: (n: number) => readonly string[];
}

const NEW_LINE = new Uint8Array([0x0a]);

/** The bytes that end `record`; none for the last one of a file without a line ending at its end. */
function endingOf(index: TableIndex, record: number): Uint8Array {
  const { termStart, termEnd } = index.spanOf(record);
  return index.bytes.subarray(termStart, termEnd);
}

/** The line ending of the closest record before `record` that has one, or else of the closest after it. */
function usualEnding(index: TableIndex, record: number): Uint8Array {
  for (let i = Math.min(record, index.recordCount) - 1; i >= 0; i--) {
    const ending = endingOf(index, i);
    if (ending.length > 0) return ending;
  }
  return record < index.recordCount && endingOf(index, record).length > 0
    ? endingOf(index, record)
    : NEW_LINE;
}

/** Where the rows go in the table, and how they are written there. */
interface Place {
  /** The number the first of them gets. */
  record: number;
  /** For each field of an added row, whether it stands between quotes. */
  quotes: readonly boolean[];
}

/**
 * The rows are written like the one above them, as rows are mostly added to
 * the end or below one: a column stands between quotes where it does there. A
 * heading row, notes, and a row with another number of fields than the table
 * are no examples of its rows.
 */
function placeOf(doc: LosslessDocument, at: number): Place {
  const notes = doc.leadingNoteRows;
  const record = at < doc.rowCount ? doc.recordAt(at) : doc.recordAt(doc.rowCount - 1) + 1;
  if (at < notes) {
    // A line added among the notes is one of them: it has the one field an empty line has.
    return { record, quotes: [false] };
  }
  const width = doc.fieldCount(notes);
  const beside = [at - 1, at, notes].filter(
    (row) => row >= notes && row < doc.rowCount && doc.fieldCount(row) === width,
  );
  const like = beside.find((row) => row > notes) ?? notes;
  return {
    record,
    quotes: Array.from({ length: width }, (_, col) => doc.getField(like, col)?.quoted ?? false),
  };
}

interface Added {
  bytes: Uint8Array;
  /** The values that the encoding cannot hold: they stay edits, which a save asks about. */
  unwritten: Array<{ record: number; col: number; value: string }>;
}

/** A table with room for rows that do not show yet, and their records: what `restoreRecords` takes to show them. */
export interface RowsReady {
  doc: LosslessDocument;
  records: Uint32Array;
}

/** The bytes to put in, the line ending that the row above is missing included. */
function writeAdded(doc: LosslessDocument, insertion: RowInsertion, { record, quotes }: Place): Added {
  const { index, delimiter, tableEncoding } = doc;
  const { count, values } = insertion;
  const ending = usualEnding(index, record);
  // Nothing ends the last row of the file: the new rows come after a line ending, and the last of them has none.
  const isAtOpenEnd = record > 0 && endingOf(index, record - 1).length === 0;
  const delimByte = delimiter.charCodeAt(0);
  const unwritten: Added['unwritten'] = [];
  const out = new ByteWriter(count * (quotes.length * 3 + 2) + 2);
  for (let n = 0; n < count; n++) {
    if (isAtOpenEnd) out.raw(ending, 0, ending.length);
    const row = values?.(n) ?? [];
    quotes.forEach((isQuoted, col) => {
      if (col > 0) out.byte(delimByte);
      const value = row[col] ?? '';
      const encoded = value === '' ? null : encodedField(value, isQuoted, delimiter, tableEncoding);
      if (encoded) {
        out.raw(encoded, 0, encoded.length);
        return;
      }
      if (value !== '') unwritten.push({ record: record + n, col, value });
      // An empty row of one column is an empty line, which at the end of the file would be no row at all.
      const isNoRow = quotes.length === 1 && isAtOpenEnd && n === count - 1;
      if (isQuoted || isNoRow) out.raw(QUOTED_EMPTY, 0, QUOTED_EMPTY.length);
    });
    if (!isAtOpenEnd) out.raw(ending, 0, ending.length);
  }
  return { bytes: out.take(), unwritten };
}

/**
 * `doc` made ready for `insertion`; `doc` stays as it is. Null when the rows
 * cannot be added where it stands: the table is no CSV, or the result would
 * not read as the same rows with these added (after an opening quote that
 * nothing closes, for one).
 */
export function* makeRowsReady(doc: LosslessDocument, insertion: RowInsertion): PacedWork<RowsReady | null> {
  const { at, count } = insertion;
  if (doc.jsonl !== null || doc.rowCount === 0 || count < 1 || at < 0 || at > doc.rowCount) {
    return null;
  }
  const { index, tableBytes } = doc;
  const place = placeOf(doc, at);
  const { record } = place;
  const added = writeAdded(doc, insertion, place);
  const start = record < index.recordCount ? index.spanOf(record).start : tableBytes.length;
  const bytes = new Uint8Array(tableBytes.length + added.bytes.length);
  bytes.set(tableBytes.subarray(0, start), 0);
  bytes.set(added.bytes, start);
  bytes.set(tableBytes.subarray(start), start + added.bytes.length);
  const parts = { ranges: Uint32Array.of(start, start), lengths: Uint32Array.of(added.bytes.length) };
  const next = yield* readAgain(index, parts, bytes);
  if (!readsAs(next, index, { record, count, fields: place.quotes.length })) {
    return null;
  }
  const fileBytes = isUtf16(doc.encoding) ? tableBytesToUtf16(bytes, doc.encoding) : bytes;
  return {
    doc: doc.withRecords(fileBytes, next, { record, count }, added.unwritten),
    records: Uint32Array.from({ length: count }, (_, n) => record + n),
  };
}

/** Whether `next` has the records of `before` with the ones put in between, each of `fields` fields. */
function readsAs(
  next: TableIndex,
  before: TableIndex,
  { record, count, fields }: { record: number; count: number; fields: number },
): boolean {
  if (next.recordCount !== before.recordCount + count || next.bomLength !== before.bomLength) {
    return false;
  }
  for (let i = record; i < record + count; i++) {
    if (next.fieldCount(i) !== fields) {
      return false;
    }
  }
  // The records beside them are the only ones that the new bytes can be read together with.
  return [record - 1, record].every((beside) => {
    if (beside < 0 || beside >= before.recordCount) {
      return true;
    }
    const now = next.spanOf(beside < record ? beside : beside + count);
    const was = before.spanOf(beside);
    return now.fieldCount === was.fieldCount && now.end - now.start === was.end - was.start;
  });
}
