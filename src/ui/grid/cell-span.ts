// SPDX-License-Identifier: MIT
/**
 * The cells a rendered cell element stands for: its own, or all the cells of
 * the merged block it shows (`merge-layer.ts` writes the block's last row and
 * column on it).
 */
import type { CellRange } from '../../core/clipboard';

export function spanOf(cell: HTMLElement): CellRange {
  const { row, col, bottom, right } = cell.dataset;
  const top = Number(row);
  const left = Number(col);
  return {
    top,
    left,
    bottom: bottom === undefined ? top : Number(bottom),
    right: right === undefined ? left : Number(right),
  };
}

/** Whether the two blocks of cells have a cell in common. */
export const spansMeet = (a: CellRange, b: CellRange): boolean =>
  a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right;
