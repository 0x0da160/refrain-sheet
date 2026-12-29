// SPDX-License-Identifier: MIT
import { axisMover, bySheet, movedAxisIndex, sheetNameKey } from '../../core/formula';
import type { CommentChange, HistoryEntry, Operation, StyleChange } from '../../core/workbook/history';
import { formatPlaces } from '../../core/workbook/conditional/rule';
import type { RangedRule } from '../../core/workbook/rules/area';
import type { RulePlaces } from '../../core/workbook/rules/places';
import { sparklinePlaces } from '../../core/workbook/sparkline/rule';
import { validationPlaces } from '../../core/workbook/validation/rule';
import type { RsfDocument } from '../../core/rsf/document';
import type { Worksheet } from '../../core/workbook/worksheet';
import { showsSheet } from '../../core/workbook/chart/follow';
import {
  moveObjects,
  shiftObjectsForDelete,
  shiftObjectsForInsert,
  type SheetObject,
} from '../../core/workbook/sheet/objects';
import { moveSpans, shiftSpansForDelete, shiftSpansForInsert } from '../../core/workbook/hidden-lines';
import { moveGroups, shiftGroupsForDelete, shiftGroupsForInsert } from '../../core/workbook/line-groups';
import { moveMerges, shiftMergesForDelete, shiftMergesForInsert } from '../../core/workbook/merged-cells';
import { rowHeightsAt } from '../../core/workbook/row-heights';
import {
  movePageSetup,
  shiftPageSetupForDelete,
  shiftPageSetupForInsert,
} from '../../core/workbook/page-setup';
import {
  movePrintArea,
  shiftPrintAreaForDelete,
  shiftPrintAreaForInsert,
} from '../../core/workbook/print-area';
import {
  moveLinks,
  type SheetLinks,
  shiftLinksForDelete,
  shiftLinksForInsert,
  withPlaces,
} from '../../core/workbook/sheet/links';
import {
  movePivotBlocks,
  shiftPivotBlocksForDelete,
  shiftPivotBlocksForInsert,
} from '../../core/pivot/block';
import { moveTables, shiftTablesForDelete, shiftTablesForInsert } from '../../core/workbook/sheet/tables';
import { colWidthsAt } from './col-widths';
import { rewritesOn, rewrittenFormulas } from './structural-rewrites';
import { nameRewrites } from './name-rewrites';
import { ruleRewrites } from './rule-rewrites';
import { objectPlaceRewrites, type ObjectsOperation, placeRewrites } from './links';

/**
 * Charts elsewhere that show this worksheet keep their ranges through a
 * move (the cells stay within the worksheet's rows and columns); these
 * snapshots put them back as they were on undo.
 */
function chartedSnapshots(doc: RsfDocument, sheetId: string): ObjectsOperation[] {
  return doc.sheets
    .filter((other) => other.id !== sheetId && showsSheet(other.objects, [sheetId]))
    .map((other) => ({ type: 'objects', before: other.objects, after: other.objects, sheetId: other.id }));
}

/**
 * Plan moving whole rows or columns of the active worksheet — `count` of
 * them starting at `from` — to the boundary `to` (a position in the current
 * layout: moving columns B:C to `to = 5` puts them just before the current
 * column F). A reorder, not an overwrite: the rows/columns passed over close
 * the gap, every formula reference follows the cell it pointed at, and the
 * moved cells keep their values, styles, comments, and widths or heights.
 * Null when the move is out of range or drops the span back onto itself.
 *
 * Recorded with the existing operations so undo/redo needs nothing new: the
 * formula rewrites in the pre-move layout, then clearing the source's
 * styles/comments (so undoing the delete gets them back), deleting the
 * source span, inserting it at the destination, and restoring its styles
 * and comments there. Data-validation rules, conditional formats, objects,
 * the print area, merged cells, links, tables and hidden rows or columns move the same way. `leading` (e.g. the filter-clear operations) goes
 * first.
 */
