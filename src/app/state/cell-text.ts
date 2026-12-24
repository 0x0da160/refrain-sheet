// SPDX-License-Identifier: MIT
/**
 * A cell of the active sheet as text to sort by or add up. A number format
 * changes only how a number looks (`1,980円`), so both read the number under
 * it; a CSV cell has no format and is its own text.
 */
import { type EditorDocument, isWorkbook } from '../../core/editor-document';
import { sortText, valueText } from '../../core/workbook/cell/number-format';

type ReadCell = (row: number, col: number) => string;

/** Reads the cells of `doc` as a sort compares them. */
export function sortReader(doc: EditorDocument): ReadCell {
  return isWorkbook(doc)
    ? (row, col) => sortText(doc.evaluateCell(row, col), doc.getStyle(row, col)?.numberFormat)
    : (row, col) => doc.getDisplayValue(row, col);
}

/** Reads the cells of `doc` as the figures of a selection count them. */
export function figureReader(doc: EditorDocument): ReadCell {
  return isWorkbook(doc)
    ? (row, col) =>
        valueText(doc.evaluateCell(row, col), doc.getStyle(row, col)?.numberFormat, doc.displayLanguage)
    : (row, col) => doc.getValue(row, col);
}
