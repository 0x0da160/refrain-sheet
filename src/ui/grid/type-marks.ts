// SPDX-License-Identifier: MIT
/**
 * What the grid shows of a cell's type (`core/workbook/cell-types.ts`): a
 * small apostrophe on a text that looks like a number or a date, always; and
 * while View > Color by Type is on, the color and the icon of its type.
 */
import type { CellType } from '../../core/workbook/cell-types';
import { cellTypeAt, lookalikeAt } from '../../core/workbook/cell-types';
import type { RsfDocument } from '../../core/workbook/rsf-document';
import { CELL_TYPE_ICONS } from '../cell-type-icons';
import { createIcon } from '../icon';

/** The class of the grid while its cells have the color of their type. */
export const TYPE_COLORS = 'type-colors';

/**
 * Mark the painted `cell` at `row`, `col`; `colored` gives it the color of
 * its type instead of its own. Returns what its text looks like, for the
 * tooltip, or null.
 */
export function paintCellType(
  cell: HTMLElement,
  doc: RsfDocument,
  row: number,
  col: number,
  colored: boolean,
): CellType | null {
  const looksLike = lookalikeAt(doc, row, col);
  cell.classList.toggle('looks-otherwise', looksLike !== null);
  const type = colored ? cellTypeAt(doc, row, col) : null;
  if (type === null) {
    delete cell.dataset.celltype;
    return looksLike;
  }
  cell.dataset.celltype = type;
  // A light text on a dark fill could not be read without the fill.
  cell.style.backgroundColor = '';
  cell.style.color = '';
  cell.classList.remove('light-fill');
  cell.classList.toggle('icon-first', cell.style.textAlign === 'right');
  if (!cell.classList.contains('has-filter-button')) {
    cell.append(createIcon(CELL_TYPE_ICONS[type], 'cell-type-icon', 12));
  }
  return looksLike;
}
