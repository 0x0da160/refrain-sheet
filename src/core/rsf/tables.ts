// SPDX-License-Identifier: MIT
/**
 * A worksheet's tables (`src/core/workbook/sheet/tables.ts`) in the `.rsf` file: the
 * worksheet's optional key `tables`, a list of
 * `{ "range": "A3:E20", "name": "Sales", "rowBands": true, "look": { "header": { … } } }`.
 * What a reader does not know, a part of a look included, is ignored.
 */
import { BORDER_SIDES, BORDER_STYLE_KEY, BORDER_WIDTH_KEY, type CellStyle } from '../workbook/cell/style';
import { parsePrintArea, printAreaToText } from '../workbook/print-area';
import { styleFromJson, styleToJson } from './cell-style';
import {
  MAX_SHEET_TABLES,
  MAX_TABLE_NAME,
  type SheetTable,
  type SheetTables,
  tidyTables,
} from '../workbook/sheet/tables';
import {
  BAND_PARTS,
  MAX_BAND_SIZE,
  type PartStyle,
  TABLE_PARTS,
  type TableLook,
  type TablePart,
  type TablePartName,
  type TableParts,
} from '../workbook/table/look';

type Fail = (reason?: 'too-large') => never;
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

/** The parts a table shows or not, with what a table is that does not say. */
const FLAGS = {
  header: true,
  totals: false,
  rowBands: false,
  columnBands: false,
  firstColumn: false,
  lastColumn: false,
} as const satisfies TableParts;

const flags = Object.entries(FLAGS) as Array<[keyof TableParts, boolean]>;

/** One table as it is written: what is as in {@link FLAGS} is left out. */
export const tablesToJson = (tables: SheetTables): JsonObject[] =>
  tables.map((table) => ({
    range: printAreaToText(table),
    ...(table.name ? { name: table.name } : {}),
    ...Object.fromEntries(
      flags.filter(([flag, usual]) => table[flag] !== usual).map(([flag]) => [flag, table[flag]]),
    ),
    ...(table.look ? { look: lookToJson(table.look) } : {}),
  }));

const lookToJson = (look: TableLook): JsonObject =>
  Object.fromEntries(
    TABLE_PARTS.flatMap((name) => {
      const part = look[name];
      return part ? [[name, partToJson(part)]] : [];
    }),
  );

function partToJson({ style, inside, size = 1 }: TablePart): JsonObject {
  const between = inside ? styleToJson(inside, '') : {};
  return {
    ...styleToJson(style, ''),
    ...(Object.keys(between).length > 0 ? { inside: between } : {}),
    ...(size > 1 ? { size } : {}),
  };
}

const isObject = (value: unknown): value is { [key: string]: unknown } =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Reads the list. Each range is spelled as the writer does; one reaching past
 * the worksheet is cut to it, and one over an earlier table is dropped.
 */
export function tablesFromJson(value: unknown, rows: number, cols: number, fail: Fail): SheetTable[] {
  if (!Array.isArray(value)) {
    return fail();
  }
  if (value.length > MAX_SHEET_TABLES) {
    return fail('too-large');
  }
  const tables = value.map((entry: unknown): SheetTable => {
    if (!isObject(entry)) {
      return fail();
    }
    const { range, name, look } = entry;
    const cells = typeof range === 'string' ? parsePrintArea(range) : null;
    if (!cells || printAreaToText(cells) !== range || (name !== undefined && typeof name !== 'string')) {
      return fail();
    }
    if ((name ?? '').length > MAX_TABLE_NAME) {
      return fail('too-large');
    }
    const parts: { -readonly [flag in keyof TableParts]: boolean } = { ...FLAGS };
    for (const [flag] of flags) {
      const own = entry[flag];
      if (own !== undefined) {
        parts[flag] = typeof own === 'boolean' ? own : fail();
      }
    }
    return {
      ...cells,
      ...(name ? { name } : {}),
      ...parts,
      look: look === undefined ? null : lookFromJson(look, fail),
    };
  });
  return tidyTables(tables, rows, cols);
}

function lookFromJson(value: unknown, fail: Fail): TableLook {
  if (!isObject(value)) {
    return fail();
  }
  const look: Partial<Record<TablePartName, TablePart>> = {};
  for (const name of TABLE_PARTS) {
    const part = value[name];
    if (part !== undefined) {
      look[name] = isObject(part) ? partFromJson(part, BAND_PARTS.includes(name), fail) : fail();
    }
  }
  return look;
}

function partFromJson(
  { inside, size, ...own }: { [key: string]: unknown },
  isBand: boolean,
  fail: Fail,
): TablePart {
  const between = inside === undefined ? {} : onlyBorders(styleFromJson(inside, 0, fail));
  if (size !== undefined && !(Number.isInteger(size) && Number(size) >= 1 && Number(size) <= MAX_BAND_SIZE)) {
    return fail();
  }
  return {
    style: partStyle(styleFromJson(own, 0, fail)),
    ...(Object.keys(between).length > 0 ? { inside: between } : {}),
    ...(isBand && Number(size ?? 1) > 1 ? { size: Number(size) } : {}),
  };
}

/** What of `style` a part of a table can have. */
export function partStyle(style: CellStyle): PartStyle {
  const { bold, italic, underline, textColor, backgroundColor } = style;
  return {
    ...(bold ? { bold } : {}),
    ...(italic ? { italic } : {}),
    ...(underline ? { underline } : {}),
    ...(textColor !== undefined ? { textColor } : {}),
    ...(backgroundColor !== undefined ? { backgroundColor } : {}),
    ...borders(style, BORDER_SIDES),
  };
}

/** The lines between rows and between columns, as {@link TablePart.inside} has them. */
const onlyBorders = (style: CellStyle): PartStyle => borders(style, ['borderTop', 'borderLeft']);

function borders(style: CellStyle, sides: ReadonlyArray<(typeof BORDER_SIDES)[number]>): PartStyle {
  const keys = sides
    .filter((side) => style[side] !== undefined)
    .flatMap((side) => [side, BORDER_STYLE_KEY[side], BORDER_WIDTH_KEY[side]] as const);
  return Object.fromEntries(keys.flatMap((key) => (style[key] === undefined ? [] : [[key, style[key]]])));
}
