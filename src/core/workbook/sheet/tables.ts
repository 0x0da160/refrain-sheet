// SPDX-License-Identifier: MIT
/**
 * Tables of a grid worksheet: blocks of cells drawn as one, with a header,
 * bands of rows and so on (`src/core/workbook/table/look.ts`). A table is only a look over its
 * cells; what they hold, and their own styles, stay theirs.
 *
 * A worksheet's tables never overlap. Kept in the worksheet's optional `.rsf`
 * key `tables`, and moved with inserted, deleted and moved rows and columns.
 */
import type { CellRange } from '../../clipboard';
import type { CellStyle } from '../cell/style';
import { movePrintArea, shiftPrintAreaForDelete, shiftPrintAreaForInsert } from '../print-area';
import {
  byPlace,
  type CellBlock,
  overlap,
  type RangeIndex,
  rangeIndexes,
  sameRange,
  within,
  withoutOverlaps,
} from '../range-index';
import { type LinePlace, looksEqual, type TableLook, TablePainter, type TableParts } from '../table/look';

export interface SheetTable extends CellBlock, TableParts {
  /** What the file it came from calls it; formulas do not use it. */
  readonly name?: string;
  /** Null for a table that is drawn like any other cells. */
  readonly look: TableLook | null;
}

export type SheetTables = readonly SheetTable[];

/** Most tables one worksheet may have, and most characters of a table's name. */
export const MAX_SHEET_TABLES = 1_000;
export const MAX_TABLE_NAME = 255;

const PART_FLAGS = ['header', 'totals', 'rowBands', 'columnBands', 'firstColumn', 'lastColumn'] as const;

/** Whether two lists, each in the order {@link tidyTables} gives, hold the same tables. */
export const tablesEqual = (a: SheetTables, b: SheetTables): boolean =>
  a === b ||
  (a.length === b.length &&
    a.every((table, i) => {
      const other = b[i];
      return (
        sameRange(table, other) &&
        table.name === other.name &&
        PART_FLAGS.every((flag) => table[flag] === other[flag]) &&
        looksEqual(table.look, other.look)
      );
    }));

/** The index of a worksheet's `tables`, made once for each list (a change replaces the list). */
export const tableIndex: (tables: SheetTables) => RangeIndex<SheetTable> = rangeIndexes<SheetTable>();

/**
 * The tables of `tables` a worksheet of `rows` × `cols` can have, top to
 * bottom and left to right: cut to the worksheet, with whatever overlaps an
 * earlier one left out. A table that lost its last row lost its totals.
 */
export function tidyTables(tables: Iterable<SheetTable>, rows: number, cols: number): SheetTable[] {
  const kept: SheetTable[] = [];
  for (const table of tables) {
    const [bottom, right] = [Math.min(table.bottom, rows - 1), Math.min(table.right, cols - 1)];
    if (table.top < 0 || table.left < 0 || table.top > bottom || table.left > right) {
      continue;
    }
    const totals = table.totals && bottom === table.bottom && !(table.header && bottom === table.top);
    const isSame = bottom === table.bottom && right === table.right && totals === table.totals;
    kept.push(isSame ? table : { ...table, bottom, right, totals });
  }
  return withoutOverlaps(kept.sort(byPlace)).slice(0, MAX_SHEET_TABLES);
}

// ----- Changing the list -----

type Axis = 'row' | 'col';

/** What a change of rows or columns makes of the cells of a block. */
type Change = (block: CellRange) => CellRange | null;

/**
 * `tables` after `change` of the cells of each, without the ones that are
 * gone. A header or totals row that is no longer at the table's edge is none.
 */
function changed(tables: SheetTables, change: Change, stays?: (table: SheetTable) => boolean): SheetTables {
  let same = true;
  const out: SheetTable[] = [];
  for (const table of tables) {
    const now = stays?.(table) ? table : change(table);
    if (!now) {
      same = false;
      continue;
    }
    const { top, left, bottom, right } = now;
    const rowNow = (row: number): number | undefined =>
      change({ top: row, bottom: row, left: table.left, right: table.right })?.top;
    const header = table.header && rowNow(table.top) === top;
    const totals = table.totals && rowNow(table.bottom) === bottom;
    if (sameRange(now, table) && header === table.header && totals === table.totals) {
      out.push(table);
    } else {
      same = false;
      out.push({ ...table, top, left, bottom, right, header, totals });
    }
  }
  return same ? tables : out.sort(byPlace);
}

export const shiftTablesForInsert = (
  tables: SheetTables,
  axis: Axis,
  index: number,
  count: number,
): SheetTables => changed(tables, (block) => shiftPrintAreaForInsert({ ...block }, axis, index, count));

export const shiftTablesForDelete = (
  tables: SheetTables,
  axis: Axis,
  index: number,
  count: number,
): SheetTables => changed(tables, (block) => shiftPrintAreaForDelete({ ...block }, axis, index, count));

