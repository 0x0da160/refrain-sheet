// SPDX-License-Identifier: MIT
import { RECORD_STRIDE, type ParsedIndex } from './byte-csv-parser';

const HASH = 0x23;

/** Rows from the top looked at for notes; a run of notes this long or longer is not taken as notes. */
const LEADING_NOTES_SCAN_LIMIT = 64;

/**
 * How many rows at the top of a CSV file are notes above its table, or 0.
 *
 * Some reporting tools write a few lines before the headings: Google
 * Analytics 4, for one, starts each export with the report's name, the
 * property and the date range, every line beginning with `#`:
 *
 * ```text
 * # ----------------------------------------
 * # Events: Event name
 * # Start date: 20260101
 * Event name,Event count
 * page_view,4
 * ```
 *
 * Notes are the run of rows from the top that start with `#` (at least one
 * of them; blank lines among them count too), up to the first row that does
 * not. That row is the table's first row, and the run counts as notes only
 * when every row in it has fewer fields than that one, so a heading row that
 * starts with a `#` column (`#,Name,Price`) is never taken for a note.
 *
 * Nothing is changed: the notes stay rows of the document and keep their
 * bytes. The count only says where the table starts, so the field-count
 * check can measure rows against the table's first row instead of a note.
 */
export function countLeadingNoteRows(bytes: Uint8Array, index: ParsedIndex): number {
  const records = index.records;
  const count = records.length / RECORD_STRIDE;
  const limit = Math.min(count, LEADING_NOTES_SCAN_LIMIT);
  let notes = 0;
  let hashes = 0;
  while (notes < limit) {
    const start = records[notes * RECORD_STRIDE];
    const end = records[notes * RECORD_STRIDE + 1];
    if (start !== end) {
      if (bytes[start] !== HASH) {
        break;
      }
      hashes += 1;
    }
    notes += 1;
  }
  if (hashes === 0 || notes === limit) {
    return 0;
  }
  const tableFields = records[notes * RECORD_STRIDE + 5];
  for (let record = 0; record < notes; record++) {
    if (records[record * RECORD_STRIDE + 5] >= tableFields) {
      return 0;
    }
  }
  return notes;
}
