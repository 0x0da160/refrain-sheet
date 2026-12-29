// SPDX-License-Identifier: MIT
/**
 * The operations a row/column insertion or deletion on a workbook's active
 * worksheet carries besides the rows themselves: the formula rewrites on
 * every worksheet, the looks and comments a deletion takes with its cells,
 * and snapshots of what it shrinks (validation rules, the print area,
 * merged cells, links, tables, hidden rows and columns, objects and charts) so undo puts them back. Used by `StructuralOpsState`.
 */
import { axisAdjuster, bySheet, sheetNameKey } from '../../core/formula';
import type { CellChange, CommentChange, Operation, StyleChange } from '../../core/workbook/history';
import type { RsfDocument } from '../../core/rsf/document';
import type { Worksheet } from '../../core/workbook/worksheet';
import { showsSheet } from '../../core/workbook/chart/follow';
import { shiftLinksForDelete, shiftLinksForInsert, withPlaces } from '../../core/workbook/sheet/links';
import { nameRewrites } from './name-rewrites';
import { ruleRewrites } from './rule-rewrites';
import { objectPlaceRewrites, placeRewrites } from './links';

export interface StructuralRewrites {
  ahead: Operation[];
  active: Operation;
  others: Operation[];
}

/** The changes of the formulas on a worksheet that `rewrite` gives another text. */
export function rewrittenFormulas(sheet: Worksheet, rewrite: (src: string) => string): CellChange[] {
  const changes: CellChange[] = [];
  for (const { row, col, src } of sheet.listFormulaCells()) {
    const after = rewrite(src);
    if (after !== src) {
      changes.push({ row, col, before: src, after });
    }
  }
  return changes;
}

/** An operation for each of `sheets` with formulas that `rewrite` gives another text. */
export const rewritesOn = (
  sheets: readonly Worksheet[],
  rewrite: (src: string, homeSheet: string) => string,
): Operation[] =>
  sheets.flatMap((sheet) => {
    const changes = rewrittenFormulas(sheet, (src) => rewrite(src, sheet.name));
    return changes.length > 0 ? [{ type: 'cells', changes, sheetId: sheet.id, following: true }] : [];
  });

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
 * those point at its own worksheet, which is not being edited. The places in
 * this file that links lead to and the formulas of conditional formats follow
 * the same rules. The returned `others`
 * operations are already scoped to their worksheets and come after the change;
 * `ahead`, which has the links of objects follow, comes before it.
 */
export function formulaRewrites(
  doc: RsfDocument,
  axis: 'row' | 'col',
  op: 'insert' | 'delete',
  index: number,
  count: number,
): StructuralRewrites {
  const target = doc.activeSheet;
  const targetKey = sheetNameKey(target.name);
  const shouldMapCoords = (sheet: string | null): boolean =>
    sheet !== null && sheetNameKey(sheet) === targetKey;

  const rewrite = bySheet((homeSheet) =>
    axisAdjuster(axis, op, index, count, { homeSheet, shouldMapCoords }),
  );

  const changes: CellChange[] = [];
  for (const change of rewrittenFormulas(target, (src) => rewrite(src, target.name))) {
    const pos = axis === 'row' ? change.row : change.col;
    if (op === 'insert') {
      if (pos >= index) change[axis] += count;
    } else if (pos >= index + count) {
      change[axis] -= count;
    } else if (pos >= index) {
      continue; // the cell itself is deleted with its row/column
    }
    changes.push(change);
  }
  const others = rewritesOn(
    doc.sheets.filter((sheet) => sheet !== target),
    rewrite,
  );
  const shifted = (op === 'insert' ? shiftLinksForInsert : shiftLinksForDelete)(
    target.links,
    axis,
    index,
    count,
  );
  const placed = withPlaces(shifted, (formula) => rewrite(formula, target.name));
  if (placed !== shifted) {
    others.push({ type: 'links', before: shifted, after: placed, sheetId: target.id });
  }
  others.push(...placeRewrites(doc, rewrite, target.id));
  // The target's own rules follow with its rows and columns.
  others.push(
    ...ruleRewrites(
      doc.sheets.filter((sheet) => sheet !== target),
      rewrite,
    ),
    ...nameRewrites(doc, axisAdjuster(axis, op, index, count, { shouldMapCoords, onlyFixed: axis })),
  );
  return {
    active: { type: 'cells', changes, sheetId: target.id, following: true },
    others,
    ahead: objectPlaceRewrites(doc, rewrite),
  };
}