/**
 * Whether the lines `low` to `high` of a table stay all of its lines when
 * `count` lines from `at` on go to the boundary `to`: they were in it and go
 * to another place in it. `before` and `behind` tell whether a line can be
 * put before its first and behind its last one.
 */
export const staysInTable = (
  low: number,
  high: number,
  { at, count, to }: { at: number; count: number; to: number },
  before: boolean,
  behind: boolean,
): boolean =>
  at >= low && at + count - 1 <= high && to >= (before ? low : low + 1) && to <= (behind ? high + 1 : high);

export const moveTables = (
  tables: SheetTables,
  axis: Axis,
  from: number,
  count: number,
  to: number,
): SheetTables =>
  changed(
    tables,
    (block) => movePrintArea({ ...block }, axis, from, count, to),
    ({ top, bottom, left, right, header, totals }) => {
      const step = { at: from, count, to };
      return axis === 'row'
        ? staysInTable(top, bottom, step, !header, !totals)
        : staysInTable(left, right, step, true, true);
    },
  );

/** `tables` after the cells of `source` were moved to `target`: whole tables go along, in place of those there. */
export function tablesAfterRangeMove(tables: SheetTables, source: CellRange, target: CellRange): SheetTables {
  if (!tables.some((table) => within(table, source) || within(table, target))) {
    return tables;
  }
  const [down, across] = [target.top - source.top, target.left - source.left];
  const moved = tables
    .filter((table) => within(table, source))
    .map((table) => ({
      ...table,
      top: table.top + down,
      left: table.left + across,
      bottom: table.bottom + down,
      right: table.right + across,
    }));
  const kept = tables.filter((table) => !within(table, source) && !within(table, target));
  // A table the cells were put into keeps its look, so theirs does not come along.
  const free = moved.filter((table) => !kept.some((other) => overlap(table, other)));
  return [...kept, ...free].sort(byPlace);
}

// ----- Drawing -----

/** The lines of a worksheet in the order they are shown. */
export interface ShownLines {
  /** The ones that are not shown, or null for none. */
  readonly hidden: ReadonlySet<number> | null;
  /** The line at each place when they are not in their own order, or null. */
  readonly order: readonly number[] | null;
}

/** For each set of hidden lines, how many of them are before each line, up to the one after the last of them. */
const hiddenBefore = new WeakMap<ReadonlySet<number>, Int32Array>();

/** Tells how many shown lines are before a line. */
function shownBefore(hidden: ReadonlySet<number> | null): (line: number) => number {
  if (hidden === null || hidden.size === 0) {
    return (line) => line;
  }
  let counts = hiddenBefore.get(hidden);
  if (!counts) {
    let last = 0;
    for (const line of hidden) last = Math.max(last, line);
    counts = new Int32Array(last + 2);
    for (let line = 0; line <= last; line++) counts[line + 1] = counts[line] + (hidden.has(line) ? 1 : 0);
    hiddenBefore.set(hidden, counts);
  }
  const known = counts;
  return (line) => line - known[Math.min(line, known.length - 1)];
}

/** Where each of the lines `from` to `to` is among the ones of them that are shown. */
function placesOf(from: number, to: number, { hidden, order }: ShownLines): (line: number) => LinePlace {
  if (order === null) {
    const before = shownBefore(hidden);
    const [start, count] = [before(from), before(to + 1) - before(from)];
    return (line) => ({ kind: 'body', at: before(line) - start, count });
  }
  const places = new Int32Array(Math.max(0, to - from + 1));
  let count = 0;
  for (const line of order) {
    if (line >= from && line <= to && !hidden?.has(line)) {
      places[line - from] = count++;
    }
  }
  return (line) => ({ kind: 'body', at: places[line - from], count });
}

export type CellLook = (row: number, col: number) => CellStyle | null;

const HEAD: LinePlace = { kind: 'head', at: 0, count: 1 };
const FOOT: LinePlace = { kind: 'foot', at: 0, count: 1 };

const NO_LOOK: CellLook = () => null;

/** What `table` makes of each of its cells while `rows` and `cols` are shown: bands go by the shown ones. */
export function tablePainter(table: SheetTable, rows: ShownLines, cols: ShownLines): CellLook {
  const { top, bottom, left, right, header, totals, look } = table;
  if (!look) {
    return NO_LOOK;
  }
  const painter = new TablePainter(look, table);
  const rowPlace = placesOf(top + (header ? 1 : 0), bottom - (totals ? 1 : 0), rows);
  const colPlace = placesOf(left, right, cols);
  return (row, col) => {
    const place = header && row === top ? HEAD : totals && row === bottom ? FOOT : rowPlace(row);
    return painter.at(place, colPlace(col));
  };
}
