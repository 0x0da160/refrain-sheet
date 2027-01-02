// SPDX-License-Identifier: MIT
/**
 * Which row of a file without formats names its columns, and what the values
 * under each name are. It is for showing only: the grid draws that row as a
 * heading, and nothing that reads or saves the file asks here.
 */
import { alignedKind, type AlignedKind } from '../auto-align';
import { countNoteRows, startsWithData } from '../compare/columns';
import type { LosslessDocument } from './lossless-document';

/** How many rows, and how many columns, are looked at. */
const ROWS_SEEN = 200;
const COLUMNS_SEEN = 500;

export interface HeadingRow {
  /** The row that has the names. */
  row: number;
  /** For each column, what most of its values are. */
  kinds: readonly AlignedKind[];
}

/**
 * Whether a name of the first row is found again in its column, which a value
 * is and a name is not. A row that repeats all of them comes from files that
 * were put one after the other.
 */
function repeatsItself(rows: ReadonlyArray<readonly string[]>): boolean {
  const [names, ...below] = rows;
  const filled = names.flatMap((name, col) => (name.trim() === '' ? [] : [col]));
  return below.some((row) => {
    const same = filled.filter((col) => row[col] === names[col]).length;
    return same > 0 && same < filled.length;
  });
}

/** What most of the filled cells of a column are: numbers, dates, or any other text. */
function usualKind(rows: ReadonlyArray<readonly string[]>, col: number): AlignedKind {
  const filled = rows.map((row) => row[col] ?? '').filter((value) => value !== '');
  const kinds = filled.map(alignedKind);
  const count = (kind: AlignedKind): number => kinds.filter((each) => each === kind).length;
  const [numbers, dates] = [count('number'), count('date')];
  return (numbers + dates) * 2 <= filled.length ? 'text' : numbers >= dates ? 'number' : 'date';
}

/** The row of `rows` that names the columns, below any notes above the table; null when none reads like one. */
export function findHeadingRow(rows: ReadonlyArray<readonly string[]>): HeadingRow | null {
  const notes = countNoteRows(rows);
  const table = rows.slice(notes);
  const names = table[0] ?? [];
  const filled = names.filter((name) => name.trim() !== '').length;
  if (table.length < 2 || filled === 0 || filled * 2 < names.length) {
    return null;
  }
  if (startsWithData(table) || repeatsItself(table)) {
    return null;
  }
  const below = table.slice(1);
  return { row: notes, kinds: names.map((_, col) => usualKind(below, col)) };
}

/** {@link findHeadingRow} in the rows a file begins with. The fields of a JSON file always name its columns. */
export function headingRowOf(doc: LosslessDocument): HeadingRow | null {
  const rows = Array.from({ length: Math.min(doc.rowCount, ROWS_SEEN) }, (_, row) =>
    Array.from({ length: Math.min(doc.fieldCount(row), COLUMNS_SEEN) }, (_, col) => doc.getValue(row, col)),
  );
  const found = findHeadingRow(rows);
  if (doc.jsonl === null || rows.length === 0) {
    return found;
  }
  return { row: 0, kinds: rows[0].map((_, col) => usualKind(rows.slice(1), col)) };
}
