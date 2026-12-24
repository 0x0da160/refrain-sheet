// SPDX-License-Identifier: MIT
/**
 * `.rsf` keys that `codec.ts` reads and writes through this module
 * rather than itself (knowledge/formats/rsf/json-document.md): a
 * worksheet's `tabColor` and `folder` and the file's `folders`
 * (`folders.ts`), a worksheet's `validations`, its
 * `conditionalFormats` (`conditional-formats.ts`), its `objects`
 * (`sheet-objects.ts`), its `paper` square (`grid-paper.ts`), its
 * `rowHeights` (`row-heights.ts`), its `printArea` (`print-area.ts`), its
 * `mergedCells` (`merged-cells.ts`), its `links` (`links.ts`), its `hiddenRows` and `hiddenColumns`
 * (`hidden-lines.ts`), whether it is `hidden` itself, its pivot table link
 * (`pivot.ts`), and the file's `images` (`images.ts`). Like every key in the codec, a
 * known key with the wrong shape fails the whole file.
 */
import { cellLabel, columnIndex, parseRef } from '../formula';
import {
  MAX_VALIDATION_LIST_VALUES,
  MAX_VALIDATION_RULES,
  MAX_VALIDATION_VALUE_LENGTH,
  validateValidation,
  type CellValidation,
  type ValidationRule,
} from '../workbook/data-validation';
import {
  foldersFromJson,
  foldersToJson,
  placementFromJson,
  placementToJson,
  type RsfFolderList,
  type RsfSheetPlacement,
} from './folders';
import { checkImageReferences, imagesFromJson, imagesToJson, type RsfImageList } from './images';
import type { CellConditionalFormat } from '../workbook/conditional-format';
import { conditionalFormatsFromJson, conditionalFormatsToJson } from './conditional-formats';
import { checkChartSources } from './sheet-charts';
import { objectsFromJson, objectsToJson } from './sheet-objects';
import type { SheetObject } from '../workbook/sheet/objects';
import { isPaperSquare } from '../workbook/grid-paper';
import { spanToText, tidySpans, type HiddenSpan, type HiddenSpans } from '../workbook/hidden-lines';
import { MAX_MERGED_RANGES, tidyMerges, type MergedRange } from '../workbook/merged-cells';
import { linksFromJson, linksToJson } from './links';
import { tablesFromJson, tablesToJson } from './tables';
import type { SheetLinks } from '../workbook/sheet/links';
import type { SheetTables } from '../workbook/sheet/tables';
import { clampRowHeight } from '../workbook/row-heights';
import { clipPrintArea, parsePrintArea, printAreaToText } from '../workbook/print-area';
import type { PrintArea } from '../print-layout';
import type { PivotRecord } from '../pivot';
import { firstPivotFromJson, pivotFromJson, pivotToJson } from './pivot';

/** The file-level keys kept here: the sheet folders and the pictures. */
export interface RsfFileExtras extends RsfFolderList, RsfImageList {}

/** The file's `folders` and `images` keys, each left out when empty. */
export function fileExtrasToJson(data: RsfFileExtras): { folders?: Json; images?: Json } {
  return { ...foldersToJson(data), ...imagesToJson(data) };
}

