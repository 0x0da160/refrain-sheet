// SPDX-License-Identifier: MIT
/**
 * The operations a row/column insertion or deletion on a workbook's active
 * worksheet carries besides the rows themselves: the formula rewrites on
 * every worksheet, and snapshots of what a deletion shrinks (validation
 * rules, the print area, objects and charts) so undo puts them back. Used
 * by `StructuralOpsState`.
 */
import { adjustFormulaForAxis, sheetNameKey } from '../../core/formula';
import type { CellChange, Operation } from '../../core/workbook/history';
import type { RsfDocument } from '../../core/workbook/rsf-document';
import { showsSheet } from '../../core/workbook/sheet-charts';

/**
 * Formula rewrites for a structural change on the active worksheet.
 *
 * Two groups of formulas are affected, and only these two:
 * - formulas **on the edited worksheet** whose unqualified references move
 *   (their own coordinates also shift, so they target post-change positions);
 * - formulas **on any other worksheet** that reference the edited worksheet
 *   explicitly (`Sheet1!A5`) — their own coordinates do not move.
 *
 * A formula on another worksheet with unqualified references is untouched:
 * those point at its own worksheet, which is not being edited. The returned
 * `others` operations are already scoped to their worksheets.
 */
export function formulaRewrites(
  doc: RsfDocument,
  axis: 'row' | 'col',
  op: 'insert' | 'delete',
  index: number,
  count: number,
): { active: CellChange[]; others: Operation[] } {
  const target = doc.activeSheet;
  const targetKey = sheetNameKey(target.name);
  const shouldMapCoords = (sheet: string | null): boolean =>
    sheet !== null && sheetNameKey(sheet) === targetKey;

  const active: CellChange[] = [];
  for (const { row, col, src } of target.listFormulaCells()) {
    const pos = axis === 'row' ? row : col;
    if (op === 'delete' && pos >= index && pos < index + count) {
      continue; // the cell itself is deleted with its row/column
    }
    const after = adjustFormulaForAxis(src, axis, op, index, count, {
      homeSheet: target.name,
      shouldMapCoords,
    });
    if (after === src) {
      continue;
    }
    let postRow = row;
    let postCol = col;
    if (axis === 'row') {
      postRow =
        op === 'insert' ? (row >= index ? row + count : row) : row >= index + count ? row - count : row;
    } else {
      postCol =
        op === 'insert' ? (col >= index ? col + count : col) : col >= index + count ? col - count : col;
    }
    active.push({ row: postRow, col: postCol, before: src, after });
  }

  const others: Operation[] = [];
  for (const sheet of doc.sheets) {
    if (sheet.id === target.id) {
      continue;
    }
    const changes: CellChange[] = [];
    for (const { row, col, src } of sheet.listFormulaCells()) {
      const after = adjustFormulaForAxis(src, axis, op, index, count, {
        homeSheet: sheet.name,
        shouldMapCoords,
      });
      if (after !== src) {
        changes.push({ row, col, before: src, after });
      }
    }
    if (changes.length > 0) {
      others.push({ type: 'cells', changes, sheetId: sheet.id });
    }
  }
  return { active, others };
}

/**
 * The active worksheet's data-validation rules, conditional formats and
 * print area as they are, placed ahead of a deletion so undo restores what it
 * shrank or removed (see the `validations`, `conditionalFormats` and
 * `printArea` operations).
 */
export function sheetSnapshots(doc: RsfDocument): Operation[] {
  const { validations: rules, conditionalFormats: formats, printArea: area } = doc.activeSheet;
  const sheetId = doc.activeSheetId;
  return [
    { type: 'validations', before: rules, after: rules, sheetId },
    { type: 'conditionalFormats', before: formats, after: formats, sheetId },
    { type: 'printArea', before: area, after: area, sheetId },
  ];
}

/**
 * The objects as they stand, restored first on undo: the active worksheet's,
 * and those of every worksheet with a chart that shows it (a delete shrinks
 * the chart's range, which re-inserting the cells would not grow back).
 */
export function objectsSnapshots(doc: RsfDocument): Operation[] {
  const active = doc.activeSheetId;
  return doc.sheets
    .filter((sheet) => sheet.id === active || showsSheet(sheet.objects, [active]))
    .map((sheet) => ({ type: 'objects', before: sheet.objects, after: sheet.objects, sheetId: sheet.id }));
}
