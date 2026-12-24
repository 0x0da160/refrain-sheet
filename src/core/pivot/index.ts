// SPDX-License-Identifier: MIT
/**
 * Pivot table: a cross-tabulation of one table. Its data rows are grouped by
 * up to three row fields (each level nested in the one before it, with a
 * subtotal per group) and, optionally, a column field, and up to five value
 * fields are summarized in each group. This module is pure and read-only: the
 * command layer (`src/app/commands/pivot.ts`) reads the source and writes the
 * result into a sheet, so nothing here touches a document.
 *
 * Rules (documented and tested in `tests/core/pivot/pivot.test.ts`):
 * - A group is the text of a field's cell. Blank cells (empty or spaces only)
 *   form one group, labelled `null` and listed last. A row shorter than the
 *   header reads as blank in its missing fields.
 * - A row or column field can group dates (`date-text.ts`) by year
 *   (`2026`), quarter (`2026-Q1`), month (`2026-03`) or day (`2026-03-09`).
 *   Text that is not a date stays a group of its own.
 * - The same field may be used twice only with different date groupings
 *   (year, then month); a row field and the column field are otherwise
 *   different fields.
 * - A filter leaves out the rows whose label (with its own date grouping) is
 *   in its `exclude` list. Every total covers only the rows the filters keep.
 * - Labels sort numbers first, in numeric order, then text in natural order,
 *   so "item 2" comes before "item 10". Row groups follow `sort`: by label
 *   either way (the blank group stays last), or by their total of the first
 *   value, largest or smallest first (ties by label; a group with nothing to
 *   show goes last). Column groups always follow label order.
 * - `limit` keeps only the first groups of the first row field, in that
 *   order, and leaves the other groups' rows out of every total, as a filter.
 * - Values follow the status bar's numeric rule (`numericCellValue` in
 *   `stats.ts`). A non-blank value that is not a number is left out of sum,
 *   average, minimum, maximum and median, and counted in `ignoredValues`.
 * - `count` counts the rows whose value is not blank; `countDistinct` counts
 *   the different non-blank texts among them.
 * - Sums, averages and medians keep 15 significant digits, which removes
 *   binary floating-point noise (0.1 + 0.2 is 0.3) and changes no value typed
 *   by hand.
 * - `showAs` turns a value into a fraction (0.25 for 25 %) of the grand total,
 *   of its row's total, or of its column's total. A share of nothing (a total
 *   that is blank or zero) is blank.
 * - A cell with no rows, or with no numbers to summarize, is `null` (shown
 *   blank), not zero.
 * - Work and output are bounded: the source rows, the row groups, the column
 *   groups and the summary's cells each have a cap, checked as the table is
 *   read, so a large or hostile sheet is refused rather than summarized
 *   without bound.
 */
import { parseDateText } from '../date-text';
import { shareOf, summarize, type Layout, type RowTree } from './values';
import { numericCellValue } from '../stats';

/** Most source data rows a pivot table summarizes: the largest worksheet. The command layer reads one more row to detect an excess. */
export const PIVOT_MAX_SOURCE_ROWS = 2_000_000;
/** Most row groups, over every level: the most rows of the summary's body, before subtotals. */
export const PIVOT_MAX_ROW_GROUPS = 10_000;
/** Most distinct column-field values, which is also the most column groups. */
export const PIVOT_MAX_COLUMN_GROUPS = 256;
/** Most summarized cells: every row group (and the totals) by every column group by every value. */
export const PIVOT_MAX_CELLS = 1_000_000;
/** Most row fields, each a level nested in the one before it. */
export const PIVOT_MAX_ROW_FIELDS = 3;
/** Most value fields summarized side by side. */
export const PIVOT_MAX_VALUES = 5;
/** Most filters. */
export const PIVOT_MAX_FILTERS = 5;
/** Most labels one filter leaves out. */
export const PIVOT_MAX_FILTER_EXCLUDES = 10_000;