/**
 * Reads the file's `folders` and `images`, checking every worksheet's folder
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
    }
  >,
  fail: Fail,
): RsfFileExtras {
  const out: RsfFileExtras = {
    ...foldersFromJson(value.folders, sheets, fail),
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
  /** A grid-paper sheet's square side (px at 100% zoom). */
  paper?: number;
  /** Row heights a person set, as [row, px-at-100%] pairs in row order. */
  rowHeights?: Array<[number, number]>;
  /** The block File > Print… prints for "Print area". */
  printArea?: PrintArea;
  /** Blocks of cells shown as one, top to bottom and left to right; none overlaps another. */
  mergedCells?: readonly MergedRange[];
  /** Links of cells, top to bottom and left to right; none overlaps another (`links.ts`). */
  links?: SheetLinks;
  /** Tables, top to bottom and left to right; none overlaps another (`tables.ts`). */
  tables?: SheetTables;
  /** The rows and columns a person hid, as spans in order; never all of them. */
  hiddenRows?: HiddenSpans;
  hiddenColumns?: HiddenSpans;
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
  const out: { [key: string]: Json } = { ...placementToJson(sheet) };
  if (sheet.validations && sheet.validations.length > 0) {
    out.validations = sheet.validations.map(validationToJson);
  }
  if (sheet.conditionalFormats && sheet.conditionalFormats.length > 0) {
    out.conditionalFormats = conditionalFormatsToJson(sheet.conditionalFormats);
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
  if (sheet.mergedCells && sheet.mergedCells.length > 0) {
    out.mergedCells = sheet.mergedCells.map(printAreaToText);
  }
  if (sheet.links && sheet.links.length > 0) {
    out.links = linksToJson(sheet.links);
  }
  if (sheet.tables && sheet.tables.length > 0) {
    out.tables = tablesToJson(sheet.tables);
  }
  if (sheet.hiddenRows && sheet.hiddenRows.length > 0) {
    out.hiddenRows = sheet.hiddenRows.map((span) => spanToText(span, 'row'));
  }
  if (sheet.hiddenColumns && sheet.hiddenColumns.length > 0) {
    out.hiddenColumns = sheet.hiddenColumns.map((span) => spanToText(span, 'col'));
  }
  if (sheet.hidden) {
    out.hidden = true;
  }
  if (sheet.pivot) {
    out.pivotTable = pivotToJson(sheet.pivot);
  }
  return out;
}

/**
 * Reads a worksheet's extra keys. `sheet` is the worksheet as read so far;
 * its kind and size bound the validation ranges.
 */
