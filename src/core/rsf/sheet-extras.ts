// SPDX-License-Identifier: MIT
/**
 * `.rsf` keys that `codec.ts` reads and writes through this module
 * rather than itself (knowledge/formats/rsf/json-document.md): a
 * worksheet's `tabColor` and `folder` and the file's `folders`
 * (`folders.ts`), a worksheet's `validations`, its
 * `conditionalFormats` (`conditional-formats.ts`), its `sparklines` (`sparklines.ts`), its `objects`
 * (`sheet-objects.ts`), its `paper` square (`grid-paper.ts`), its
 * `rowHeights` (`row-heights.ts`), its `printArea` (`print-area.ts`), its
 * `pageSetup` (`page-setup.ts`), its `mergedCells` (`merged-cells.ts`), its `links` (`links.ts`), its `hiddenRows` and `hiddenColumns`
 * (`hidden-lines.ts`), its `rowGroups` and `columnGroups` (`line-groups.ts`), whether it is `hidden` itself, its pivot table link
 * (`pivot.ts`), its `pivotBlocks` (`pivot-blocks.ts`), and the file's `names` (`names.ts`) and `images` (`images.ts`). Like every key in the codec, a
 * known key with the wrong shape fails the whole file.
 */
import type { CellValidation } from '../workbook/validation/rule';
import {
  foldersFromJson,
  foldersToJson,
  placementFromJson,
  placementToJson,
  type RsfFolderList,
  type RsfSheetPlacement,
} from './folders';
import {
  backgroundFromJson,
  backgroundToJson,
  checkImageReferences,
  hasLaterPictures,
  imagesFromJson,
  imagesToJson,
  PICTURE_TYPES_VERSION,
  type RsfImageList,
} from './images';
import { NAMES_VERSION, namesFromJson, namesToJson, type RsfNameList } from './names';
import type { CellConditionalFormat } from '../workbook/conditional/rule';
import { conditionalFormatsFromJson, conditionalFormatsToJson } from './conditional-formats';
import type { SheetSparklines } from '../workbook/sparkline/rule';
import { sparklinesFromJson, sparklinesToJson } from './sparklines';
import { firstValidationsFromJson, validationRulesFromJson, validationsToJson } from './validations';
import { checkChartSources } from './sheet-charts';
import { objectsFromJson, objectsToJson } from './sheet-objects';
import { sheetFileFormOf, type SheetFileForm } from '../workbook/sheet/file-form';
import type { SheetObject } from '../workbook/sheet/objects';
import { isPaperSquare } from '../workbook/grid-paper';
import {
  spanFromText,
  spanToText,
  tidySpans,
  type HiddenSpan,
  type HiddenSpans,
} from '../workbook/hidden-lines';
import { type LineGroups, NO_GROUPS } from '../workbook/line-groups';
import { groupsFromJson, groupsToJson } from './line-groups';
import { MAX_MERGED_RANGES, tidyMerges, type MergedRange } from '../workbook/merged-cells';
import { linksFromJson, linksToJson } from './links';
import { tablesFromJson, tablesToJson } from './tables';
import type { SheetLinks } from '../workbook/sheet/links';
import type { SheetTables } from '../workbook/sheet/tables';
import { clampRowHeight } from '../workbook/row-heights';
import { clipPrintArea, parsePrintArea, printAreaToText } from '../workbook/print-area';
import type { PageSetup } from '../workbook/page-setup';
import type { PrintArea } from '../print-layout';
import type { PivotRecord } from '../pivot';
import type { PivotBlocks } from '../pivot/block';
import { pageSetupFromJson, pageSetupToJson } from './page-setup';
import { firstPivotFromJson, pivotFromJson, pivotToJson } from './pivot';
import { pivotBlocksFromJson, pivotBlocksToJson } from './pivot-blocks';

/** The file-level keys kept here: the sheet folders, the defined names and the pictures. */
export interface RsfFileExtras extends RsfFolderList, RsfNameList, RsfImageList {}

/** The document versions of files with something an older reader would misread. */
export const LATER_VERSIONS: readonly number[] = [PICTURE_TYPES_VERSION, NAMES_VERSION];