/** How each group's value field is summarized. The first five are the ones the first release had. */
export const PIVOT_AGGREGATIONS = [
  'count',
  'sum',
  'average',
  'min',
  'max',
  'countDistinct',
  'median',
] as const;
export type PivotAggregation = (typeof PIVOT_AGGREGATIONS)[number];

/** How a field of dates is grouped. */
export const PIVOT_DATE_GROUPS = ['year', 'quarter', 'month', 'day'] as const;
export type PivotDateGroup = (typeof PIVOT_DATE_GROUPS)[number];

/** How a summarized value is shown: as it is, or as a share of a total. */
export const PIVOT_SHOW_AS = ['value', 'percentOfTotal', 'percentOfRow', 'percentOfColumn'] as const;
export type PivotShowAs = (typeof PIVOT_SHOW_AS)[number];

/** The order of the row groups. */
export const PIVOT_SORTS = ['labelAsc', 'labelDesc', 'valueDesc', 'valueAsc'] as const;
type PivotSort = (typeof PIVOT_SORTS)[number];

/** A row or column field: a 0-based position in the header row, and how its dates are grouped (null: not at all). */
export interface PivotGroupField {
  field: number;
  dateGroup: PivotDateGroup | null;
}

/** A value field: what to summarize, how, and how to show it. */
export interface PivotValueField {
  field: number;
  aggregation: PivotAggregation;
  showAs: PivotShowAs;
}

/** A filter: the labels of a field (with its own date grouping) whose rows are left out. `null` is the blank group. */
export interface PivotFilter {
  field: number;
  dateGroup: PivotDateGroup | null;
  exclude: (string | null)[];
}

/** The settings of a pivot table. */
export interface PivotRequest {
  /** 0 to {@link PIVOT_MAX_ROW_FIELDS} fields, outermost first. None leaves a single row of totals. */
  rows: PivotGroupField[];
  /** Null for no column field, which leaves one column per value. */
  column: PivotGroupField | null;
  /** 1 to {@link PIVOT_MAX_VALUES} values. */
  values: PivotValueField[];
  filters: PivotFilter[];
  sort: PivotSort;
  /** Keep only this many groups of the first row field (1 or more), or null for all. */
  limit: number | null;
  /** Show a subtotal row after each group that has groups inside it. */
  subtotals: boolean;
  /** Show the total row, and the total columns when there is a column field. */
  totals: boolean;
}

/** One row group of the summary, or the root that holds the totals. */
export interface PivotNode {
  /** The group's label; `null` is the blank group (and the root's label). */
  label: string | null;
  /** 0 for a group of the first row field, 1 for the second, and so on; the root is -1. */
  depth: number;
  /** The groups inside this one, in display order. */
  children: PivotNode[];
  /**
   * `values[v][c]`: value field `v` in column group `c`; the last entry
   * (`c = columnLabels.length`) is the group's total across every column, and
   * the only one when there is no column field.
   */
  values: (number | null)[][];
}

/** The summary as numbers. `null` marks a cell with nothing to show. */
export interface PivotTable {
  /** Every row group, nested, with the grand totals on the root. */
  root: PivotNode;
  /** The column groups in display order; empty when there is no column field. */
  columnLabels: (string | null)[];
  /** Non-blank values left out of the numeric summaries (summed over the value fields). */
  ignoredValues: number;
  /** Source rows that were summarized: the ones the filters and the limit kept. */
  summarizedRows: number;
  /** Source data rows read. */
  sourceRows: number;
  /** Per value field: the most decimal places its numbers were written with (at most 6), for display. */
  decimals: number[];
}

/** Why a request is refused. The command layer finds `sourceMissing` (it knows what is open) and `summaryChanged` (it reads the sheet). */
type PivotErrorCode =
  | 'noColumns'
  | 'noRows'
  | 'noValues'
  | 'fieldOutOfRange'
  | 'sameField'
  | 'invalidSettings'
  | 'tooManyRows'
  | 'tooManyRowGroups'
  | 'tooManyColumnGroups'
  | 'tooManyCells'
  | 'sourceMissing'
  | 'summaryChanged';

