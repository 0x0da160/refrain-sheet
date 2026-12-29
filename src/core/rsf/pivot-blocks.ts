// SPDX-License-Identifier: MIT
/**
 * What a worksheet knows of the pivot tables in its cells
 * (`src/core/pivot/block.ts`) in the `.rsf` file: the optional key
 * `pivotBlocks`, a list of
 * `{ "range": "A3:C6", "values": [["Sum of Sales", "Sales"]], "rowFields": [["Region"]], "columnFields": [], "rows": […], "columns": […] }`.
 * A line of `rows` and `columns` is null, the list of its items, or
 * `{ "items": […], "value": 1 }` where the values stand side by side.
 */
import {
  MAX_PIVOT_BLOCKS,
  type PivotBlock,
  type PivotBlocks,
  type PivotItem,
  type PivotLine,
  type PivotNames,
  tidyPivotBlocks,
} from '../pivot/block';
import { parsePrintArea, printAreaToText } from '../workbook/print-area';

type Fail = (reason?: 'too-large') => never;
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** Most fields on one side, and most values: an `.xlsx` file has no more columns to make them of. */
const MAX_FIELDS = 16_384;
/** Most characters of a name or an item: the longest text a cell holds. */
const MAX_TEXT = 32_767;

const lineToJson = (line: PivotLine | null): Json => {
  const items = line?.items.map((item): Json => (typeof item === 'object' ? [...item] : item)) ?? null;
  return line?.value === undefined ? items : { items, value: line.value };
};

export const pivotBlocksToJson = (blocks: PivotBlocks): Array<{ [key: string]: Json }> =>
  blocks.map((block) => ({
    range: printAreaToText(block),
    values: block.values.map((names) => [...names]),
    rowFields: block.rowFields.map((names) => [...names]),
    columnFields: block.columnFields.map((names) => [...names]),
    rows: block.rows.map(lineToJson),
    columns: block.columns.map(lineToJson),
  }));

const isObject = (value: unknown): value is { [key: string]: unknown } =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function textFromJson(value: unknown, fail: Fail): string {
  return typeof value !== 'string' ? fail() : value.length > MAX_TEXT ? fail('too-large') : value;
}

function listFromJson<T>(value: unknown, most: number, read: (entry: unknown) => T, fail: Fail): T[] {
  return !Array.isArray(value) ? fail() : value.length > most ? fail('too-large') : value.map(read);
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function itemFromJson(value: unknown, fail: Fail): PivotItem {
  if (!Array.isArray(value)) {
    return isNumber(value) ? value : textFromJson(value, fail);
  }
  const [text, number] = value as unknown[];
  return value.length === 2 && isNumber(number) ? [textFromJson(text, fail), number] : fail();
}

/**
 * Reads the list. Each range is spelled as the writer does, with a line for
 * each of its rows and columns; one reaching past the worksheet is cut to it,
 * and one over an earlier block is dropped.
 */
export function pivotBlocksFromJson(value: unknown, rows: number, cols: number, fail: Fail): PivotBlock[] {
  const fieldsFromJson = (list: unknown): PivotNames[] =>
    listFromJson(
      list,
      MAX_FIELDS,
      (names) => listFromJson(names, 2, (name) => textFromJson(name, fail), fail),
      fail,
    );
  const blocks = listFromJson(
    value,
    MAX_PIVOT_BLOCKS,
    (entry): PivotBlock => {
      if (!isObject(entry) || typeof entry.range !== 'string') {
        return fail();
      }
      const area = parsePrintArea(entry.range);
      if (!area || printAreaToText(area) !== entry.range) {
        return fail();
      }
      const values = fieldsFromJson(entry.values);
      const lines = (list: unknown, count: number, fields: number): Array<PivotLine | null> => {
        const read = listFromJson(
          list,
          count,
          (line) => lineFromJson(line, fields, values.length, fail),
          fail,
        );
        return read.length === count ? read : fail();
      };
      const [rowFields, columnFields] = [fieldsFromJson(entry.rowFields), fieldsFromJson(entry.columnFields)];
      return {
        ...{ ...area, values, rowFields, columnFields },
        rows: lines(entry.rows, area.bottom - area.top + 1, rowFields.length),
        columns: lines(entry.columns, area.right - area.left + 1, columnFields.length),
      };
    },
    fail,
  );
  return tidyPivotBlocks(blocks, rows, cols);
}

function lineFromJson(line: unknown, fields: number, values: number, fail: Fail): PivotLine | null {
  if (line === null) {
    return null;
  }
  const itemsFrom = (list: unknown): PivotItem[] =>
    listFromJson(list, fields, (item) => itemFromJson(item, fail), fail);
  if (!isObject(line)) {
    return { items: itemsFrom(line) };
  }
  const { items, value } = line;
  return isNumber(value) && Number.isInteger(value) && value >= 0 && value < values
    ? { items: itemsFrom(items), value }
    : fail();
}