/** The one of {@link LATER_VERSIONS} that a file with `data` is, or null. */
export const laterVersion = (data: RsfFileExtras): number | null =>
  data.names && data.names.length > 0 ? NAMES_VERSION : hasLaterPictures(data) ? PICTURE_TYPES_VERSION : null;

/** The file's `folders`, `names` and `images` keys, each left out when empty. */
export function fileExtrasToJson(data: RsfFileExtras): { folders?: Json; names?: Json; images?: Json } {
  return { ...foldersToJson(data), ...namesToJson(data), ...imagesToJson(data) };
}

/**
 * Reads the file's `folders`, `names` and `images`, checking every worksheet's folder
 * and every image object's picture against them, and every chart's range
 * against the worksheets.
 */
export function fileExtrasFromJson(
  value: { [key: string]: unknown },
  sheets: ReadonlyArray<
    RsfSheetPlacement & {
      id: string;
      kind?: string;
      rowCount: number;
      columnCount: number;
      objects?: readonly SheetObject[];
      background?: string;
    }
  >,
  fail: Fail,
): RsfFileExtras {
  const out: RsfFileExtras = {
    ...foldersFromJson(value.folders, sheets, fail),
    ...namesFromJson(value.names, sheets, fail),
    ...imagesFromJson(value.images, fail),
  };
  checkImageReferences(out, sheets, fail);
  checkChartSources(sheets, fail);
  return out;
}

/** The worksheet fields this module reads and writes. */
export interface RsfSheetExtras extends RsfSheetPlacement {
  /** Data-validation rules, in the order they were applied (later wins). */
  validations?: CellValidation[];
  /** Conditional-formatting rules, in the order they were applied (later wins). */
  conditionalFormats?: CellConditionalFormat[];
  /** Shapes over the grid, bottom to top. */
  objects?: SheetObject[];
  /** The kind of file it is saved as on its own (`file-form.ts`). */
  file?: SheetFileForm;
  /** The id of the picture behind the cells. */
  background?: string;
  /** A grid-paper sheet's square side (px at 100% zoom). */
  paper?: number;
  /** Row heights a person set, as [row, px-at-100%] pairs in row order. */
  rowHeights?: Array<[number, number]>;
  /** The block File > Print… prints for "Print area". */
  printArea?: PrintArea;
  /** How its pages are made; absent = as the print panel is set in the browser. */
  pageSetup?: PageSetup;
  /** Blocks of cells shown as one, top to bottom and left to right; none overlaps another. */
  mergedCells?: readonly MergedRange[];
  /** Links of cells, top to bottom and left to right; none overlaps another (`links.ts`). */
  links?: SheetLinks;
  /** The small charts in cells (`sparklines.ts`). */
  sparklines?: SheetSparklines;
  /** Tables, top to bottom and left to right; none overlaps another (`tables.ts`). */
  tables?: SheetTables;
  /** What the cells of a file's pivot tables are about (`pivot-blocks.ts`). */
  pivotBlocks?: PivotBlocks;
  /** The rows and columns a person hid, as spans in order; never all of them. */
  hiddenRows?: HiddenSpans;
  hiddenColumns?: HiddenSpans;
  /** The groups of rows and columns that can be folded away. */
  rowGroups?: LineGroups;
  columnGroups?: LineGroups;
  /** The worksheet strip leaves the worksheet out. */
  hidden?: boolean;
  /**
   * A pivot table sheet's link: the worksheet it reads, and how it was built
   * (`pivot.ts`; the `pivotTable` key).
   */
  pivot?: PivotRecord;
}