/** A rejected request. `params` carries the limit a message quotes, if any. */
export interface PivotError {
  code: PivotErrorCode;
  params: Record<string, number>;
}

export type PivotBuildOutcome = { ok: true; table: PivotTable } | { ok: false; error: PivotError };

/**
 * The table a pivot table reads: its header row, how many data rows follow it,
 * and the texts of one field, one per data row. `plain` asks for a value
 * field's plain values (a formatted amount as its number); a group field reads
 * the text as shown. Each field is asked for at most once per `plain`.
 */
export interface PivotData {
  headers: readonly string[];
  rowCount: number;
  column(field: number, plain: boolean): readonly string[];
}

/** A request with one row field, an optional column field and one value: the shape of the first release. */
export function simplePivotRequest(
  rowField: number,
  columnField: number | null,
  valueField: number,
  aggregation: PivotAggregation,
): PivotRequest {
  return {
    rows: [{ field: rowField, dateGroup: null }],
    column: columnField === null ? null : { field: columnField, dateGroup: null },
    values: [{ field: valueField, aggregation, showAs: 'value' }],
    filters: [],
    sort: 'labelAsc',
    limit: null,
    subtotals: true,
    totals: true,
  };
}

/** A deep copy of a request, so a link never shares arrays with the panel that made it. */
export function copyPivotRequest(request: PivotRequest): PivotRequest {
  return {
    rows: request.rows.map((group) => ({ ...group })),
    column: request.column ? { ...request.column } : null,
    values: request.values.map((value) => ({ ...value })),
    filters: request.filters.map((filter) => ({ ...filter, exclude: [...filter.exclude] })),
    sort: request.sort,
    limit: request.limit,
    subtotals: request.subtotals,
    totals: request.totals,
  };
}

function groupFieldsEqual(a: PivotGroupField | null, b: PivotGroupField | null): boolean {
  if (a === null || b === null) return a === b;
  return a.field === b.field && a.dateGroup === b.dateGroup;
}

/** Whether two requests ask for the same summary. */
function pivotRequestsEqual(a: PivotRequest, b: PivotRequest): boolean {
  return (
    a.rows.length === b.rows.length &&
    a.rows.every((group, i) => groupFieldsEqual(group, b.rows[i])) &&
    groupFieldsEqual(a.column, b.column) &&
    a.values.length === b.values.length &&
    a.values.every(
      (value, i) =>
        value.field === b.values[i].field &&
        value.aggregation === b.values[i].aggregation &&
        value.showAs === b.values[i].showAs,
    ) &&
    a.filters.length === b.filters.length &&
    a.filters.every(
      (filter, i) =>
        groupFieldsEqual(filter, b.filters[i]) &&
        filter.exclude.length === b.filters[i].exclude.length &&
        filter.exclude.every((label, j) => label === b.filters[i].exclude[j]),
    ) &&
    a.sort === b.sort &&
    a.limit === b.limit &&
    a.subtotals === b.subtotals &&
    a.totals === b.totals
  );
}

/**
 * What a pivot table sheet was made with, so Data > Pivot Table… can reopen it
 * and rebuild it. `sourceTabId` names the open tab the summary reads, and
 * `sourceId` its worksheet (`'csv'` for a CSV tab). `rows` and `cols` are the
 * size of the summary as last written, so an update clears exactly its cells,
 * and `digest` fingerprints its cells, so an update refuses a summary that was
 * moved or edited. A link to a worksheet of the file is saved with that
 * worksheet (see {@link PivotRecord}); a CSV link is kept for the open session.
 */
export interface PivotLink {
  sourceTabId: string;
  sourceId: string;
  request: PivotRequest;
  rows: number;
  cols: number;
  digest: string;
}

/** A link as a file keeps it: the same fields, without the open tab it reads. */
export type PivotRecord = Omit<PivotLink, 'sourceTabId'>;