/** What stands ahead of a deletion of rows or columns so that undoing it brings back all it took. */
export const deletionSnapshots = (
  doc: RsfDocument,
  axis: 'row' | 'col',
  index: number,
  count: number,
): Operation[] => [
  ...sheetSnapshots(doc),
  ...objectsSnapshots(doc),
  ...clearedLooks(doc, axis, index, count),
];

/**
 * Clear the styles and comments of the active worksheet's rows or columns
 * `index..index+count-1`, placed right ahead of their deletion: undo inserts
 * the rows or columns again, and then gives their cells both back.
 */
function clearedLooks(doc: RsfDocument, axis: 'row' | 'col', index: number, count: number): Operation[] {
  const { activeSheet: sheet, activeSheetId: sheetId } = doc;
  const styles: StyleChange[] = [];
  const comments: CommentChange[] = [];
  if (axis === 'row') {
    for (let row = index; row < index + count; row++) {
      sheet.rowStyles(row)?.forEach((before, col) => styles.push({ row, col, before, after: null }));
      sheet.rowComments(row)?.forEach((before, col) => comments.push({ row, col, before, after: null }));
    }
  } else {
    const isDeleted = ([, col]: readonly [number, number, unknown]): boolean =>
      col >= index && col < index + count;
    for (const [row, col, before] of sheet.collectStyles().filter(isDeleted)) {
      styles.push({ row, col, before, after: null });
    }
    for (const [row, col, before] of sheet.collectComments().filter(isDeleted)) {
      comments.push({ row, col, before, after: null });
    }
  }
  return [
    ...(styles.length > 0 ? [{ type: 'styles' as const, changes: styles, sheetId }] : []),
    ...(comments.length > 0 ? [{ type: 'comments' as const, changes: comments, sheetId }] : []),
  ];
}

/**
 * The active worksheet's data-validation rules, conditional formats, sparklines, print
 * area, page setup, merged cells, links, tables, blocks of pivot tables, hidden rows and columns and their groups as they are,
 * placed ahead of a deletion so undo restores what it shrank or removed (see the
 * `validations`, `conditionalFormats`, `sparklines`, `printArea`, `pageSetup`, `merges`, `links`,
 * `tables`, `pivotBlocks`, `hiddenLines` and `lineGroups` operations).
 */
function sheetSnapshots(doc: RsfDocument): Operation[] {
  const { validations: rules, conditionalFormats: formats, printArea: area, merges } = doc.activeSheet;
  const { pageSetup: pages, links, tables, hiddenRows: rows, hiddenCols: cols } = doc.activeSheet;
  const {
    activeSheetId: sheetId,
    activeSheet: { sparklines, rowGroups, colGroups, pivotBlocks },
  } = doc;
  return [
    { type: 'validations', before: rules, after: rules, sheetId },
    { type: 'conditionalFormats', before: formats, after: formats, sheetId },
    { type: 'sparklines', before: sparklines, after: sparklines, sheetId },
    { type: 'printArea', before: area, after: area, sheetId },
    { type: 'pageSetup', before: pages, after: pages, sheetId },
    { type: 'merges', before: merges, after: merges, sheetId },
    { type: 'links', before: links, after: links, sheetId },
    { type: 'tables', before: tables, after: tables, sheetId },
    { type: 'pivotBlocks', before: pivotBlocks, after: pivotBlocks, sheetId },
    { type: 'hiddenLines', axis: 'row', before: rows, after: rows, sheetId },
    { type: 'hiddenLines', axis: 'col', before: cols, after: cols, sheetId },
    { type: 'lineGroups', axis: 'row', before: rowGroups, after: rowGroups, sheetId },
    { type: 'lineGroups', axis: 'col', before: colGroups, after: colGroups, sheetId },
  ];
}

/**
 * The objects as they stand, restored first on undo: the active worksheet's,
 * and those of every worksheet with a chart that shows it (a delete shrinks
 * the chart's range, which re-inserting the cells would not grow back).
 */
function objectsSnapshots(doc: RsfDocument): Operation[] {
  const active = doc.activeSheetId;
  return doc.sheets
    .filter((sheet) => sheet.id === active || showsSheet(sheet.objects, [active]))
    .map((sheet) => ({ type: 'objects', before: sheet.objects, after: sheet.objects, sheetId: sheet.id }));
}