type Fail = (reason?: 'too-large') => never;
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** A worksheet's extra keys, for its JSON object. */
export function sheetExtrasToJson(sheet: RsfSheetExtras): { [key: string]: Json } {
  const out: { [key: string]: Json } = { ...placementToJson(sheet), ...backgroundToJson(sheet) };
  if (sheet.file) {
    out.file = { ...sheet.file };
  }
  if (sheet.validations && sheet.validations.length > 0) {
    Object.assign(out, validationsToJson(sheet.validations));
  }
  if (sheet.conditionalFormats && sheet.conditionalFormats.length > 0) {
    out.conditionalFormats = conditionalFormatsToJson(sheet.conditionalFormats);
  }
  if (sheet.sparklines && sheet.sparklines.length > 0) {
    out.sparklines = sparklinesToJson(sheet.sparklines);
  }
  if (sheet.objects && sheet.objects.length > 0) {
    out.objects = objectsToJson(sheet.objects);
  }
  if (sheet.paper !== undefined) {
    out.paper = sheet.paper;
  }
  if (sheet.rowHeights && sheet.rowHeights.length > 0) {
    out.rowHeights = Object.fromEntries(sheet.rowHeights.map(([row, px]) => [String(row + 1), px]));
  }
  if (sheet.printArea) {
    out.printArea = printAreaToText(sheet.printArea);
  }
  if (sheet.pageSetup) {
    out.pageSetup = pageSetupToJson(sheet.pageSetup);
  }
  Object.assign(out, blocksToJson(sheet));
  if (sheet.hiddenRows && sheet.hiddenRows.length > 0) {
    out.hiddenRows = sheet.hiddenRows.map((span) => spanToText(span, 'row'));
  }
  if (sheet.hiddenColumns && sheet.hiddenColumns.length > 0) {
    out.hiddenColumns = sheet.hiddenColumns.map((span) => spanToText(span, 'col'));
  }
  const rowGroups = groupsToJson(sheet.rowGroups ?? NO_GROUPS, 'row');
  const columnGroups = groupsToJson(sheet.columnGroups ?? NO_GROUPS, 'col');
  Object.assign(out, rowGroups && { rowGroups }, columnGroups && { columnGroups });
  if (sheet.hidden) {
    out.hidden = true;
  }
  if (sheet.pivot) {
    out.pivotTable = pivotToJson(sheet.pivot);
  }
  return out;
}

/** The worksheet's lists of blocks of cells, each left out when empty ({@link blocksFromJson} reads them). */
function blocksToJson({ mergedCells, links, tables, pivotBlocks }: RsfSheetExtras): { [key: string]: Json } {
  return {
    ...(mergedCells?.length ? { mergedCells: mergedCells.map(printAreaToText) } : {}),
    ...(links?.length ? { links: linksToJson(links) } : {}),
    ...(tables?.length ? { tables: tablesToJson(tables) } : {}),
    ...(pivotBlocks?.length ? { pivotBlocks: pivotBlocksToJson(pivotBlocks) } : {}),
  };
}

/** The settings of the file a sheet came from. */
const fileFromJson = (value: unknown, fail: Fail): Pick<RsfSheetExtras, 'file'> =>
  value === undefined ? {} : { file: sheetFileFormOf(value) ?? fail() };

/**
 * Reads a worksheet's extra keys. `sheet` is the worksheet as read so far;
 * its kind and size bound the validation ranges.
 */
