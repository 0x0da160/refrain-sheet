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
 * edge outside the rendered window is not drawn. Next to hidden rows or
 * columns, "before" and "after" are the first ones shown past them.
 */
import type { CellRange } from '../../core/clipboard';
import { spanOf } from './cell-span';

const BELOW = 'range-edge-below';
const AFTER = 'range-edge-after';

/** The shown row and column before a range, and after it, past any hidden ones: -1, or the count, at the sheet's edge. */
export interface Around {
  before: { row: number; col: number };
  after: { row: number; col: number };
}

const nextTo = ({ top, left, bottom, right }: CellRange): Around => ({
  before: { row: top - 1, col: left - 1 },
  after: { row: bottom + 1, col: right + 1 },
});

export function markRangeOutline(
  canvas: HTMLElement,
  range: CellRange | null,
  sorted: boolean,
  { before, after }: Around = nextTo(range ?? { top: 0, left: 0, bottom: 0, right: 0 }),
): void {
  for (const old of canvas.querySelectorAll(`.${BELOW}, .${AFTER}`)) {
    old.classList.remove(BELOW, AFTER);
  }
  if (!range || sorted || (range.top === range.bottom && range.left === range.right)) {
    return;
  }
  const within = (index: number, first: number, last: number): boolean => index >= first && index <= last;
  for (const cell of canvas.querySelectorAll<HTMLElement>('[data-row][data-col]')) {
    const { top, left, bottom, right } = spanOf(cell);
    cell.classList.toggle(
      BELOW,
      (within(bottom, range.bottom, after.row - 1) || within(bottom, before.row, range.top - 1)) &&
        left <= range.right &&
        right >= range.left,
    );
    cell.classList.toggle(
      AFTER,
      (within(right, range.right, after.col - 1) || within(right, before.col, range.left - 1)) &&
        top <= range.bottom &&
        bottom >= range.top,
    );
  }
  if (before.row < 0) {
    for (const head of canvas.querySelectorAll<HTMLElement>('[data-colhead]')) {
      head.classList.toggle(BELOW, within(Number(head.dataset.colhead), range.left, range.right));
    }
  }
  if (before.col < 0) {
    for (const head of canvas.querySelectorAll<HTMLElement>('[data-rowhead]')) {
      head.classList.toggle(AFTER, within(Number(head.dataset.rowhead), range.top, range.bottom));
    }
  }
}