/** Whether two records name the same source, the same settings, the same size, and the same cells. */
export function pivotRecordsEqual(
  a: PivotRecord | null | undefined,
  b: PivotRecord | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return !a && !b;
  return (
    a.sourceId === b.sourceId &&
    a.rows === b.rows &&
    a.cols === b.cols &&
    a.digest === b.digest &&
    pivotRequestsEqual(a.request, b.request)
  );
}

/** Whether two links name the same open tab and the same record. */
export function pivotLinksEqual(a: PivotLink | null, b: PivotLink | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.sourceTabId === b.sourceTabId && pivotRecordsEqual(a, b);
}

/**
 * A fingerprint of a summary's cells, read row by row through `cell(row, col)`:
 * two 32-bit hashes of each cell's text, with separators, so the same text in a
 * different cell gives a different digest. It is 16 lowercase hex digits.
 */
export function summaryDigest(
  rows: number,
  cols: number,
  cell: (row: number, col: number) => string,
): string {
  let a = 0x811c9dc5;
  let b = 0x2545f491;
  const mix = (unit: number): void => {
    a = Math.imul(a ^ unit, 0x01000193);
    b = Math.imul(b ^ unit, 0x5bd1e995);
    b ^= b >>> 15;
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const text = cell(r, c);
      for (let i = 0; i < text.length; i++) {
        mix(text.charCodeAt(i));
      }
      mix(0x1f); // unit separator: ends this cell
    }
    mix(0x1e); // record separator: ends this row
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/** Blank text (empty or only spaces) is the `null` group; any other text is a group of its own. */
function groupKey(text: string): string | null {
  return text.trim() === '' ? null : text;
}

/**
 * The label of `text` in a field grouped by `dateGroup`: the blank group
 * (`null`) for blank text, the year, quarter, month or day of a date, and the
 * text itself otherwise.
 */
export function pivotGroupLabel(text: string, dateGroup: PivotDateGroup | null): string | null {
  const key = groupKey(text);
  if (key === null || dateGroup === null) {
    return key;
  }
  const date = parseDateText(key);
  if (!date) {
    return key;
  }
  const year = String(date.year);
  const two = (n: number): string => String(n).padStart(2, '0');
  switch (dateGroup) {
    case 'year':
      return year;
    case 'quarter':
      return `${year}-Q${Math.ceil(date.month / 3)}`;
    case 'month':
      return `${year}-${two(date.month)}`;
    case 'day':
      return `${year}-${two(date.month)}-${two(date.day)}`;
  }
}

/** Most distinct texts whose date label is remembered while one field is read. */
const LABEL_CACHE_SIZE = 65_536;

/** The labeller of one field: {@link pivotGroupLabel}, remembering dates it has already parsed. */
function labeller(dateGroup: PivotDateGroup | null): (text: string) => string | null {
  if (dateGroup === null) {
    return groupKey;
  }
  const cache = new Map<string, string | null>();
  return (text) => {
    let label = cache.get(text);
    if (label === undefined) {
      label = pivotGroupLabel(text, dateGroup);
      if (cache.size < LABEL_CACHE_SIZE) {
        cache.set(text, label);
      }
    }
    return label;
  };
}

const collator = new Intl.Collator(undefined, { numeric: true });

/** Numbers first in numeric order, then text in natural order, then the blank group. */
export function compareLabels(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const na = numericCellValue(a);
  const nb = numericCellValue(b);
  if (na !== null && nb !== null) return na - nb;
  if (na !== null) return -1;
  if (nb !== null) return 1;
  return collator.compare(a, b);
}

/** The groups of one field over the summarized rows: each row's group id, the labels by id, and each id's place in label order. */
interface Grouping {
  codes: Int32Array;
  labels: (string | null)[];
  rank: Int32Array;
}

/** Each field read once per kind, however often the request names it. */
function memoColumns(data: PivotData): (field: number, plain: boolean) => readonly string[] {
  const read = new Map<string, readonly string[]>();
  return (field, plain) => {
    const key = `${field}:${plain ? 'p' : 'd'}`;
    let texts = read.get(key);
    if (!texts) {
      texts = data.column(field, plain);
      read.set(key, texts);
    }
    return texts;
  };
}

/** Whether `index` is a field of a table with `count` columns. */
function isField(index: number, count: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < count;
}

/** The first thing wrong with a request for a table with `fieldCount` columns, or null. */
function requestProblem(request: PivotRequest, fieldCount: number): PivotError | null {
  const fail = (code: PivotErrorCode): PivotError => ({ code, params: {} });
  const { rows, column, values, filters, limit } = request;
  if (values.length === 0) return fail('noValues');
  if (
    rows.length > PIVOT_MAX_ROW_FIELDS ||
    values.length > PIVOT_MAX_VALUES ||
    filters.length > PIVOT_MAX_FILTERS ||
    filters.some((filter) => filter.exclude.length > PIVOT_MAX_FILTER_EXCLUDES) ||
    (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > PIVOT_MAX_ROW_GROUPS))
  ) {
    return fail('invalidSettings');
  }
  const groups = column ? [...rows, column] : rows;
  const fields = [...groups, ...values, ...filters].map((part) => part.field);
  if (!fields.every((field) => isField(field, fieldCount))) return fail('fieldOutOfRange');
  const seen = new Set<string>();
  for (const group of groups) {
    const key = `${group.field}:${group.dateGroup ?? ''}`;
    if (seen.has(key)) return fail('sameField');
    seen.add(key);
  }
  return null;
}

