// SPDX-License-Identifier: MIT
/**
 * The outer edge of a selected range (design system D-63). A grid line
 * belongs to the cell above it or before it, so the range's edge is drawn by
 * colouring the lines of the cells on both sides of it: the marks go on the
 * range's last row and column, and on the row and column just before it (a
 * header, when the range starts at the sheet's edge). The paper
 * look's stylesheet gives the marks their colour.
 *
 * Nothing is marked for a single cell, which has its own outline, nor while
 * the sheet is sorted, when the range's rows are not next to each other. An
 * edge outside the rendered window is not drawn.
 */
import type { CellRange } from '../../core/clipboard';

const BELOW = 'range-edge-below';
const AFTER = 'range-edge-after';

export function markRangeOutline(canvas: HTMLElement, range: CellRange | null, sorted: boolean): void {
  for (const old of canvas.querySelectorAll(`.${BELOW}, .${AFTER}`)) {
    old.classList.remove(BELOW, AFTER);
  }
  if (!range || sorted || (range.top === range.bottom && range.left === range.right)) {
    return;
  }
  const within = (index: number, first: number, last: number): boolean => index >= first && index <= last;
  for (const cell of canvas.querySelectorAll<HTMLElement>('[data-row][data-col]')) {
    const row = Number(cell.dataset.row);
    const col = Number(cell.dataset.col);
    cell.classList.toggle(
      BELOW,
      (row === range.bottom || row === range.top - 1) && within(col, range.left, range.right),
    );
    cell.classList.toggle(
      AFTER,
      (col === range.right || col === range.left - 1) && within(row, range.top, range.bottom),
    );
  }
  if (range.top === 0) {
    for (const head of canvas.querySelectorAll<HTMLElement>('[data-colhead]')) {
      head.classList.toggle(BELOW, within(Number(head.dataset.colhead), range.left, range.right));
    }
  }
  if (range.left === 0) {
    for (const head of canvas.querySelectorAll<HTMLElement>('[data-rowhead]')) {
      head.classList.toggle(AFTER, within(Number(head.dataset.rowhead), range.top, range.bottom));
    }
  }
}