export function planAxisMove(
  doc: RsfDocument,
  colWidths: readonly number[],
  leading: Operation[],
  axis: 'row' | 'col',
  from: number,
  count: number,
  to: number,
): HistoryEntry | null {
  const length = axis === 'row' ? doc.rowCount : doc.columnCount;
  if (count < 1 || from < 0 || from + count > length || to < 0 || to > length) {
    return null;
  }
  if (to >= from && to <= from + count) {
    return null; // a drop back onto itself
  }
  const sheet = doc.activeSheet;
  const sheetId = sheet.id;
  const targetKey = sheetNameKey(sheet.name);
  const shouldMapCoords = (name: string | null): boolean => name !== null && sheetNameKey(name) === targetKey;
  const rewrite = bySheet((homeSheet) => axisMover(axis, from, count, to, { homeSheet, shouldMapCoords }));
  const inSpan = (row: number, col: number): boolean => {
    const v = axis === 'row' ? row : col;
    return v >= from && v < from + count;
  };

  const active = rewrittenFormulas(sheet, (src) => rewrite(src, sheet.name));
  const rewritten = new Map(active.map(({ row, col, after }) => [`${row},${col}`, after]));
  const elsewhere = doc.sheets.filter(({ id }) => id !== sheetId);
  const others = [
    ...rewritesOn(elsewhere, rewrite),
    ...placeRewrites(doc, rewrite, sheetId),
    ...ruleRewrites(elsewhere, rewrite),
    ...nameRewrites(doc, axisMover(axis, from, count, to, { shouldMapCoords, onlyFixed: axis })),
  ];

  // The moved span's values as they stand after the formula rewrites, in
  // the row-major (rows) or column-major (cols) shape the ops carry.
  const valueAt = (row: number, col: number): string =>
    rewritten.get(`${row},${col}`) ?? doc.getValue(row, col);
  const data: string[][] =
    axis === 'row'
      ? Array.from({ length: count }, (_, i) =>
          Array.from({ length: doc.columnCount }, (_, c) => valueAt(from + i, c)),
        )
      : Array.from({ length: count }, (_, i) =>
          Array.from({ length: doc.rowCount }, (_, r) => valueAt(r, from + i)),
        );

  const dest = to > from ? to - count : to;
  const moved = (row: number, col: number): { row: number; col: number } =>
    axis === 'row'
      ? { row: movedAxisIndex(row, from, count, to), col }
      : { row, col: movedAxisIndex(col, from, count, to) };
  const clearStyles: StyleChange[] = [];
  const placeStyles: StyleChange[] = [];
  for (const [row, col, style] of sheet.collectStyles()) {
    if (inSpan(row, col)) {
      clearStyles.push({ row, col, before: style, after: null });
      placeStyles.push({ ...moved(row, col), before: null, after: style });
    }
  }
  const clearComments: CommentChange[] = [];
  const placeComments: CommentChange[] = [];
  for (const [row, col, text] of sheet.collectComments()) {
    if (inSpan(row, col)) {
      clearComments.push({ row, col, before: text, after: null });
      placeComments.push({ ...moved(row, col), before: null, after: text });
    }
  }
  const widths = axis === 'col' ? { widths: colWidthsAt(colWidths, from, count) } : {};
  const heights = axis === 'row' ? { heights: rowHeightsAt(sheet.rowHeights, from, count) } : {};

  const links = withPlaces(sheet.links, (formula) => rewrite(formula, sheet.name));
  // The links of objects: what the later operations put back has them lead on already.
  const linked = objectPlaceRewrites(doc, rewrite);
  const objectsOf = (id: string): readonly SheetObject[] | undefined =>
    linked.find((op) => op.sheetId === id)?.after;
  const ranged = rangedOps(
    sheet,
    { links, objects: objectsOf(sheetId) ?? sheet.objects },
    axis,
    from,
    count,
    to,
  );
  const charted = chartedSnapshots(doc, sheetId).map((op) => ({
    ...op,
    after: objectsOf(op.sheetId!) ?? op.after,
  }));
  const ops: Operation[] = [
    ...leading,
    ...ranged.snapshot,
    ...charted,
    ...linked,
    { type: 'cells', changes: active, sheetId, following: true },
    ...others,
    { type: 'styles', changes: clearStyles, sheetId },
    { type: 'comments', changes: clearComments, sheetId },
    axis === 'row'
      ? { type: 'rows', action: 'delete', index: from, count, data, sheetId, ...heights }
      : { type: 'cols', action: 'delete', index: from, count, data, sheetId, ...widths },
    axis === 'row'
      ? { type: 'rows', action: 'insert', index: dest, count, data, sheetId, ...heights }
      : { type: 'cols', action: 'insert', index: dest, count, data, sheetId, ...widths },
    { type: 'styles', changes: placeStyles, sheetId },
    { type: 'comments', changes: placeComments, sheetId },
    ...ranged.placed,
    ...charted,
  ];
  return { label: axis === 'row' ? 'history.moveRows' : 'history.moveCols', sheetId, ops };
}

/**
 * The moved worksheet's data-validation rules, conditional formats, objects,
 * print area, page setup, merged cells, links, tables
 * (the objects and links of `led`, with the places they lead to already moved) and hidden rows or columns: as they stand, restored first on undo (`snapshot`), and,
 * after the insert, put where their rows or columns went (`placed`; its
 * `before` is where the delete and insert alone leave them).
 */