/**
 * The groups of `group` over the rows `include` keeps, or null when there are
 * more than `max` of them (found while reading, so the work stays bounded).
 */
function groupField(
  texts: readonly string[],
  count: number,
  include: Uint8Array,
  dateGroup: PivotDateGroup | null,
  max: number,
): Grouping | null {
  const labelOf = labeller(dateGroup);
  const ids = new Map<string | null, number>();
  const labels: (string | null)[] = [];
  const codes = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    if (include[i] === 0) continue;
    const label = labelOf(texts[i] ?? '');
    let id = ids.get(label);
    if (id === undefined) {
      id = labels.length;
      if (id >= max) return null;
      ids.set(label, id);
      labels.push(label);
    }
    codes[i] = id;
  }
  const order = labels.map((_, id) => id).sort((a, b) => compareLabels(labels[a], labels[b]));
  const rank = new Int32Array(labels.length);
  order.forEach((id, place) => {
    rank[id] = place;
  });
  return { codes, labels, rank };
}

function buildRowTree(rowGroups: Grouping[], count: number, include: Uint8Array): RowTree | null {
  const parent = [-1];
  const depth = [-1];
  const code = [-1];
  const leafOf = new Int32Array(count);
  rowGroups.forEach((grouping, level) => {
    const width = grouping.labels.length;
    const nodes = new Map<number, number>();
    for (let i = 0; i < count; i++) {
      if (include[i] === 0 || parent.length > PIVOT_MAX_ROW_GROUPS + 1) continue;
      const key = leafOf[i] * width + grouping.codes[i];
      let node = nodes.get(key);
      if (node === undefined) {
        node = parent.length;
        nodes.set(key, node);
        parent.push(leafOf[i]);
        depth.push(level);
        code.push(grouping.codes[i]);
      }
      leafOf[i] = node;
    }
  });
  if (parent.length > PIVOT_MAX_ROW_GROUPS + 1) {
    return null;
  }
  return {
    parent: Int32Array.from(parent),
    depth: Int32Array.from(depth),
    code: Int32Array.from(code),
    leafOf,
    size: parent.length,
  };
}

const NUMERIC_AGGREGATIONS: ReadonlySet<PivotAggregation> = new Set([
  'sum',
  'average',
  'min',
  'max',
  'median',
]);