export function sheetExtrasFromJson(
  value: { [key: string]: unknown },
  sheet: { kind?: string; rowCount: number; columnCount: number },
  fail: Fail,
): RsfSheetExtras {
  const out: RsfSheetExtras = {
    ...placementFromJson(value, fail),
    ...backgroundFromJson(value.background, sheet.kind, fail),
    ...fileFromJson(value.file, fail),
  };
  const validations = gridList(value.validationRules, sheet, fail, validationRulesFromJson);
  const first = gridList(value.validations, sheet, fail, firstValidationsFromJson);
  if (validations ?? first) {
    out.validations = validations ?? first;
  }
  const formats = gridList(value.conditionalFormats, sheet, fail, conditionalFormatsFromJson);
  if (formats) {
    out.conditionalFormats = formats;
  }
  const sparklines = gridList(value.sparklines, sheet, fail, sparklinesFromJson);
  if (sparklines) {
    out.sparklines = sparklines;
  }
  const objects = gridList(value.objects, sheet, fail, objectsFromJson);
  if (objects) {
    out.objects = objects;
  }
  if (value.paper !== undefined) {
    out.paper = (sheet.kind ?? 'grid') === 'grid' && isPaperSquare(value.paper) ? value.paper : fail();
  }
  if (value.rowHeights !== undefined) {
    const heights = rowHeightsFromJson(value.rowHeights, sheet, fail);
    if (heights.length > 0) {
      out.rowHeights = heights;
    }
  }
  if (value.printArea !== undefined) {
    // Written as "A1:F40" (upper case, no `$`); a block reaching past the
    // worksheet is cut to it, and one wholly outside it is dropped.
    const text = value.printArea;
    const area = typeof text === 'string' ? parsePrintArea(text) : null;
    if (!area || printAreaToText(area) !== text || (sheet.kind ?? 'grid') !== 'grid') {
      return fail();
    }
    const clipped = clipPrintArea(area, sheet.rowCount, sheet.columnCount);
    if (clipped) {
      out.printArea = clipped;
    }
  }
  if (value.pageSetup !== undefined) {
    const isGrid = (sheet.kind ?? 'grid') === 'grid';
    out.pageSetup = isGrid
      ? pageSetupFromJson(value.pageSetup, sheet.rowCount, sheet.columnCount, fail)
      : fail();
  }
  Object.assign(out, blocksFromJson(value, sheet, fail));
  const isPaper = out.paper !== undefined;
  Object.assign(out, hiddenFromJson(value, sheet, fail, isPaper), foldsFromJson(value, sheet, fail, isPaper));
  // `pivotTable` holds every setting; the first release's `pivot` is still read, and the newer key wins.
  if (value.pivot !== undefined || value.pivotTable !== undefined) {
    if ((sheet.kind ?? 'grid') !== 'grid') {
      return fail();
    }
    const first = value.pivot === undefined ? undefined : firstPivotFromJson(value.pivot, fail);
    out.pivot = value.pivotTable === undefined ? first : pivotFromJson(value.pivotTable, fail);
  }
  return out;
}

/** The worksheet's lists of blocks of cells: `mergedCells`, `links`, `tables` and `pivotBlocks`. */
function blocksFromJson(
  value: { [key: string]: unknown },
  sheet: { kind?: string; rowCount: number; columnCount: number },
  fail: Fail,
): Pick<RsfSheetExtras, 'mergedCells' | 'links' | 'tables' | 'pivotBlocks'> {
  const mergedCells = gridList(value.mergedCells, sheet, fail, mergedCellsFromJson);
  const links = gridList(value.links, sheet, fail, linksFromJson);
  const tables = gridList(value.tables, sheet, fail, tablesFromJson);
  const pivotBlocks = gridList(value.pivotBlocks, sheet, fail, pivotBlocksFromJson);
  return {
    ...(mergedCells ? { mergedCells } : {}),
    ...(links ? { links } : {}),
    ...(tables ? { tables } : {}),
    ...(pivotBlocks ? { pivotBlocks } : {}),
  };
}

/**
 * What a person hid: the worksheet's `hiddenRows` and `hiddenColumns`, which
 * grid paper has none of, and `hidden` for the worksheet itself.
 */
function hiddenFromJson(
  value: { [key: string]: unknown },
  sheet: { kind?: string; rowCount: number; columnCount: number },
  fail: Fail,
  isPaper: boolean,
): Pick<RsfSheetExtras, 'hiddenRows' | 'hiddenColumns' | 'hidden'> {
  const out: Pick<RsfSheetExtras, 'hiddenRows' | 'hiddenColumns' | 'hidden'> = {};
  const hiddenRows = gridList(value.hiddenRows, sheet, fail, (list, rows) =>
    hiddenSpansFromJson(list, 'row', rows, fail),
  );
  if (hiddenRows && !isPaper) {
    out.hiddenRows = hiddenRows;
  }
  const hiddenColumns = gridList(value.hiddenColumns, sheet, fail, (list, _rows, cols) =>
    hiddenSpansFromJson(list, 'col', cols, fail),
  );
  if (hiddenColumns && !isPaper) {
    out.hiddenColumns = hiddenColumns;
  }
  if (value.hidden !== undefined) {
    if (typeof value.hidden !== 'boolean') {
      return fail();
    }
    if (value.hidden) {
      out.hidden = true;
    }
  }
  return out;
}

