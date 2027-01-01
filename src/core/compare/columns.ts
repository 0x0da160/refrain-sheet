// SPDX-License-Identifier: MIT
/** Reading the columns of two tables: which row names them, and which belong together. */
import { cellDifference, looksNumeric, looseText, type StyleReason } from './loose';
import { weave, type Pair } from './sequence';

/** One column of the comparison, in one order through both tables. */
export interface ComparedColumn {
  /** Names the column in {@link CompareTablesOptions}; the same after comparing again. */
  id: string;
  /** Its position in each table, or -1 where the table does not have it. */
  left: number;
  right: number;
  /** Its heading, the right table's where both have it; empty for a column without one. */
  name: string;
  /** Its heading in the left table, when that is another name for the same column. */
  formerName?: string;
  /** In both tables, but in another order. */
  moved: boolean;
  /** Left out of the comparison by the user. */
  skipped: boolean;
  /**
   * How many rows have another value here, in how many of them only zeros in
   * front of digits are gone or new, and how many rows have only another writing.
   */
  changed: number;
  zeros: number;
  restyled: number;
  /** The first step that has each of them, or -1; `changedAt` passes the zeros. */
  changedAt: number;
  zerosAt: number;
  restyledAt: number;
  /** Which kinds of writing differ here, in how many rows. */
  reasons: Map<StyleReason, number>;
}

/** Notes above a table are looked for in this many rows, among tables of three columns or more. */
const MAX_NOTE_ROWS = 20;
const ROWS_SEEN = 200;

const filledCells = (row: readonly string[]): number =>
  row.reduce((count, value) => count + (value.trim() === '' ? 0 : 1), 0);

/**
 * How many rows above the headings hold notes (a title, a print date): the
 * first rows, while they fill at most half as many cells as most rows do.
 */
export function countNoteRows(rows: ReadonlyArray<readonly string[]>): number {
  const filled = rows.slice(0, ROWS_SEEN).map(filledCells);
  const tally = new Map<number, number>();
  for (const count of filled) {
    tally.set(count, (tally.get(count) ?? 0) + 1);
  }
  let usual = 0;
  let most = 0;
  for (const [count, times] of tally) {
    if (times > most || (times === most && count > usual)) {
      usual = count;
      most = times;
    }
  }
  if (usual < 3) {
    return 0;
  }
  let notes = 0;
  while (notes < filled.length && filled[notes] * 2 <= usual) {
    notes++;
    if (notes === MAX_NOTE_ROWS) return 0;
  }
  return notes === filled.length ? 0 : notes;
}

/** Whether the first row looks like data: a number where most rows have one. A year can be a heading. */
export function startsWithData(rows: ReadonlyArray<readonly string[]>): boolean {
  const sample = rows.slice(1, 50);
  return (rows[0] ?? []).some(
    (value, i) =>
      looksNumeric(value) &&
      !/^(19|20)\d\d$/.test(value.trim()) &&
      sample.filter((row) => looksNumeric(row[i] ?? '')).length > sample.length * 0.8,
  );
}

/**
 * The columns of both tables in one order. Headings are matched by name, the
 * nth of a repeated name with the nth; a column without one, and every column
 * of tables without headings, by its place.
 */
export function alignColumns(
  leftNames: readonly string[],
  rightNames: readonly string[],
  hasHeader: boolean,
): ComparedColumn[] {
  const idsOf = (names: readonly string[]): string[] => {
    const seen = new Map<string, number>();
    return names.map((name, i) => {
      const loose = hasHeader ? looseText(name) : '';
      if (loose === '') return `#${i}`;
      const nth = (seen.get(loose) ?? 0) + 1;
      seen.set(loose, nth);
      return nth === 1 ? `=${loose}` : `=${loose}\u0000${nth}`;
    });
  };
  const leftIds = idsOf(leftNames);
  const rightIds = idsOf(rightNames);
  const at = new Map(leftIds.map((id, i) => [id, i]));
  const pairs: Pair[] = [];
  rightIds.forEach((id, j) => {
    const i = at.get(id);
    if (i !== undefined) pairs.push([i, j]);
  });
  return weave(pairs, leftIds.length, rightIds.length).map(({ left, right, moved }) => ({
    id: right >= 0 ? rightIds[right] : leftIds[left],
    left,
    right,
    name: right >= 0 ? rightNames[right] : leftNames[left],
    moved,
    skipped: false,
    changed: 0,
    zeros: 0,
    restyled: 0,
    changedAt: -1,
    zerosAt: -1,
    restyledAt: -1,
    reasons: new Map(),
  }));
}

/** At most this many columns of each side are tried as renamed ones, on this many rows. */
const RENAME_COLUMNS = 20;
const RENAME_ROWS = 1000;

/** Whether column `i` of the left holds nearly the values that column `j` of the right does. */
function holdSameValues(
  left: ReadonlyArray<readonly string[]>,
  right: ReadonlyArray<readonly string[]>,
  pairs: readonly Pair[],
  i: number,
  j: number,
): boolean {
  const step = Math.max(1, Math.floor(pairs.length / RENAME_ROWS));
  const kinds = new Set<string>();
  let seen = 0;
  let same = 0;
  for (let k = 0; k < pairs.length; k += step) {
    const a = left[pairs[k][0]][i] ?? '';
    const b = right[pairs[k][1]][j] ?? '';
    if (a === '' && b === '') continue;
    seen++;
    kinds.add(b);
    if (cellDifference(a, b) !== 'value') same++;
  }
  // A column of one or two values (a yes and a no) agrees with others by chance.
  return seen >= 3 && same / seen >= 0.9 && (kinds.size > 2 || (kinds.size > 1 && same === seen));
}

/** `columns` with a removed and an added one joined where they hold the same values: a new name. */
export function joinRenamed(
  columns: readonly ComparedColumn[],
  left: ReadonlyArray<readonly string[]>,
  right: ReadonlyArray<readonly string[]>,
  pairs: readonly Pair[],
): ComparedColumn[] {
  const removed = columns.filter((column) => column.right < 0).slice(0, RENAME_COLUMNS);
  const added = columns.filter((column) => column.left < 0).slice(0, RENAME_COLUMNS);
  const joined = new Set<ComparedColumn>();
  for (const column of added) {
    const former = removed.find(
      (candidate) =>
        !joined.has(candidate) && holdSameValues(left, right, pairs, candidate.left, column.right),
    );
    if (former) {
      column.left = former.left;
      column.formerName = former.name;
      joined.add(former);
    }
  }
  return columns.filter((column) => !joined.has(column));
}
