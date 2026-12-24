// SPDX-License-Identifier: MIT
/**
 * What making, changing and removing a table (`src/core/workbook/sheet/tables.ts`) takes: which
 * cells a new one is over, whether a worksheet can have it, and what becomes
 * of the filter that is over it.
 */
import type { CellRange } from '../../clipboard';
import { type SheetFilter, validateFilter } from '../filter';
import { overlap, sameRange, within } from '../range-index';
import type { SheetTable, SheetTables } from '../sheet/tables';

type TableArea = CellRange & Pick<SheetTable, 'header' | 'totals'>;

/** Whether the table has a row for its data beside its header and its totals. */
export const hasData = ({ top, bottom, header, totals }: TableArea): boolean =>
  bottom - top + 1 > (header ? 1 : 0) + (totals ? 1 : 0);

/** Why a worksheet cannot have a table: it goes past the last cell, over another one, or has no data. */
export type TableProblem = 'outside' | 'overlap' | 'noData';

/** What is wrong with `table` on a worksheet of `rows` × `cols` that has `others` too, or null. */
export function tableProblem(
  table: TableArea,
  others: SheetTables,
  rows: number,
  cols: number,
): TableProblem | null {
  if (table.bottom >= rows || table.right >= cols) {
    return 'outside';
  }
  return others.some((other) => overlap(other, table)) ? 'overlap' : hasData(table) ? null : 'noData';
}

// ----- The cells of a new table -----

type Filled = (row: number, col: number) => boolean;

const rowIn = (filled: Filled, row: number, { left, right }: CellRange): boolean => {
  for (let col = left; col <= right; col++) if (filled(row, col)) return true;
  return false;
};

const colIn = (filled: Filled, col: number, { top, bottom }: CellRange): boolean => {
  for (let row = top; row <= bottom; row++) if (filled(row, col)) return true;
  return false;
};

/** The block of filled cells around a cell of a worksheet of `rows` × `cols`, up to the first empty row or column. */
export function filledBlock(
  filled: Filled,
  { row, col }: { row: number; col: number },
  rows: number,
  cols: number,
): CellRange {
  const block = { top: row, left: col, bottom: row, right: col };
  let width: number;
  do {
    // Every row first, so that a column beside a long block is looked at once and not for each of its rows.
    width = block.right - block.left;
    while (block.top > 0 && rowIn(filled, block.top - 1, block)) block.top -= 1;
    while (block.bottom < rows - 1 && rowIn(filled, block.bottom + 1, block)) block.bottom += 1;
    while (block.left > 0 && colIn(filled, block.left - 1, block)) block.left -= 1;
    while (block.right < cols - 1 && colIn(filled, block.right + 1, block)) block.right += 1;
  } while (block.right - block.left > width);
  return block;
}

/** `range` without the empty rows and columns at its edges; as it is when all of it is empty. */
export function filledPart(filled: Filled, range: CellRange): CellRange {
  const part = { ...range };
  while (part.bottom >= part.top && !rowIn(filled, part.bottom, part)) part.bottom -= 1;
  if (part.bottom < part.top) {
    return range;
  }
  while (!rowIn(filled, part.top, part)) part.top += 1;
  while (!colIn(filled, part.right, part)) part.right -= 1;
  while (!colIn(filled, part.left, part)) part.left += 1;
  return part;
}

// ----- The filter over a table -----

/** The cells a filter of a table is for: all but its totals, when it has a header to filter by. */
export const filteredPart = ({ top, left, bottom, right, header, totals }: TableArea): CellRange | null =>
  header ? { top, left, bottom: totals ? bottom - 1 : bottom, right } : null;

/**
 * The filter of a worksheet, `filter`, once a table `before` has become
 * `now`; either is null when there is none. The filter of a table goes along
 * with it, and ends when the table has no header any more. One that is over a
 * new table and more becomes the table's own when all it filters by is there.
 */
export function filterWithTable(
  filter: SheetFilter | null,
  before: SheetTable | null,
  now: SheetTable | null,
  rows: number,
  cols: number,
): SheetFilter | null {
  if (!filter?.headerRow || !now) {
    return filter;
  }
  const [own, area] = [before && filteredPart(before), filteredPart(now)];
  if (own && sameRange(own, filter)) {
    if (!area) {
      return null;
    }
    const columns = filter.columns.filter(({ col }) => col >= area.left && col <= area.right);
    return sameRange(area, filter) ? filter : validateFilter({ ...filter, ...area, columns }, rows, cols);
  }
  const isOver =
    area !== null &&
    !sameRange(area, filter) &&
    area.top === filter.top &&
    within(area, filter) &&
    filter.columns.every(({ col }) => col >= area.left && col <= area.right);
  return isOver ? validateFilter({ ...filter, ...area }, rows, cols) : filter;
}