function rangedOps(
  sheet: Worksheet,
  { links, objects }: { links: SheetLinks; objects: readonly SheetObject[] },
  axis: 'row' | 'col',
  from: number,
  count: number,
  to: number,
): { snapshot: Operation[]; placed: Operation[] } {
  const { id: sheetId, validations: rules, conditionalFormats: formats, merges, tables } = sheet;
  const { printArea: area, pageSetup: pages, sparklines, pivotBlocks: pivots } = sheet;
  const lines = axis === 'row' ? sheet.hiddenRows : sheet.hiddenCols;
  const groups = axis === 'row' ? sheet.rowGroups : sheet.colGroups;
  const dest = to > from ? to - count : to;
  /** Where the delete and insert alone leave the rules. */
  const structuralMove = <T extends RangedRule>(places: RulePlaces<T>, own: readonly T[]): T[] =>
    places.afterInsert(places.afterDelete(own, sheet.name, axis, from, count), sheet.name, axis, dest, count);
  return {
    snapshot: [
      { type: 'validations', before: rules, after: rules, sheetId },
      { type: 'conditionalFormats', before: formats, after: formats, sheetId },
      { type: 'sparklines', before: sparklines, after: sparklines, sheetId },
      { type: 'objects', before: sheet.objects, after: objects, sheetId },
      { type: 'printArea', before: area, after: area, sheetId },
      { type: 'pageSetup', before: pages, after: pages, sheetId },
      { type: 'merges', before: merges, after: merges, sheetId },
      { type: 'links', before: sheet.links, after: links, sheetId },
      { type: 'tables', before: tables, after: tables, sheetId },
      { type: 'pivotBlocks', before: pivots, after: pivots, sheetId },
      { type: 'hiddenLines', axis, before: lines, after: lines, sheetId },
      { type: 'lineGroups', axis, before: groups, after: groups, sheetId },
    ],
    placed: [
      {
        type: 'validations',
        before: structuralMove(validationPlaces, rules),
        after: validationPlaces.afterMove(rules, sheet.name, axis, from, count, to),
        sheetId,
      },
      {
        type: 'conditionalFormats',
        before: structuralMove(formatPlaces, formats),
        after: formatPlaces.afterMove(formats, sheet.name, axis, from, count, to),
        sheetId,
      },
      {
        type: 'sparklines',
        before: structuralMove(sparklinePlaces, sparklines),
        after: sparklinePlaces.afterMove(sparklines, sheet.name, axis, from, count, to),
        sheetId,
      },
      {
        type: 'objects',
        before: objectsAfterDeleteInsert(sheet, axis, from, count, to),
        after: moveObjects(objects, axis, from, count, to),
        sheetId,
      },
      {
        type: 'printArea',
        before: shiftPrintAreaForInsert(shiftPrintAreaForDelete(area, axis, from, count), axis, dest, count),
        after: movePrintArea(area, axis, from, count, to),
        sheetId,
      },
      {
        type: 'pageSetup',
        before: shiftPageSetupForInsert(shiftPageSetupForDelete(pages, axis, from, count), axis, dest, count),
        after: movePageSetup(pages, axis, from, count, to),
        sheetId,
      },
      {
        type: 'merges',
        before: shiftMergesForInsert(shiftMergesForDelete(merges, axis, from, count), axis, dest, count),
        after: moveMerges(merges, axis, from, count, to),
        sheetId,
      },
      {
        type: 'links',
        before: shiftLinksForInsert(shiftLinksForDelete(links, axis, from, count), axis, dest, count),
        after: moveLinks(links, axis, from, count, to),
        sheetId,
      },
      {
        type: 'tables',
        before: shiftTablesForInsert(shiftTablesForDelete(tables, axis, from, count), axis, dest, count),
        after: moveTables(tables, axis, from, count, to),
        sheetId,
      },
      {
        type: 'pivotBlocks',
        before: shiftPivotBlocksForInsert(
          shiftPivotBlocksForDelete(pivots, axis, from, count),
          axis,
          dest,
          count,
        ),
        after: movePivotBlocks(pivots, axis, from, count, to),
        sheetId,
      },
      {
        type: 'hiddenLines',
        axis,
        before: shiftSpansForInsert(shiftSpansForDelete(lines, from, count), dest, count),
        after: moveSpans(lines, from, count, to),
        sheetId,
      },
      {
        type: 'lineGroups',
        axis,
        before: shiftGroupsForInsert(shiftGroupsForDelete(groups, from, count), dest, count),
        after: moveGroups(groups, from, count, to),
        sheetId,
      },
    ],
  };
}

/** Where the delete and insert of a move leave the objects on their own. */
function objectsAfterDeleteInsert(
  sheet: { objects: readonly SheetObject[]; rowCount: number; columnCount: number },
  axis: 'row' | 'col',
  from: number,
  count: number,
  to: number,
): SheetObject[] {
  const dest = to > from ? to - count : to;
  const limit = (axis === 'row' ? sheet.rowCount : sheet.columnCount) - count;
  return shiftObjectsForInsert(
    shiftObjectsForDelete(sheet.objects, axis, from, count, limit),
    axis,
    dest,
    count,
  );
}
