// SPDX-License-Identifier: MIT
/**
 * Finding the rows of a CSV table that repeat an earlier row, for Remove
 * Duplicate Rows (docs/proposals/csv-row-deletion.md, decision D4). The rows
 * found are deleted like any others (the `csvRows` history operation), so
 * the bytes of every row that stays are kept; this only chooses which go.
 *
 * - Two rows are duplicates when every compared column holds the same text
 *   now (edits included), exactly: case, spaces and character widths count,
 *   and a CSV has no types, so `01`, `1` and `1.0` differ.
 * - The first of each set, in file order, is kept; a sort never changes that.
 * - Missing is not empty: a row too short to have a compared column only
 *   matches rows that are missing it too, so `a,b` and `a,b,` differ.
 * - A row whose compared fields are all empty (or missing) is blank: it is
 *   never compared and never deleted, as the duplicate highlight ignores
 *   blank values (`duplicateKey` in `workbook/conditional-format.ts`).
 * - A row with a compared field that holds undecodable bytes (and has not
 *   been edited) is skipped: such fields all show `�`, so two different byte
 *   sequences would compare equal.
 *
 * A row's key spells out every compared value whole (length-prefixed), and
 * keys are compared as strings, so two rows match only when their values are
 * equal; no hash stands in for a value.
 */
import type { LosslessDocument } from './lossless-document';

/** Why a row takes no part, or its key. */
type RowKey = { kind: 'key'; key: string } | { kind: 'blank' } | { kind: 'undecodable' };

/** The key of visible `row` over `columns`. */
/**
 * A value not yet written to the document (saved steps plan several tools
 * before applying any): the value `row`, `col` would have, or undefined to
 * read the document.
 */
export type PendingValue = (row: number, col: number) => string | undefined;

function rowKey(
  doc: LosslessDocument,
  row: number,
  columns: readonly number[],
  checkBytes: boolean,
  pending: PendingValue | undefined,
): RowKey {
  const fields = doc.fieldCount(row);
  let key = '';
  let blank = true;
  for (const col of columns) {
    if (col >= fields) {
      key += 'x';
      continue;
    }
    const planned = pending?.(row, col);
    const value = planned ?? doc.getValue(row, col);
    if (
      checkBytes &&
      planned === undefined &&
      !doc.isEdited(row, col) &&
      doc.getField(row, col)?.hasUndecodable
    ) {
      return { kind: 'undecodable' };
    }
    if (value !== '') {
      blank = false;
    }
    key += `${value.length}:${value}`;
  }
  return blank ? { kind: 'blank' } : { kind: 'key', key };
}

/** What looking for duplicate rows found. */
export interface DuplicateRows {
  /** The rows that repeat an earlier row (visible row numbers, ascending): the ones to delete. */
  duplicates: number[];
  /** Rows compared: neither blank nor skipped. */
  compared: number;
  /** Rows whose compared fields are all empty, never compared or deleted. */
  blank: number;
  /** Rows with undecodable bytes in a compared field, never compared or deleted. */
  undecodable: number;
}

/**
 * Collects rows in file order and names those that repeat an earlier one.
 * Fed one row at a time, so a long table can be read in time slices.
 */
export class DuplicateRowFinder {
  private readonly seen = new Set<string>();
  private readonly checkBytes: boolean;
  private readonly found: DuplicateRows = { duplicates: [], compared: 0, blank: 0, undecodable: 0 };
  private last = -1;

  /** `columns`: the columns to compare (at least one); `pending`: values to compare instead of the document's. */
  constructor(
    private readonly doc: LosslessDocument,
    private readonly columns: readonly number[],
    private readonly pending?: PendingValue,
  ) {
    if (columns.length === 0) {
      throw new Error('no column to compare');
    }
    this.checkBytes = doc.hasUndecodableAnywhere();
  }

  /** Look at visible `row`; rows must come in ascending order, each once. */
  add(row: number): void {
    if (row <= this.last) {
      throw new Error(`row ${row} out of order`);
    }
    this.last = row;
    const key = rowKey(this.doc, row, this.columns, this.checkBytes, this.pending);
    if (key.kind === 'blank') {
      this.found.blank += 1;
    } else if (key.kind === 'undecodable') {
      this.found.undecodable += 1;
    } else {
      this.found.compared += 1;
      if (this.seen.has(key.key)) {
        this.found.duplicates.push(row);
      } else {
        this.seen.add(key.key);
      }
    }
  }

  /** What was found so far. */
  get result(): DuplicateRows {
    return this.found;
  }
}

/** The duplicate rows among `rows` (visible row numbers, ascending) compared on `columns`. */
export function findDuplicateRows(
  doc: LosslessDocument,
  rows: Iterable<number>,
  columns: readonly number[],
): DuplicateRows {
  const finder = new DuplicateRowFinder(doc, columns);
  for (const row of rows) {
    finder.add(row);
  }
  return finder.result;
}