/** Orders the children of one node by the request's sort. */
function childOrder(
  sort: PivotSort,
  labelRank: (node: number) => number,
  isBlank: (node: number) => boolean,
  total: (node: number) => number,
): (a: number, b: number) => number {
  return (a, b) => {
    if (sort === 'labelAsc') return labelRank(a) - labelRank(b);
    if (sort === 'labelDesc') {
      if (isBlank(a) !== isBlank(b)) return isBlank(a) ? 1 : -1;
      return labelRank(b) - labelRank(a);
    }
    const ta = total(a);
    const tb = total(b);
    if (Number.isNaN(ta) !== Number.isNaN(tb)) return Number.isNaN(ta) ? 1 : -1;
    if (!Number.isNaN(ta) && ta !== tb) return sort === 'valueDesc' ? tb - ta : ta - tb;
    return labelRank(a) - labelRank(b);
  };
}

/** The rows the filters keep (1) and leave out (0), and how many are kept. */
function filterRows(
  column: (field: number, plain: boolean) => readonly string[],
  count: number,
  filters: readonly PivotFilter[],
): { include: Uint8Array; kept: number } {
  const include = new Uint8Array(count).fill(1);
  let kept = count;
  for (const filter of filters) {
    if (filter.exclude.length === 0) continue;
    const excluded = new Set(filter.exclude);
    const labelOf = labeller(filter.dateGroup);
    const texts = column(filter.field, false);
    for (let i = 0; i < count; i++) {
      if (include[i] === 1 && excluded.has(labelOf(texts[i] ?? ''))) {
        include[i] = 0;
        kept -= 1;
      }
    }
  }
  return { include, kept };
}

/**
 * The column groups in label order and each row's place among them, or null
 * when there are more than {@link PIVOT_MAX_COLUMN_GROUPS}.
 */
function columnGroups(
  texts: readonly string[],
  count: number,
  include: Uint8Array,
  dateGroup: PivotDateGroup | null,
): { labels: (string | null)[]; columnOf: Int32Array } | null {
  const grouping = groupField(texts, count, include, dateGroup, PIVOT_MAX_COLUMN_GROUPS);
  if (!grouping) return null;
  // Column ids become their place in label order, so a slot is a display column.
  const columnOf = new Int32Array(count);
  for (let i = 0; i < count; i++) columnOf[i] = grouping.rank[grouping.codes[i]];
  const labels = new Array<string | null>(grouping.labels.length);
  grouping.labels.forEach((label, id) => {
    labels[grouping.rank[id]] = label;
  });
  return { labels, columnOf };
}

/** The row tree as nodes with their labels and shown values, children in display order; the root first. */
function nodeTree(
  tree: RowTree,
  rowGroups: readonly Grouping[],
  shown: readonly Float64Array[],
  slots: number,
  order: (a: number, b: number) => number,
): PivotNode {
  const nodes: PivotNode[] = [];
  for (let node = 0; node < tree.size; node++) {
    const depth = tree.depth[node];
    nodes.push({
      label: depth < 0 ? null : rowGroups[depth].labels[tree.code[node]],
      depth,
      children: [],
      values: shown.map((results) =>
        Array.from({ length: slots }, (_, slot) => {
          const value = results[node * slots + slot];
          return Number.isNaN(value) ? null : value;
        }),
      ),
    });
  }
  const childIds: number[][] = nodes.map(() => []);
  for (let node = 1; node < tree.size; node++) childIds[tree.parent[node]].push(node);
  childIds.forEach((ids, node) => {
    ids.sort(order);
    nodes[node].children = ids.map((id) => nodes[id]);
  });
  return nodes[0];
}

/**
 * Summarize the data rows of `data` (the header row is not among them) by the
 * settings `request` names. Pure: the same input always gives the same table.
 */
export function buildPivotTable(data: PivotData, request: PivotRequest): PivotBuildOutcome {
  const fail = (code: PivotErrorCode, params: Record<string, number> = {}): PivotBuildOutcome => ({
    ok: false,
    error: { code, params },
  });
  if (data.headers.length === 0) return fail('noColumns');
  if (data.rowCount === 0) return fail('noRows');
  if (data.rowCount > PIVOT_MAX_SOURCE_ROWS) return fail('tooManyRows', { max: PIVOT_MAX_SOURCE_ROWS });
  const problem = requestProblem(request, data.headers.length);
  if (problem) return { ok: false, error: problem };
  return summarizeRequest(memoColumns(data), data.rowCount, request);
}

