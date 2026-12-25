// SPDX-License-Identifier: MIT
/** How far the cells of a worksheet reach that a print of all of it shows. */
import { type CellStyle, cellStylesEqual } from './cell/style';
import type { CellBlock } from './range-index';
import type { Worksheet } from './worksheet';

/** Rows and columns past the used cells that a block of them makes a print go on for: not those of whole columns. */
const MAX_REACH = 1000;

/** So many rows or columns that look alike past the used cells were given their look as whole ones. */
const WHOLE_ROWS = 80;
const WHOLE_COLUMNS = 30;

/** Whether a cell with nothing in it is seen: it has a fill or a line. */
export const showsBlank = (style: CellStyle | null): boolean =>
  style !== null &&
  Boolean(
    style.backgroundColor ??
    style.fillPattern ??
    style.fillGradient ??
    style.borderTop ??
    style.borderBottom ??
    style.borderLeft ??
    style.borderRight ??
    style.borderDiagonal,
  );

/**
 * The number of rows and columns up to the last cell that shows something:
 * a value, a fill, a line or a small chart, or merged cells and tables that
 * start among those. A look given to whole rows or columns goes on for ever, so it does
 * not count.
 */
export function printExtent(sheet: Worksheet): { rows: number; cols: number } {
  const { rows, cols } = looksExtent(sheet, withSparklines(sheet, sheet.usedExtent()));
  const blocks: readonly CellBlock[] = [...sheet.merges, ...sheet.tables.filter(({ look }) => look)];
  return blocks.reduce(
    (at, { top, left, bottom, right }) =>
      top < rows && left < cols && bottom < rows + MAX_REACH && right < cols + MAX_REACH
        ? { rows: Math.max(at.rows, bottom + 1), cols: Math.max(at.cols, right + 1) }
        : at,
    { rows, cols },
  );
}

const withSparklines = (sheet: Worksheet, used: { rows: number; cols: number }): typeof used =>
  sheet.sparklines.reduce(
    ({ rows, cols }, { bottom, right }) => ({
      rows: Math.max(rows, bottom + 1),
      cols: Math.max(cols, right + 1),
    }),
    used,
  );

function looksExtent(sheet: Worksheet, used: { rows: number; cols: number }): { rows: number; cols: number } {
  const { rowCount, columnCount } = sheet;
  const isLike = (row: number, col: number, nextRow: number, nextCol: number): boolean => {
    const [own, next] = [sheet.getStyle(row, col), sheet.getStyle(nextRow, nextCol)];
    return showsBlank(own) ? cellStylesEqual(own, next) : !showsBlank(next);
  };
  const cols = lastSeen(used.cols, columnCount, WHOLE_COLUMNS, {
    isSeen: (col) => someRow(sheet, (row) => showsBlank(sheet.getStyle(row, col))),
    isLike: (col, next) => !someRow(sheet, (row) => !isLike(row, col, row, next)),
  });
  let rows = used.rows;
  for (let col = 0; col < cols; col++) {
    rows = Math.max(
      rows,
      lastSeen(used.rows, rowCount, WHOLE_ROWS, {
        isSeen: (row) => showsBlank(sheet.getStyle(row, col)),
        isLike: (row, next) => isLike(row, col, next, col),
      }),
    );
  }
  return { rows, cols };
}

/** Whether `test` is true of a row that has a look. */
function someRow(sheet: Worksheet, test: (row: number) => boolean): boolean {
  for (let row = 0; row < sheet.rowCount; row++) {
    if (sheet.rowStyles(row) && test(row)) return true;
  }
  return false;
}

/** The number of lines, at least `used` of `count`, up to the last one seen, before so many alike that they stand for all. */
function lastSeen(
  used: number,
  count: number,
  whole: number,
  { isSeen, isLike }: { isSeen: (line: number) => boolean; isLike: (line: number, next: number) => boolean },
): number {
  let last = used;
  let from = used;
  while (from < count) {
    let to = from + 1;
    while (to < count && to - from < whole && isLike(from, to)) to += 1;
    if (to - from >= whole) {
      break;
    }
    if (isSeen(from)) last = to;
    from = to;
  }
  return last;
}
