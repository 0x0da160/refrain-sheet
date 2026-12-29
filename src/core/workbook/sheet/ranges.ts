// SPDX-License-Identifier: MIT
/**
 * Everything a worksheet keeps by the cells it reaches over (validation
 * rules, conditional formats, the print area, the rows and columns of the page
 * setup, merged cells, links, tables, pivot tables, hidden rows and columns,
 * their groups, and objects), moved together when rows or columns are inserted or deleted.
 */
import { type CellConditionalFormat, formatPlaces } from '../conditional/rule';
import { type CellValidation, validationPlaces } from '../validation/rule';
import { shiftSpansForDelete, shiftSpansForInsert, type HiddenSpans } from '../hidden-lines';
import { type LineGroups, shiftGroupsForDelete, shiftGroupsForInsert } from '../line-groups';
import { shiftMergesForDelete, shiftMergesForInsert, type MergedRange } from '../merged-cells';
import { shiftPrintAreaForDelete, shiftPrintAreaForInsert } from '../print-area';
import { type PageSetup, shiftPageSetupForDelete, shiftPageSetupForInsert } from '../page-setup';
import type { PrintArea } from '../../print-layout';
import { type SheetSparklines, sparklinePlaces } from '../sparkline/rule';
import { type PivotBlocks, shiftPivotBlocksForDelete, shiftPivotBlocksForInsert } from '../../pivot/block';
import { shiftLinksForDelete, shiftLinksForInsert, type SheetLinks } from './links';
import { shiftObjectsForDelete, shiftObjectsForInsert, type SheetObject } from './objects';
import { shiftTablesForDelete, shiftTablesForInsert, type SheetTables } from './tables';

interface RangeHolder {
  name: string;
  validations: CellValidation[];
  conditionalFormats: CellConditionalFormat[];
  sparklines: SheetSparklines;
  printArea: PrintArea | null;
  pageSetup: PageSetup | null;
  merges: readonly MergedRange[];
  links: SheetLinks;
  tables: SheetTables;
  pivotBlocks: PivotBlocks;
  hiddenRows: HiddenSpans;
  hiddenCols: HiddenSpans;
  rowGroups: LineGroups;
  colGroups: LineGroups;
  objects: SheetObject[];
}

/** After `count` rows or columns were inserted at `at`. */
export function shiftRangesForInsert(
  sheet: RangeHolder,
  axis: 'row' | 'col',
  at: number,
  count: number,
): void {
  sheet.validations = validationPlaces.afterInsert(sheet.validations, sheet.name, axis, at, count);
  sheet.conditionalFormats = formatPlaces.afterInsert(sheet.conditionalFormats, sheet.name, axis, at, count);
  sheet.sparklines = sparklinePlaces.afterInsert(sheet.sparklines, sheet.name, axis, at, count);
  sheet.printArea = shiftPrintAreaForInsert(sheet.printArea, axis, at, count);
  sheet.pageSetup = shiftPageSetupForInsert(sheet.pageSetup, axis, at, count);
  sheet.merges = shiftMergesForInsert(sheet.merges, axis, at, count);
  sheet.links = shiftLinksForInsert(sheet.links, axis, at, count);
  sheet.tables = shiftTablesForInsert(sheet.tables, axis, at, count);
  sheet.pivotBlocks = shiftPivotBlocksForInsert(sheet.pivotBlocks, axis, at, count);
  const lines = axis === 'row' ? 'hiddenRows' : 'hiddenCols';
  sheet[lines] = shiftSpansForInsert(sheet[lines], at, count);
  const groups = axis === 'row' ? 'rowGroups' : 'colGroups';
  sheet[groups] = shiftGroupsForInsert(sheet[groups], at, count);
  sheet.objects = shiftObjectsForInsert(sheet.objects, axis, at, count);
}

/** After `count` rows or columns from `index` were deleted, which leaves `left` of them. */
export function shiftRangesForDelete(
  sheet: RangeHolder,
  axis: 'row' | 'col',
  index: number,
  count: number,
  left: number,
): void {
  sheet.validations = validationPlaces.afterDelete(sheet.validations, sheet.name, axis, index, count);
  sheet.conditionalFormats = formatPlaces.afterDelete(
    sheet.conditionalFormats,
    sheet.name,
    axis,
    index,
    count,
  );
  sheet.sparklines = sparklinePlaces.afterDelete(sheet.sparklines, sheet.name, axis, index, count);
  sheet.printArea = shiftPrintAreaForDelete(sheet.printArea, axis, index, count);
  sheet.pageSetup = shiftPageSetupForDelete(sheet.pageSetup, axis, index, count);
  sheet.merges = shiftMergesForDelete(sheet.merges, axis, index, count);
  sheet.links = shiftLinksForDelete(sheet.links, axis, index, count);
  sheet.tables = shiftTablesForDelete(sheet.tables, axis, index, count);
  sheet.pivotBlocks = shiftPivotBlocksForDelete(sheet.pivotBlocks, axis, index, count);
  const lines = axis === 'row' ? 'hiddenRows' : 'hiddenCols';
  sheet[lines] = shiftSpansForDelete(sheet[lines], index, count, left);
  const groups = axis === 'row' ? 'rowGroups' : 'colGroups';
  sheet[groups] = shiftGroupsForDelete(sheet[groups], index, count, left);
  sheet.objects = shiftObjectsForDelete(sheet.objects, axis, index, count, left);
}