/** The worksheet's `rowGroups` and `columnGroups`, which grid paper has none of either. */
function foldsFromJson(
  value: { [key: string]: unknown },
  { kind = 'grid', rowCount, columnCount }: { kind?: string; rowCount: number; columnCount: number },
  fail: Fail,
  isPaper: boolean,
): Pick<RsfSheetExtras, 'rowGroups' | 'columnGroups'> {
  const { rowGroups, columnGroups } = value;
  if (kind !== 'grid' && (rowGroups !== undefined || columnGroups !== undefined)) {
    return fail();
  }
  const rows = rowGroups === undefined ? undefined : groupsFromJson(rowGroups, 'row', rowCount, fail);
  const cols =
    columnGroups === undefined ? undefined : groupsFromJson(columnGroups, 'col', columnCount, fail);
  return isPaper ? {} : { ...(rows && { rowGroups: rows }), ...(cols && { columnGroups: cols }) };
}

/**
 * A grid-only list key (`conditionalFormats`, `objects`) read by `read`
 * against the worksheet's size: undefined when absent or empty, and
 * `bad-shape` on any other kind of worksheet.
 */
function gridList<T extends readonly unknown[]>(
  value: unknown,
  sheet: { kind?: string; rowCount: number; columnCount: number },
  fail: Fail,
  read: (value: unknown, rowCount: number, columnCount: number, fail: Fail) => T,
): T | undefined {
  if (value === undefined) {
    return undefined;
  }
  if ((sheet.kind ?? 'grid') !== 'grid') {
    return fail();
  }
  const list = read(value, sheet.rowCount, sheet.columnCount, fail);
  return list.length > 0 ? list : undefined;
}

/**
 * `["A1:C1", "B3:B5"]`, each spelled as the writer does. A block reaching
 * past the worksheet is cut to it; a single cell, and a block over an
 * earlier one, is dropped.
 */
function mergedCellsFromJson(value: unknown, rows: number, cols: number, fail: Fail): MergedRange[] {
  if (!Array.isArray(value)) {
    return fail();
  }
  if (value.length > MAX_MERGED_RANGES) {
    return fail('too-large');
  }
  const ranges = value.map((text: unknown) => {
    const range = typeof text === 'string' ? parsePrintArea(text) : null;
    return range && printAreaToText(range) === text ? range : fail();
  });
  return tidyMerges(ranges, rows, cols);
}

/** Most spans of hidden rows, or of hidden columns, one worksheet may list. */
const MAX_HIDDEN_SPANS = 1_000_000;

/**
 * `["3:5", "9:9"]` (rows from 1) or `["C:E"]` (columns), each spelled as the
 * writer does. A span reaching past the worksheet is cut to it, and a list
 * that would hide everything hides nothing.
 */
function hiddenSpansFromJson(value: unknown, axis: 'row' | 'col', size: number, fail: Fail): HiddenSpans {
  if (!Array.isArray(value)) {
    return fail();
  }
  if (value.length > MAX_HIDDEN_SPANS) {
    return fail('too-large');
  }
  const spans = value.map((text: unknown): HiddenSpan => spanFromText(text, axis) ?? fail());
  return tidySpans(spans, size);
}

/**
 * `{ "3": 40 }`: a grid worksheet's row heights by 1-based row number, in px
 * at 100% zoom (clamped into range). A row past the worksheet's rows is
 * dropped; a key that is not a row number, or a height that is not a
 * number, is `bad-shape`.
 */
function rowHeightsFromJson(
  value: unknown,
  sheet: { kind?: string; rowCount: number },
  fail: Fail,
): Array<[number, number]> {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    (sheet.kind ?? 'grid') !== 'grid'
  ) {
    return fail();
  }
  const out: Array<[number, number]> = [];
  for (const [key, px] of Object.entries(value)) {
    if (!/^[1-9][0-9]{0,8}$/.test(key) || typeof px !== 'number' || !Number.isFinite(px)) {
      return fail();
    }
    const row = Number(key) - 1;
    if (row < sheet.rowCount) {
      out.push([row, clampRowHeight(px)]);
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}