export function sheetExtrasFromJson(
  value: { [key: string]: unknown },
  sheet: { kind?: string; rowCount: number; columnCount: number },
  fail: Fail,
): RsfSheetExtras {
  const out: RsfSheetExtras = placementFromJson(value, fail);
  if (value.validations !== undefined) {
    if (!Array.isArray(value.validations) || (sheet.kind ?? 'grid') !== 'grid') {
      return fail();
    }
    if (value.validations.length > MAX_VALIDATION_RULES) {
      return fail('too-large');
    }
    const rules = value.validations.map((raw: unknown) =>
      validationFromJson(raw, sheet.rowCount, sheet.columnCount, fail),
    );
    if (rules.length > 0) {
      out.validations = rules;
    }
  }
  const formats = gridList(value.conditionalFormats, sheet, fail, conditionalFormatsFromJson);
  if (formats) {
    out.conditionalFormats = formats;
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
  Object.assign(out, blocksFromJson(value, sheet, fail));
  Object.assign(out, hiddenFromJson(value, sheet, fail, out.paper !== undefined));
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

/** The worksheet's lists of blocks of cells: `mergedCells`, `links` and `tables`. */
function blocksFromJson(
  value: { [key: string]: unknown },
  sheet: { kind?: string; rowCount: number; columnCount: number },
  fail: Fail,
): Pick<RsfSheetExtras, 'mergedCells' | 'links' | 'tables'> {
  const mergedCells = gridList(value.mergedCells, sheet, fail, mergedCellsFromJson);
  const links = gridList(value.links, sheet, fail, linksFromJson);
  const tables = gridList(value.tables, sheet, fail, tablesFromJson);
  return {
    ...(mergedCells ? { mergedCells } : {}),
    ...(links ? { links } : {}),
    ...(tables ? { tables } : {}),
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
  const line = (name: string): number => (axis === 'row' ? Number(name) - 1 : columnIndex(name));
  const spans = value.map((text: unknown): HiddenSpan => {
    const ends = typeof text === 'string' ? text.split(':') : [];
    const span = { from: line(ends[0] ?? ''), to: line(ends[1] ?? '') };
    const inOrder = span.from >= 0 && span.from <= span.to && span.to < Number.MAX_SAFE_INTEGER;
    return inOrder && spanToText(span, axis) === text ? span : fail();
  });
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

/**
 * `{ "range": "B2:C10", "list": [...] }`, `{ "range": ..., "min"?, "max"?,
 * "integer"? }` (a number), or `{ "range": ..., "type": "textLength" |
 * "date", "min"?, "max"? }`; `required` and `toEnd` when set.
 */
function validationToJson(v: CellValidation): { [key: string]: Json } {
  const out: { [key: string]: Json } = {
    range: `${cellLabel(v.top, v.left)}:${cellLabel(v.bottom, v.right)}`,
  };
  const { rule } = v;
  if (rule.kind === 'list') {
    out.list = rule.values.slice();
  } else {
    if (rule.kind !== 'number') out.type = rule.kind;
    if (rule.min !== null) out.min = rule.min;
    if (rule.max !== null) out.max = rule.max;
    if (rule.kind === 'number' && rule.integer === true) out.integer = true;
  }
  if (v.required === true) out.required = true;
  if (v.toEnd === true) out.toEnd = true;
  return out;
}

function validationFromJson(raw: unknown, rows: number, cols: number, fail: Fail): CellValidation {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return fail();
  }
  const entry = raw as { [key: string]: unknown };
  const range = typeof entry.range === 'string' ? entry.range.split(':') : [];
  const from = range.length === 2 ? canonicalRef(range[0]) : null;
  const to = range.length === 2 ? canonicalRef(range[1]) : null;
  if (!from || !to) {
    return fail();
  }
  const flag = (key: string): true | undefined =>
    entry[key] === undefined ? undefined : entry[key] === true ? true : fail();
  let rule: ValidationRule;
  if (entry.list !== undefined) {
    const extra = ['type', 'min', 'max', 'integer'].some((key) => entry[key] !== undefined);
    if (extra || !Array.isArray(entry.list)) {
      return fail();
    }
    if (entry.list.length > MAX_VALIDATION_LIST_VALUES) {
      return fail('too-large');
    }
    const values = entry.list.map((item: unknown) =>
      typeof item === 'string' && item.length <= MAX_VALIDATION_VALUE_LENGTH ? item : fail(),
    );
    rule = { kind: 'list', values };
  } else if (entry.type === 'date') {
    const day = (key: 'min' | 'max'): string | null =>
      entry[key] === undefined ? null : typeof entry[key] === 'string' ? entry[key] : fail();
    rule = { kind: 'date', min: day('min'), max: day('max') };
  } else if (entry.type === undefined || entry.type === 'textLength') {
    const bound = (key: 'min' | 'max'): number | null => {
      const n = entry[key];
      return n === undefined ? null : typeof n === 'number' && Number.isFinite(n) ? n : fail();
    };
    rule =
      entry.type === 'textLength'
        ? { kind: 'textLength', min: bound('min'), max: bound('max') }
        : {
            kind: 'number',
            min: bound('min'),
            max: bound('max'),
            ...(flag('integer') ? { integer: true } : {}),
          };
  } else {
    return fail();
  }
  if (rule.kind !== 'number' && entry.integer !== undefined) {
    return fail();
  }
  const required = flag('required');
  const toEnd = flag('toEnd');
  const validation = validateValidation(
    {
      top: from.row,
      left: from.col,
      bottom: to.row,
      right: to.col,
      rule,
      ...(required ? { required } : {}),
      ...(toEnd ? { toEnd } : {}),
    },
    rows,
    cols,
  );
  return validation ?? fail();
}

/** A1 reference exactly as the writer spells it (upper case, no `$`). */
function canonicalRef(text: string): { row: number; col: number } | null {
  const ref = parseRef(text);
  return ref && cellLabel(ref.row, ref.col) === text ? ref : null;
}