function summarizeRequest(
  column: (field: number, plain: boolean) => readonly string[],
  count: number,
  request: PivotRequest,
): PivotBuildOutcome {
  const fail = (code: PivotErrorCode, params: Record<string, number> = {}): PivotBuildOutcome => ({
    ok: false,
    error: { code, params },
  });

  const { include, kept: summarizedRows } = filterRows(column, count, request.filters);

  // The groups of each row field and of the column field, each bounded as it is read.
  const rowGroups: Grouping[] = [];
  for (const group of request.rows) {
    const grouping = groupField(
      column(group.field, false),
      count,
      include,
      group.dateGroup,
      PIVOT_MAX_ROW_GROUPS,
    );
    if (!grouping) return fail('tooManyRowGroups', { max: PIVOT_MAX_ROW_GROUPS });
    rowGroups.push(grouping);
  }
  const columns = request.column
    ? columnGroups(column(request.column.field, false), count, include, request.column.dateGroup)
    : { labels: [], columnOf: null };
  if (!columns) return fail('tooManyColumnGroups', { max: PIVOT_MAX_COLUMN_GROUPS });
  const { labels: columnLabels, columnOf } = columns;

  const tree = buildRowTree(rowGroups, count, include);
  if (!tree) return fail('tooManyRowGroups', { max: PIVOT_MAX_ROW_GROUPS });
  const slots = columnLabels.length + 1;
  if (tree.size * slots * request.values.length > PIVOT_MAX_CELLS) {
    return fail('tooManyCells', { max: PIVOT_MAX_CELLS });
  }
  const layout: Layout = { tree, columnOf, slots, include, count };
  const size = tree.size * slots;
  const totalSlot = slots - 1;

  const first = summarize(column(request.values[0].field, true), request.values[0], layout);
  const labelRank = (node: number): number => rowGroups[tree.depth[node]].rank[tree.code[node]];
  const isBlank = (node: number): boolean => rowGroups[tree.depth[node]].labels[tree.code[node]] === null;
  const order = childOrder(
    request.sort,
    labelRank,
    isBlank,
    (node) => first.results[node * slots + totalSlot],
  );

  // The limit: keep the first groups of the first row field, and summarize again without the others' rows.
  if (request.limit !== null && rowGroups.length > 0) {
    const outer: number[] = [];
    for (let node = 1; node < tree.size; node++) {
      if (tree.depth[node] === 0) outer.push(node);
    }
    if (outer.length > request.limit) {
      outer.sort(order);
      const cut = outer.slice(request.limit).map((node) => rowGroups[0].labels[tree.code[node]]);
      return summarizeRequest(column, count, {
        ...request,
        filters: [...request.filters, { ...request.rows[0], exclude: cut }],
        limit: null,
      });
    }
  }

  const summaries = [first];
  for (let v = 1; v < request.values.length; v++) {
    summaries.push(summarize(column(request.values[v].field, true), request.values[v], layout));
  }
  const shown = summaries.map((summary, v) =>
    shareOf(summary.results, request.values[v].showAs, size, slots),
  );

  return {
    ok: true,
    table: {
      root: nodeTree(tree, rowGroups, shown, slots, order),
      columnLabels,
      ignoredValues: summaries.reduce(
        (sum, summary, v) =>
          sum + (NUMERIC_AGGREGATIONS.has(request.values[v].aggregation) ? summary.ignored : 0),
        0,
      ),
      summarizedRows,
      sourceRows: count,
      decimals: summaries.map((summary) => summary.decimals),
    },
  };
}

/** A table given as rows (the header row apart), for tests and small callers: each field reads the same either way. */
export function pivotDataFromRows(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): PivotData {
  return {
    headers,
    rowCount: rows.length,
    column: (field) => rows.map((row) => row[field] ?? ''),
  };
}
