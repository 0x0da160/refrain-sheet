// SPDX-License-Identifier: MIT
/**
 * A pivot table sheet's link in `.rsf` (knowledge/formats/rsf/json-document.md,
 * "Pivot table"): the `pivotTable` key, which holds every setting, and the
 * `pivot` key of the first release (one row field, one value), which is read
 * and turned into the same record but no longer written. An older reader does
 * not know `pivotTable`, so it ignores it and opens the sheet as an ordinary
 * grid. Like every key in the codec, a known key with the wrong shape fails
 * the whole file.
 */
import {
  PIVOT_AGGREGATIONS,
  PIVOT_DATE_GROUPS,
  PIVOT_MAX_FILTERS,
  PIVOT_MAX_FILTER_EXCLUDES,
  PIVOT_MAX_ROW_FIELDS,
  PIVOT_MAX_ROW_GROUPS,
  PIVOT_MAX_VALUES,
  PIVOT_SHOW_AS,
  PIVOT_SORTS,
  simplePivotRequest,
  type PivotAggregation,
  type PivotFilter,
  type PivotGroupField,
  type PivotRecord,
  type PivotRequest,
  type PivotValueField,
} from '../pivot';

type Fail = (reason?: 'too-large') => never;
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** The aggregations the first release's `pivot` key could name. */
const FIRST_AGGREGATIONS: readonly PivotAggregation[] = ['count', 'sum', 'average', 'min', 'max'];

/** The most fields a pivot can name, and the most rows and columns its summary can span: the worksheet limits. */
const MAX_PIVOT_FIELD = 16_384;
const MAX_PIVOT_ROWS = 2_000_000;
const MAX_PIVOT_COLS = 16_384;
/** The longest label a filter keeps: the longest text a cell holds. */
const MAX_LABEL_LENGTH = 32_767;

function isJsonObject(value: unknown): value is { [key: string]: unknown } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An integer from 0 up to, not including, `max`: a 0-based field position. */
function isFieldPosition(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < MAX_PIVOT_FIELD;
}

/** An integer from 1 up to `max`: the size of a summary. */
function isSummarySize(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;
}

/** The value if it is one of `names`, else a failure. */
function oneOf<T extends string>(value: unknown, names: readonly T[], fail: Fail): T {
  return names.find((name) => name === value) ?? fail();
}

/** A row or column field, for JSON: `dateGroup` is left out when the field is not grouped by date. */
function groupToJson(group: PivotGroupField): { [key: string]: Json } {
  return group.dateGroup ? { field: group.field, dateGroup: group.dateGroup } : { field: group.field };
}

/** A pivot table sheet's link, for its `pivotTable` key (read back by {@link pivotFromJson}). */
export function pivotToJson(record: PivotRecord): { [key: string]: Json } {
  const { request } = record;
  return {
    source: record.sourceId,
    settings: {
      rows: request.rows.map(groupToJson),
      column: request.column ? groupToJson(request.column) : null,
      values: request.values.map((value) => ({
        field: value.field,
        aggregation: value.aggregation,
        showAs: value.showAs,
      })),
      filters: request.filters.map((filter) => ({ ...groupToJson(filter), exclude: [...filter.exclude] })),
      sort: request.sort,
      limit: request.limit,
      subtotals: request.subtotals,
      totals: request.totals,
    },
    rows: record.rows,
    cols: record.cols,
    digest: record.digest,
  };
}

function groupFromJson(value: unknown, fail: Fail): PivotGroupField {
  if (!isJsonObject(value) || !isFieldPosition(value.field)) {
    return fail();
  }
  const dateGroup = value.dateGroup === undefined ? null : oneOf(value.dateGroup, PIVOT_DATE_GROUPS, fail);
  return { field: value.field, dateGroup };
}

function valueFromJson(value: unknown, fail: Fail): PivotValueField {
  if (!isJsonObject(value) || !isFieldPosition(value.field)) {
    return fail();
  }
  return {
    field: value.field,
    aggregation: oneOf(value.aggregation, PIVOT_AGGREGATIONS, fail),
    showAs: value.showAs === undefined ? 'value' : oneOf(value.showAs, PIVOT_SHOW_AS, fail),
  };
}

function filterFromJson(value: unknown, fail: Fail): PivotFilter {
  const group = groupFromJson(value, fail);
  const exclude = isJsonObject(value) ? value.exclude : undefined;
  if (!Array.isArray(exclude) || exclude.length > PIVOT_MAX_FILTER_EXCLUDES) {
    return fail();
  }
  const labels = exclude.map((label: unknown) =>
    label === null || (typeof label === 'string' && label.length <= MAX_LABEL_LENGTH) ? label : fail(),
  );
  return { ...group, exclude: labels };
}

