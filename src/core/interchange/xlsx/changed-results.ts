// SPDX-License-Identifier: MIT
/**
 * The formulas of an `.xlsx` file that come to something else after an edit,
 * whose stored results are written again: those that read a changed cell, and
 * those that count the rows on screen when some were hidden or shown.
 */
import { type CellRect, formulaCellsReading } from '../../workbook/recalc-dependents';
import type { RsfDocument } from '../../workbook/rsf-document';
import type { Worksheet } from '../../workbook/worksheet';
import { type Area, LAST_ROW } from './area';
import type { SheetEdit } from './edit-collect';
import { MAX_COL_INDEX } from './sheet-read';

type Edits = ReadonlyMap<Worksheet, SheetEdit>;

/** How much is looked at to find the formulas that read changed cells. */
const TRACE_BUDGET = 2_000_000;

/** Every cell the format has. */
const WHOLE: Area = { top: 0, left: 0, bottom: LAST_ROW, right: MAX_COL_INDEX };

/** The subtotals of the workbook when `edits` hide or show rows, by a filter or by hand. */
function recounted(doc: RsfDocument, edits: Edits): CellRect[] {
  return [...edits.values()].some(({ shown, features }) => shown?.hiddenRows || features?.filter)
    ? doc.sheets.flatMap((sheet) =>
        sheet.formulas
          .runs()
          .flat()
          .filter(({ template }) => template.subtotal)
          .map(({ start, end, col }) => ({ sheet, top: start, bottom: end, left: col, right: col })),
      )
    : [];
}

/** Whether `edits` can change what a formula comes to. */
export const changesResults = (doc: RsfDocument, edits: Edits): boolean =>
  [...edits.values()].some(({ cells }) => cells.size > 0) || recounted(doc, edits).length > 0;

/** Where the formulas are that `edits` reach; `moved` says that rows, columns or worksheets are not where they were. */
export function formulasReached(doc: RsfDocument, edits: Edits, moved: boolean): CellRect[] {
  const traced = !moved && !doc.sheets.some((sheet) => doc.hasSpills(sheet.id) || sheet.formulas.hasStrays);
  const changed = traced ? changedRects(edits) : null;
  const subtotals = recounted(doc, edits);
  const reached =
    changed &&
    formulaCellsReading(
      [...changed, ...subtotals],
      doc.sheets,
      (name) => doc.sheetByName(name),
      TRACE_BUDGET,
    );
  return reached
    ? [...subtotals, ...reached]
    : doc.sheets.flatMap((sheet) => (sheet.countFormulaCells() > 0 ? [{ sheet, ...WHOLE }] : []));
}

/** Changed ranges followed one by one; past this every formula is looked at instead. */
const MAX_TRACED = 2000;

/** The changed cells as rectangles, or null when they are too many to follow one by one. */
function changedRects(edits: ReadonlyMap<Worksheet, SheetEdit>): CellRect[] | null {
  const rects: CellRect[] = [];
  for (const [sheet, { cells }] of edits) {
    /** The last rectangle over each span of columns, which the next row may go on. */
    const open = new Map<string, CellRect>();
    for (const [row, line] of [...cells].sort((a, b) => a[0] - b[0])) {
      const cols = [...line.keys()].sort((a, b) => a - b);
      for (let i = 0; i < cols.length; i++) {
        const left = cols[i];
        while (cols[i + 1] === cols[i] + 1) i += 1;
        const key = `${left}:${cols[i]}`;
        const above = open.get(key);
        if (above?.bottom === row - 1) {
          above.bottom = row;
        } else {
          const rect = { sheet, top: row, bottom: row, left, right: cols[i] };
          open.set(key, rect);
          rects.push(rect);
        }
      }
      if (rects.length > MAX_TRACED) {
        return null;
      }
    }
  }
  return rects;
}
