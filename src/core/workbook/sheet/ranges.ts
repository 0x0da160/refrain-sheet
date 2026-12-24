// SPDX-License-Identifier: MIT
/**
 * Everything a worksheet keeps by the cells it reaches over (validation
 * rules, conditional formats, the print area, merged cells, links, tables, hidden rows
 * and columns, and objects),
 * moved together when rows or columns are inserted or deleted.
 */
import { formatsAfterDelete, formatsAfterInsert } from '../conditional/places';
import type { CellConditionalFormat } from '../conditional/rule';
import {
  shiftValidationsForDelete,
  shiftValidationsForInsert,
  type CellValidation,
} from '../data-validation';
import { shiftSpansForDelete, shiftSpansForInsert, type HiddenSpans } from '../hidden-lines';
import { shiftMergesForDelete, shiftMergesForInsert, type MergedRange } from '../merged-cells';
import { shiftPrintAreaForDelete, shiftPrintAreaForInsert } from '../print-area';
import type { PrintArea } from '../../print-layout';
import { shiftLinksForDelete, shiftLinksForInsert, type SheetLinks } from './links';
import { shiftObjectsForDelete, shiftObjectsForInsert, type SheetObject } from './objects';
import { shiftTablesForDelete, shiftTablesForInsert, type SheetTables } from './tables';

interface RangeHolder {
  name: string;
  validations: CellValidation[];
  conditionalFormats: CellConditionalFormat[];
  printArea: PrintArea | null;
  merges: readonly MergedRange[];
  links: SheetLinks;
  tables: SheetTables;
  hiddenRows: HiddenSpans;
  hiddenCols: HiddenSpans;
  objects: SheetObject[];
}

/** After `count` rows or columns were inserted at `at`. */
export function shiftRangesForInsert(
  sheet: RangeHolder,
  axis: 'row' | 'col',
  at: number,
  count: number,
): void {
  sheet.validations = shiftValidationsForInsert(sheet.validations, axis, at, count);
  sheet.conditionalFormats = formatsAfterInsert(sheet.conditionalFormats, sheet.name, axis, at, count);
  sheet.printArea = shiftPrintAreaForInsert(sheet.printArea, axis, at, count);
  sheet.merges = shiftMergesForInsert(sheet.merges, axis, at, count);
  sheet.links = shiftLinksForInsert(sheet.links, axis, at, count);
  sheet.tables = shiftTablesForInsert(sheet.tables, axis, at, count);
  const lines = axis === 'row' ? 'hiddenRows' : 'hiddenCols';
  sheet[lines] = shiftSpansForInsert(sheet[lines], at, count);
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
  sheet.validations = shiftValidationsForDelete(sheet.validations, axis, index, count);
  sheet.conditionalFormats = formatsAfterDelete(sheet.conditionalFormats, sheet.name, axis, index, count);
  sheet.printArea = shiftPrintAreaForDelete(sheet.printArea, axis, index, count);
  sheet.merges = shiftMergesForDelete(sheet.merges, axis, index, count);
  sheet.links = shiftLinksForDelete(sheet.links, axis, index, count);
  sheet.tables = shiftTablesForDelete(sheet.tables, axis, index, count);
  const lines = axis === 'row' ? 'hiddenRows' : 'hiddenCols';
  sheet[lines] = shiftSpansForDelete(sheet[lines], index, count, left);
  sheet.objects = shiftObjectsForDelete(sheet.objects, axis, index, count, left);
}