/** An array of at most `max` entries, each read by `read`; `min` entries at least. */
function listFromJson<T>(
  value: unknown,
  min: number,
  max: number,
  read: (entry: unknown) => T,
  fail: Fail,
): T[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    return fail();
  }
  return value.map(read);
}

/**
 * The settings of a `pivotTable` key. `rows` and `values` are required; the
 * other keys may be left out and then take their defaults (no column field,
 * no filters, label order, no limit, subtotals and totals shown). A grouping
 * used twice is `bad-shape`, as the engine would refuse it.
 */
function settingsFromJson(value: unknown, fail: Fail): PivotRequest {
  if (!isJsonObject(value)) {
    return fail();
  }
  const rows = listFromJson(value.rows, 0, PIVOT_MAX_ROW_FIELDS, (entry) => groupFromJson(entry, fail), fail);
  const column =
    value.column === undefined || value.column === null ? null : groupFromJson(value.column, fail);
  const values = listFromJson(value.values, 1, PIVOT_MAX_VALUES, (entry) => valueFromJson(entry, fail), fail);
  const filters =
    value.filters === undefined
      ? []
      : listFromJson(value.filters, 0, PIVOT_MAX_FILTERS, (entry) => filterFromJson(entry, fail), fail);
  const sort = value.sort === undefined ? 'labelAsc' : oneOf(value.sort, PIVOT_SORTS, fail);
  const limit = value.limit === undefined || value.limit === null ? null : value.limit;
  if (limit !== null && !isSummarySize(limit, PIVOT_MAX_ROW_GROUPS)) {
    return fail();
  }
  const flag = (key: 'subtotals' | 'totals'): boolean => {
    const flagValue = value[key];
    return flagValue === undefined ? true : typeof flagValue === 'boolean' ? flagValue : fail();
  };
  const groupings = (column ? [...rows, column] : rows).map((group) => `${group.field}:${group.dateGroup}`);
  if (new Set(groupings).size !== groupings.length) {
    return fail();
  }
  return { rows, column, values, filters, sort, limit, subtotals: flag('subtotals'), totals: flag('totals') };
}

/** The parts every link has: the worksheet it reads, and the size and fingerprint of its summary. */
function linkPartsFromJson(value: { [key: string]: unknown }, fail: Fail): Omit<PivotRecord, 'request'> {
  const { source, rows, cols, digest } = value;
  if (typeof source !== 'string' || source.length < 1 || source.length > 255) {
    return fail();
  }
  if (!isSummarySize(rows, MAX_PIVOT_ROWS) || !isSummarySize(cols, MAX_PIVOT_COLS)) {
    return fail();
  }
  if (typeof digest !== 'string' || !/^[0-9a-f]{16}$/.test(digest)) {
    return fail();
  }
  return { sourceId: source, rows, cols, digest };
}

/**
 * Reads a pivot table sheet's `pivotTable`: the worksheet it reads (`source`),
 * its settings, the summary's size, and the fingerprint of its cells. Any
 * other shape is `bad-shape`. A `source` that is not a worksheet of the file
 * is kept as written: the link then reads as missing and an update says so,
 * rather than the file failing to open.
 */
export function pivotFromJson(value: unknown, fail: Fail): PivotRecord {
  if (!isJsonObject(value)) {
    return fail();
  }
  return { ...linkPartsFromJson(value, fail), request: settingsFromJson(value.settings, fail) };
}

/**
 * Reads the first release's `pivot` key (one row field, an optional column
 * field, one value, one of five aggregations) as the record of the same
 * summary. Any other shape is `bad-shape`, as it always was.
 */
export function firstPivotFromJson(value: unknown, fail: Fail): PivotRecord {
  if (!isJsonObject(value) || !isJsonObject(value.request)) {
    return fail();
  }
  const parts = linkPartsFromJson(value, fail);
  const { rowField, columnField, valueField, aggregation } = value.request;
  if (!isFieldPosition(rowField) || !isFieldPosition(valueField)) {
    return fail();
  }
  const column = columnField === null ? null : isFieldPosition(columnField) ? columnField : fail();
  if (column === rowField) {
    return fail();
  }
  const name = oneOf(aggregation, FIRST_AGGREGATIONS, fail);
  return { ...parts, request: simplePivotRequest(rowField, column, valueField, name) };
}
