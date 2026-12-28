// SPDX-License-Identifier: MIT
/**
 * Cells as wide as their column, however narrow it is. A box is never narrower
 * than its padding and its borders, so in such a column a cell gives up a part
 * of its padding: it would push the rest of its row aside otherwise, away from
 * the merged cells and the lines that are placed by the widths of the columns.
 */
import { CELL_SIDE, sideInColumn } from '../../core/workbook/cell/text-fit';
import type { GridMeasurer } from './wrap-layout';

/** A cell with a button or an icon beside its text needs no more than this at 100%, px. */
const ROOMY = 40;

/** Make `cell` `width` px wide, on a sheet drawn `zoom` times its own size. */
export function setCellWidth(cell: HTMLElement, width: number, zoom: number): void {
  cell.style.width = `${width}px`;
  if (width < ROOMY * zoom) {
    cell.classList.add('narrow');
    cell.style.setProperty('--cell-width', `${width}px`);
    cell.style.setProperty('--cell-side', `${sideInColumn(width / zoom)}px`);
  } else if (cell.classList.contains('narrow')) {
    cell.classList.remove('narrow');
    cell.style.removeProperty('--cell-width');
    cell.style.removeProperty('--cell-side');
  }
}

/** The width for the text of a cell that is `width` px wide, px. */
export const textRoom = ({ chrome }: Pick<GridMeasurer, 'chrome'>, width: number, zoom: number): number =>
  width - chrome + 2 * (CELL_SIDE - sideInColumn(width / zoom)) * zoom;
