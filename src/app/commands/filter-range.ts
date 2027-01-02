// SPDX-License-Identifier: MIT
/** Which rows and columns a filter takes in. */
import { type EditorDocument, isWorkbook } from '../../core/editor-document';
import { maxFilterSpan, type SheetFilter, validateFilter } from '../../core/workbook/filter';
import { shownHeading } from '../state/heading-row';

/** An inclusive rectangle of document cells. */
export interface FilterSpan {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/**
 * The last row of `range` that is not one of the subtotals under its data,
 * which would otherwise be filtered with it.
 */
export function aboveSubtotals(doc: EditorDocument, { top, left, bottom, right }: FilterSpan): number {
  const isSubtotal = (row: number): boolean => {
    for (let col = left; col <= right; col++) {
      if (isWorkbook(doc) && doc.activeSheet.formulas.runAt(row, col)?.template.subtotal) {
        return true;
      }
    }
    return false;
  };
  let last = bottom;
  while (last > top && isSubtotal(last)) {
    last -= 1;
  }
  return last;
}

/** True when any cell of `row` in columns `left..right` holds a value. */
export function rowHasDataIn(doc: EditorDocument, row: number, left: number, right: number): boolean {
  for (let c = left; c <= right; c++) {
    if (doc.getValue(row, c) !== '') {
      return true;
    }
  }
  return false;
}

/** The last row of `filter` with the rows of data right below it taken in, but for their subtotals. */
export function grownBottom(doc: EditorDocument, filter: SheetFilter): number {
  const { top, left, right } = filter;
  const end = Math.min(doc.rowCount, top + maxFilterSpan(filter.headerRow)) - 1;
  let { bottom } = filter;
  while (bottom < end && rowHasDataIn(doc, bottom + 1, left, right)) {
    bottom += 1;
  }
  return aboveSubtotals(doc, { top: filter.bottom, left, bottom, right });
}

/**
 * The filter the menus of the columns work with: the one of the sheet, or else
 * {@link headingFilter}. Some programs write a filter of an `.xlsx` file as its
 * heading alone, which is to filter the rows below it.
 */
export function menuFilter(doc: EditorDocument): SheetFilter | null {
  const { filter } = doc;
  if (!filter?.headerRow || filter.bottom > filter.top) {
    return filter ?? headingFilter(doc);
  }
  return { ...filter, bottom: grownBottom(doc, filter) };
}

/**
 * A filter of the whole table under its heading that hides nothing yet, which
 * the menu of a column works with while there is none. Null for a worksheet,
 * and for a file without a heading.
 */
function headingFilter(doc: EditorDocument): SheetFilter | null {
  const heading = shownHeading(doc);
  if (!heading) {
    return null;
  }
  const top = heading.row;
  const bottom = Math.min(doc.rowCount, top + maxFilterSpan(true)) - 1;
  const span = { top, left: 0, bottom, right: doc.columnCount - 1 };
  return validateFilter({ ...span, headerRow: true, columns: [] }, doc.rowCount, doc.columnCount);
}
