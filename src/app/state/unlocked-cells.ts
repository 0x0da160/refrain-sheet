// SPDX-License-Identifier: MIT
/**
 * The cells left open on a locked worksheet (`CellStyle.unlocked`), such as
 * the blanks of a form: Tab goes from one to the next.
 */
import { isWorkbook } from '../../core/editor-document';
import type { Worksheet } from '../../core/workbook/worksheet';
import { mergesOf } from './merged-cells';
import type { Selection, Tab } from './types';

/** The columns of the cells left open in `row`, in the order `step` goes. */
function unlockedCols(sheet: Worksheet, row: number, step: 1 | -1): number[] {
  const cols = [...(sheet.rowStyles(row) ?? [])].flatMap(([col, style]) => (style.unlocked ? [col] : []));
  return cols.sort((a, b) => (a - b) * step);
}

/**
 * The next open cell after `from`, or before it (`step` -1), along the rows;
 * null when there is none that way, and undefined where Tab goes to the cell
 * beside: the worksheet is not locked, has no open cell, or is sorted.
 */
export function nextUnlocked(
  tab: Tab,
  from: Selection,
  step: 1 | -1,
  isShown: (row: number, col: number) => boolean,
): Selection | null | undefined {
  const { doc } = tab;
  if (!isWorkbook(doc) || !doc.activeSheet.locked || doc.sort !== null) {
    return undefined;
  }
  const sheet = doc.activeSheet;
  const merges = mergesOf(tab);
  const isOpen = (row: number, col: number): boolean => !merges.covers(row, col) && isShown(row, col);
  for (let row = from.row; row >= 0 && row < doc.rowCount; row += step) {
    const col = unlockedCols(sheet, row, step).find(
      (at) => (row !== from.row || (at - from.col) * step > 0) && isOpen(row, at),
    );
    if (col !== undefined) {
      return { row, col };
    }
  }
  for (let row = 0; row < doc.rowCount; row++) {
    if (unlockedCols(sheet, row, 1).some((col) => isOpen(row, col))) {
      return null;
    }
  }
  return undefined;
}
