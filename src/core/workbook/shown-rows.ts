// SPDX-License-Identifier: MIT
/**
 * What a subtotal counts: the cells of a range in rows that are on screen and
 * that are not subtotals themselves (see `functions/subtotal.ts`). A chart
 * that leaves out hidden cells goes by the same rows.
 */
import type { LeftOut } from '../formula/eval-context';
import type { Leaving, RefArea } from '../formula/functions';
import { computeHiddenRows, filteredRowsOf, setFilteredRows } from './filter';
import { type FilteredWorkbook, workbookFilterSource } from './filter-source';
import { hiddenLines, spanAt } from './hidden-lines';
import type { Worksheet } from './worksheet';

/** Which cells of `area` a subtotal leaves out; null when it counts them all (see `EvalContext.leftOut`). */
export function leftOutOf(sheet: Worksheet, area: RefArea, leaving: Leaving): LeftOut | null {
  const filtered = leaving.filtered && sheet.filter ? filteredRowsOf(sheet.filter) : undefined;
  const hidden = leaving.byHand && sheet.hiddenRows.length > 0 ? hiddenLines(sheet.hiddenRows) : undefined;
  const { formulas } = sheet;
  const subtotals = new Set<number>();
  const lastCol = leaving.subtotals ? Math.min(area.right, sheet.columnCount - 1) : -1;
  for (let col = area.left; col <= lastCol; col++) {
    if (formulas.runsBetween(col, area.top, area.bottom).some(({ template }) => template.subtotal)) {
      subtotals.add(col);
    }
  }
  if (!filtered?.size && !hidden && subtotals.size === 0) {
    return null;
  }
  return (row, col) =>
    (filtered?.has(row) ?? false) ||
    (hidden?.has(row) ?? false) ||
    (subtotals.has(col) && (formulas.runAt(row, col)?.template.subtotal ?? false));
}

/** Whether `sheet` hides a row or column, by hand or by its filter, whose rows are worked out if nobody has. */
export function isLineHidden(
  workbook: FilteredWorkbook,
  sheet: Worksheet,
  axis: 'row' | 'col',
  line: number,
): boolean {
  if (spanAt(axis === 'row' ? sheet.hiddenRows : sheet.hiddenCols, line)) {
    return true;
  }
  const { filter } = sheet;
  if (axis === 'col' || !filter) {
    return false;
  }
  if (!filteredRowsOf(filter)) {
    setFilteredRows(filter, computeHiddenRows(filter, workbookFilterSource(workbook, sheet)));
  }
  return filteredRowsOf(filter)!.has(line);
}

/**
 * Work out what the filters hide that nobody has asked yet, as in a file just
 * opened, when a formula of the workbook counts the rows on screen. A
 * subtotal such a filter itself reads counts every row meanwhile. Returns
 * whether there was one, after which nothing computed before holds.
 */
export function learnFilteredRows(workbook: FilteredWorkbook): boolean {
  const unknown = workbook.sheets.filter(({ filter }) => filter && !filteredRowsOf(filter));
  const counts = (sheet: Worksheet): boolean =>
    sheet.formulas.runs().some((column) => column.some(({ template }) => template.subtotal));
  if (unknown.length === 0 || !workbook.sheets.some(counts)) {
    return false;
  }
  const found = unknown.map((sheet) =>
    computeHiddenRows(sheet.filter!, workbookFilterSource(workbook, sheet)),
  );
  unknown.forEach(({ filter }, i) => setFilteredRows(filter!, found[i]));
  return true;
}
