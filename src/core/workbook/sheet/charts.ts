// SPDX-License-Identifier: MIT
/**
 * Charts over a spreadsheet worksheet: a chart object (`SheetObject.chart`,
 * see `objects.ts`) that shows cells of spreadsheet worksheets,
 * recalculated whenever they change: one rectangular range (`source`), or
 * ranges for each series (`series`) where they are in several places.
 *
 * A chart names its ranges by worksheet id, so renaming the worksheet keeps
 * them. Inserting or deleting rows or columns in that worksheet moves and
 * grows or shrinks a range with the cells ({@link shiftChartSources}).
 * When the worksheet is deleted, the chart keeps the data it showed then
 * (`data` in place of `source`, see {@link embedChartData}); undoing the
 * deletion brings the range back.
 *
 * Which cells are names and which are values is read from the one range
 * itself (see {@link headingsOf}): the first row holds the series names when
 * any of its cells is text or a date, and the first column the category
 * names likewise. Names are written as their cells show them.
 */
import { cellLabel, parseRef, type FormulaValue } from '../../formula';
import { formatCellValue, showsDates } from '../cell/number-format';
import { normalizeHexColor, type NumberFormat } from '../cell/style';
import {
  axisValid,
  type ChartAxis,
  type ChartLabels,
  isRising,
  type LabelPart,
  labelsValid,
} from '../chart/axes';
import { type ChartLine, linesValid } from '../chart/lines';
import { type Places, placesIn, placesOf, pointRows, spread, withPlaces } from '../chart/points';
import type { DisplayLanguageId } from '../display-language';

export const CHART_TYPES = ['bar', 'horizontalBar', 'line', 'area', 'scatter', 'pie', 'doughnut'] as const;
export type ChartType = (typeof CHART_TYPES)[number];
export const CHART_LEGENDS = ['right', 'left', 'top', 'bottom', 'none'] as const;
/** `sum`: the values of a category add up. `percent`: each is its share of them all. */
export const CHART_STACKS = ['sum', 'percent'] as const;

/** Whether charts of `type` show the parts of a whole, one per category, in place of two axes. */
export const isRound = (type: ChartType): boolean => type === 'pie' || type === 'doughnut';

/** The cells a chart shows: a range of one worksheet (document rows and columns, inclusive). */
export interface ChartSource {
  sheetId: string;
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** What a chart shows: category names and, per series, a name and one value per category. */
export interface ChartData {
  categories: string[];
  /**
   * `name` null: the series has no name of its own ("Series 1"…). A value
   * null: no number there. `format`: the one of the first cell with a number.
   * `isHidden`: its cells are hidden, and the chart leaves such cells out.
   * `x`: in a scatter chart, where each value is along the lower axis (null:
   * nowhere), and `xFormat` how these numbers are written.
   */
  series: Array<{
    name: string | null;
    values: Array<number | null>;
    format?: NumberFormat;
    isHidden?: true;
    x?: Array<number | null>;
    xFormat?: NumberFormat;
  }>;
}

/** Where one series has its cells, each a part of one row or column, or what it has in their place. */
export interface ChartSeries {
  /** The texts of several cells are one name. */
  name?: ChartSource | string;
  /** In a scatter chart the numbers along the lower axis. */
  categories?: ChartSource | string[];
  values: ChartSource | Array<number | null>;
}

/** The types that one chart can have side by side. */
export const MIXED_TYPES = ['bar', 'line', 'area'] as const;
export type MixedType = (typeof MIXED_TYPES)[number];

export interface ChartSpec {
  type: ChartType;
  /** The cells shown. Without it the chart has `series`, `data` or both. */
  source?: ChartSource;
  /** The cells shown, series by series. */
  series?: ChartSeries[];
  /**
   * The data kept by the chart itself (its worksheet was deleted). Beside
   * `series` it is what those cells had when the file was saved, for the
   * releases that do not know `series`.
   */
  data?: ChartData;
  /** Each row of the range is a series (by default each column is). */
  seriesInRows?: true;
  /** Without the cells in rows and columns that are hidden, by hand or by a filter. */
  shownOnly?: true;
  title?: string;
  /** Where the legend goes; left out: at the right. Shown only for two or more series (round charts: slices). */
  legend?: Exclude<(typeof CHART_LEGENDS)[number], 'right'>;
  /** The category axis and value axis titles, and the rest about axes: not for round charts. */
  xTitle?: string;
  yTitle?: string;
  /** The series on top of each other; left out: side by side, or each from zero. */
  stacked?: (typeof CHART_STACKS)[number];
  /** The categories, or the lower axis of a scatter chart, from right to left, or from the bottom up. */
  reverse?: true;
  /**
   * The types of the series that have another one than the chart, in order,
   * for charts of one of {@link MIXED_TYPES}. Only series of the chart's
   * own type are `stacked`.
   */
  seriesTypes?: Array<MixedType | null>;
  /** The numbers of the series that go by a second value axis, at the right, in such charts and in scatter charts. */
  secondAxis?: number[];
  y2Title?: string;
  /** `#rrggbb` per series (round charts: per slice), in order; left out or short: the default colors. */
  colors?: string[];
  /** Per series, how its line looks when it is one, in order; null, left out or short: as usual. */
  lines?: Array<ChartLine | null>;
  /** Show each value next to its bar, point or slice, as `labels` says. */
  dataLabels?: true;
  labels?: ChartLabels;
  /**
   * The axis of the categories ({@link ChartNames}), or the lower one of a
   * scatter chart, that of the values, and the second one of these.
   */
  xAxis?: ChartAxis;
  yAxis?: ChartAxis;
  y2Axis?: ChartAxis;
}

export const isMixed = (type: ChartType): type is MixedType => MIXED_TYPES.includes(type as MixedType);

/** Whether some series of a chart of `type` can go by a second value axis. */
export const hasSides = (type: ChartType): boolean => isMixed(type) || type === 'scatter';

/** The type the series number `index` is drawn as. */
export const seriesType = ({ type, seriesTypes }: ChartSpec, index: number): ChartType =>
  isMixed(type) ? (seriesTypes?.[index] ?? type) : type;

/** Whether the series number `index` of a chart of `count` goes by the second value axis. One goes by the first. */
export function onSecondAxis({ type, secondAxis }: ChartSpec, count: number, index: number): boolean {
  const second = hasSides(type) ? (secondAxis ?? []).filter((i) => i < count) : [];
  return second.length < count && second.includes(index);
}

/** The numbers of the series of a chart of `count` of them that go by its first value axis, or the second one. */
export const seriesOn = (spec: ChartSpec, count: number, isSecond: boolean): number[] =>
  Array.from({ length: count }, (_, i) => i).filter((i) => onSecondAxis(spec, count, i) === isSecond);

/** How the series of `type` are stacked: those of the chart's own type only, and points never. */
export const stackOf = (spec: ChartSpec, type: ChartType): ChartSpec['stacked'] =>
  type === spec.type && type !== 'scatter' ? spec.stacked : undefined;

/** Whether the value axis that `series` go by shows shares of 0 to 1. */
export const hasShares = (spec: ChartSpec, series: readonly number[]): boolean =>
  stackOf(spec, spec.type) === 'percent' && series.some((i) => seriesType(spec, i) === spec.type);

/** What is set for the first value axis, or the second one. */
export const valueAxisOf = ({ yAxis, y2Axis }: ChartSpec, isSecond: boolean): ChartAxis =>
  (isSecond ? y2Axis : yAxis) ?? {};

/** What the labels at the values of the series number `index` say: nothing when it has none. */
export function labelPartsOf({ type, dataLabels, labels = {} }: ChartSpec, index: number): LabelPart[] {
  if (!dataLabels || labels.series?.includes(index) === false) {
    return [];
  }
  const parts = labels.parts ?? [isRound(type) ? 'percent' : 'value'];
  // Only the values of a round chart are shares of a whole.
  const own = isRound(type) ? parts : parts.filter((part) => part !== 'percent');
  return own.length > 0 ? own : ['value'];
}

/** Whether the first and the last category of a chart of `count` series are at the edges: with areas, but no bars. */
export function reachesEdges(spec: ChartSpec, count: number): boolean {
  const types = Array.from({ length: count }, (_, i) => seriesType(spec, i));
  return types.includes('area') && !types.includes('bar');
}

/** `spec` without the settings `keys`. */
export function without(
  spec: ChartSpec,
  ...keys: ReadonlyArray<Exclude<keyof ChartSpec, 'type'>>
): ChartSpec {
  const next = { ...spec };
  for (const key of keys) delete next[key];
  return next;
}

/** `spec`, a chart of `count` series, with the series number `index` drawn as `type`. */
export function withSeriesType(spec: ChartSpec, count: number, index: number, type: MixedType): ChartSpec {
  const types = Array.from({ length: count }, (_, i) => (i === index ? type : seriesType(spec, i)));
  // The chart is of the type of its first series when none is of its own any more.
  const own = types.includes(spec.type) ? spec.type : types[0];
  const others = types.map((now) => (now === own ? null : (now as MixedType)));
  while (others.length > 0 && others[others.length - 1] === null) others.pop();
  const rest = without(spec, 'seriesTypes');
  return { ...rest, type: own, ...(others.length > 0 ? { seriesTypes: others } : {}) };
}

/** `spec`, a chart of `count` series, with the series number `index` by the second axis or not. One is by the first. */
export function withSecondAxis(spec: ChartSpec, count: number, index: number, on: boolean): ChartSpec {
  const all = Array.from({ length: count }, (_, i) => i);
  const second = all.filter((i) => (i === index ? on : onSecondAxis(spec, count, i)));
  const rest = without(spec, 'secondAxis');
  return second.length === 0 || second.length === count ? rest : { ...rest, secondAxis: second };
}

/** Most series and categories a chart shows (the rest of a larger range is left out). */
export const MAX_CHART_SERIES = 50;
export const MAX_CHART_CATEGORIES = 1000;
/** Longest title, axis title, series or category name. */
export const MAX_CHART_TEXT = 255;

/**
 * The default series colors, in order: a fixed categorical order, never
 * cycled into new hues (a ninth series repeats from the first). Chosen for
 * the white chart surface: every adjacent pair stays apart for readers
 * with a color vision deficiency.
 */
const DEFAULT_CHART_COLORS = [
  '#2a78d6',
  '#eb6834',
  '#1baf7a',
  '#eda100',
  '#e87ba4',
  '#008300',
  '#4a3aa7',
  '#e34948',
] as const;

/** The color of series (round charts: slice) `index`. */
export function chartColor(spec: ChartSpec, index: number): string {
  return spec.colors?.[index] ?? DEFAULT_CHART_COLORS[index % DEFAULT_CHART_COLORS.length];
}

// ----- Validation -----

const SHEET_ID = /^.{1,255}$/s;

function text(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_CHART_TEXT;
}

function sourceValid(s: ChartSource): boolean {
  const index = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
  return (
    typeof s === 'object' &&
    s !== null &&
    typeof s.sheetId === 'string' &&
    SHEET_ID.test(s.sheetId) &&
    index(s.top) &&
    index(s.left) &&
    index(s.bottom) &&
    index(s.right) &&
    s.top <= s.bottom &&
    s.left <= s.right
  );
}

/** Whether `s` is a part of one row or one column. */
const isStrip = (s: ChartSource): boolean => sourceValid(s) && (s.top === s.bottom || s.left === s.right);

function seriesValid(all: ChartSeries[]): boolean {
  const list = (value: unknown, test: (item: unknown) => boolean): boolean =>
    Array.isArray(value)
      ? value.length <= MAX_CHART_CATEGORIES && value.every(test)
      : isStrip(value as ChartSource);
  return (
    Array.isArray(all) &&
    all.length <= MAX_CHART_SERIES &&
    all.every(
      (s) =>
        typeof s === 'object' &&
        s !== null &&
        (s.name === undefined || text(s.name) || (typeof s.name !== 'string' && isStrip(s.name))) &&
        (s.categories === undefined || list(s.categories, text)) &&
        list(s.values, isValue),
    )
  );
}

const isValue = (v: unknown): boolean => v === null || (typeof v === 'number' && Number.isFinite(v));

function dataValid(d: ChartData): boolean {
  if (typeof d !== 'object' || d === null || !Array.isArray(d.categories) || !Array.isArray(d.series)) {
    return false;
  }
  const n = d.categories.length;
  return (
    n <= MAX_CHART_CATEGORIES &&
    d.series.length <= MAX_CHART_SERIES &&
    d.categories.every(text) &&
    d.series.every(
      (s) =>
        typeof s === 'object' &&
        s !== null &&
        (s.name === null || text(s.name)) &&
        Array.isArray(s.values) &&
        s.values.length === n &&
        s.values.every(isValue) &&
        axisValid({ format: s.format }) &&
        axisValid({ format: s.xFormat }) &&
        (s.x === undefined || (Array.isArray(s.x) && s.x.length === n && s.x.every(isValue))),
    )
  );
}

function mixValid({ seriesTypes, secondAxis }: ChartSpec): boolean {
  const isType = (type: MixedType | null): boolean => type === null || MIXED_TYPES.includes(type);
  return (
    (seriesTypes === undefined ||
      (Array.isArray(seriesTypes) && seriesTypes.length <= MAX_CHART_SERIES && seriesTypes.every(isType))) &&
    (secondAxis === undefined || isRising(secondAxis, MAX_CHART_SERIES))
  );
}

/**
 * Whether a chart's settings are all in range (whether its worksheets and
 * ranges exist is checked against the workbook, {@link chartSourceFits}).
 */
export function chartSpecValid(spec: ChartSpec): boolean {
  const optional = <T>(value: T | undefined, test: (value: T) => boolean): boolean =>
    value === undefined || test(value);
  return (
    typeof spec === 'object' &&
    spec !== null &&
    (CHART_TYPES as readonly string[]).includes(spec.type) &&
    (spec.source === undefined) !== (spec.data === undefined && spec.series === undefined) &&
    optional(spec.source, sourceValid) &&
    optional(spec.series, seriesValid) &&
    optional(spec.data, dataValid) &&
    optional(spec.title, text) &&
    optional(spec.xTitle, text) &&
    optional(spec.yTitle, text) &&
    optional(spec.y2Title, text) &&
    mixValid(spec) &&
    optional(spec.labels, (labels) => labelsValid(labels, MAX_CHART_SERIES)) &&
    optional(spec.xAxis, axisValid) &&
    optional(spec.yAxis, axisValid) &&
    optional(spec.y2Axis, axisValid) &&
    optional(spec.legend, (l) => l !== ('right' as string) && CHART_LEGENDS.includes(l)) &&
    optional(spec.stacked, (s) => CHART_STACKS.includes(s)) &&
    optional(
      spec.colors,
      (colors) =>
        Array.isArray(colors) &&
        colors.length <= MAX_CHART_SERIES &&
        colors.every((c) => typeof c === 'string' && normalizeHexColor(c) === c),
    ) &&
    optional(spec.lines, (lines) => linesValid(lines, MAX_CHART_SERIES)) &&
    [spec.seriesInRows, spec.shownOnly, spec.dataLabels, spec.reverse].every(
      (flag) => flag === undefined || flag === true,
    )
  );
}

/** Whether a chart's range lies inside a worksheet of `rows` × `cols`. */
export function chartSourceFits(source: ChartSource, rows: number, cols: number): boolean {
  return source.bottom < rows && source.right < cols;
}

export const isSource = (value: unknown): value is ChartSource =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every range of cells the chart shows. */
export const sourcesOf = ({ source, series }: ChartSpec): ChartSource[] =>
  source
    ? [source]
    : (series ?? []).flatMap((s) => [s.name, s.categories, s.values].filter((own) => isSource(own)));

/** `spec` with each of its ranges as `change` gives it back; itself when that changes none. */
export function mapSources(spec: ChartSpec, change: (source: ChartSource) => ChartSource): ChartSpec {
  let isOther = false;
  const own = <T>(value: T): T | ChartSource => {
    const next = isSource(value) ? change(value) : value;
    isOther ||= next !== value;
    return next;
  };
  const next: ChartSpec = {
    ...spec,
    ...(spec.source ? { source: own(spec.source) } : {}),
    ...(spec.series
      ? {
          series: spec.series.map((s) => ({
            ...(s.name === undefined ? {} : { name: own(s.name) }),
            ...(s.categories === undefined ? {} : { categories: own(s.categories) }),
            values: own(s.values),
          })),
        }
      : {}),
  };
  return isOther ? next : spec;
}

/** `spec` with `data` in place of the cells it shows. */
export const withKeptData = (spec: ChartSpec, data: ChartData | null | undefined): ChartSpec => ({
  ...without(spec, 'source', 'series', 'seriesInRows', 'shownOnly'),
  data: {
    categories: data?.categories ?? [],
    series: (data?.series ?? []).map(({ isHidden: _, ...own }) => own),
  },
});

/** A chart's range as `A1:C5` (top-left first, as the file writes it). */
export function chartRangeLabel(s: Omit<ChartSource, 'sheetId'>): string {
  return `${cellLabel(s.top, s.left)}:${cellLabel(s.bottom, s.right)}`;
}

/** The range typed as `A1:C5` (any corners, any case, `$` allowed), or null. */
export function parseChartRange(text: string): Omit<ChartSource, 'sheetId'> | null {
  const ends = text.replace(/\$/g, '').trim().toUpperCase().split(':');
  const a = ends.length === 2 ? parseRef(ends[0].trim()) : null;
  const b = ends.length === 2 ? parseRef(ends[1].trim()) : null;
  if (!a || !b) {
    return null;
  }
  return {
    top: Math.min(a.row, b.row),
    left: Math.min(a.col, b.col),
    bottom: Math.max(a.row, b.row),
    right: Math.max(a.col, b.col),
  };
}

// ----- The data a chart shows -----

/** A worksheet, as far as a chart looks at it: how its cells are to be written. */
export interface ChartSheet {
  getStyle(row: number, col: number): { numberFormat?: NumberFormat } | null;
}

/** What a chart reads its cells through (a `Workbook`). */
export interface ChartCells<S extends ChartSheet> {
  readonly displayLanguage: DisplayLanguageId;
  sheetById(id: string): S | null;
  evaluateInSheet(sheet: S, row: number, col: number): FormulaValue;
  /** Whether a row or column is hidden, by hand or by the filter of its worksheet. */
  isLineHidden(sheet: S, axis: 'row' | 'col', line: number): boolean;
}

/** One cell of a chart: its value, and how it is written. */
export interface ChartCell {
  value: FormulaValue;
  format?: NumberFormat;
}

export const chartCell = <S extends ChartSheet>(
  book: ChartCells<S>,
  sheet: S | null,
  row: number,
  col: number,
): ChartCell =>
  sheet
    ? { value: book.evaluateInSheet(sheet, row, col), format: sheet.getStyle(row, col)?.numberFormat }
    : { value: { type: 'empty' } };

type Shown = Pick<ChartSpec, 'shownOnly'>;
type SheetAxis = 'row' | 'col';

/** The first rows or columns `from` to `to` that a chart shows, as many as it can. */
function linesShown<S extends ChartSheet>(
  book: ChartCells<S>,
  sheet: S,
  axis: SheetAxis,
  [from, to]: readonly [from: number, to: number],
  { shownOnly }: Shown,
): number[] {
  const lines: number[] = [];
  for (let line = from; line <= to && lines.length < MAX_CHART_CATEGORIES; line++) {
    if (!shownOnly || !book.isLineHidden(sheet, axis, line)) lines.push(line);
  }
  return lines;
}

/** A strip of cells in one row or column: the axis it runs along, its lines there, and the line it is in. */
const runOf = ({
  top,
  left,
  bottom,
  right,
}: ChartSource): { axis: SheetAxis; along: [number, number]; at: number } =>
  bottom > top
    ? { axis: 'row', along: [top, bottom], at: left }
    : { axis: 'col', along: [left, right], at: top };

/**
 * The cells of the strip `source` that a chart shows, as many as it can. The
 * names of a series and of the categories count also where they are in a
 * hidden line themselves ({@link isStripHidden}). Strips in the same lines
 * are looked at once when they are given the same `known`.
 */
export function cellsShown<S extends ChartSheet>(
  book: ChartCells<S>,
  source: ChartSource,
  spec: Shown,
  known = new Map<string, readonly number[]>(),
): Array<[row: number, col: number]> {
  const sheet = book.sheetById(source.sheetId);
  if (!sheet) {
    return [];
  }
  const { axis, along, at } = runOf(source);
  const key = JSON.stringify([source.sheetId, axis, along, spec.shownOnly]);
  const lines = known.get(key) ?? linesShown(book, sheet, axis, along, spec);
  known.set(key, lines);
  return lines.map((line) => (axis === 'row' ? [line, at] : [at, line]));
}

/** Whether the values in the strip `source` are in a column or row that a chart leaves out. */
export function isStripHidden<S extends ChartSheet>(
  book: ChartCells<S>,
  source: ChartSource,
  { shownOnly }: Shown,
): boolean {
  const sheet = book.sheetById(source.sheetId);
  const { axis, at } = runOf(source);
  return shownOnly === true && sheet !== null && book.isLineHidden(sheet, axis === 'row' ? 'col' : 'row', at);
}

const isText = ({ value }: ChartCell): boolean => value.type === 'string' && value.value.trim() !== '';
const isDate = ({ value, format }: ChartCell): boolean => value.type === 'number' && showsDates(format);

/** Which of the cells of a block are names. */
export interface ChartHeadings {
  /** Whether the first row has the names of the series. */
  names: boolean;
  /** Whether the first column has those of the categories. */
  categories: boolean;
}

/**
 * The headings in a block of `rows` × `cols` cells whose series run down the
 * columns: the first row when any of its cells is text, or a date over what
 * is none, and the first column likewise, or when the corner above it is
 * empty. For points, the first column says where they are, whatever it has.
 */
export function headingsOf(
  at: (row: number, col: number) => ChartCell,
  rows: number,
  cols: number,
  type: ChartType,
): ChartHeadings {
  const rowCount = Math.min(rows, MAX_CHART_CATEGORIES + 1);
  const colCount = Math.min(cols, MAX_CHART_SERIES + 1);
  let names = false;
  for (let c = 0; c < colCount && rows > 1 && !names; c++) {
    names = (c > 0 || cols === 1) && (isText(at(0, c)) || (isDate(at(0, c)) && !isDate(at(1, c))));
  }
  let categories = type === 'scatter' && cols > 1;
  for (let r = names ? 1 : 0; r < rowCount && cols > 1 && !categories; r++) {
    categories = isText(at(r, 0)) || (isDate(at(r, 0)) && !isDate(at(r, 1)));
  }
  // An empty corner above text names is a label too.
  return { names, categories: categories || (names && cols > 1 && at(0, 0).value.type === 'empty') };
}

/**
 * The categories and series a chart shows now: the values of its cells, or
 * its kept `data`. Null when its worksheet is gone.
 */
export function chartData<S extends ChartSheet>(book: ChartCells<S>, spec: ChartSpec): ChartData | null {
  if (spec.series) {
    return seriesData(book, spec, spec.series);
  }
  if (spec.data) {
    return spec.type === 'scatter' ? withPlaces(spec.data) : spec.data;
  }
  const source = spec.source;
  const sheet = source ? book.sheetById(source.sheetId) : null;
  if (!source || !sheet) {
    return null;
  }
  // Series run down the columns: read [series][point] either way.
  const inRows = spec.seriesInRows === true;
  const rows = inRows ? source.right - source.left + 1 : source.bottom - source.top + 1;
  const cols = inRows ? source.bottom - source.top + 1 : source.right - source.left + 1;
  const at = (r: number, c: number): ChartCell =>
    inRows
      ? chartCell(book, sheet, source.top + c, source.left + r)
      : chartCell(book, sheet, source.top + r, source.left + c);
  const headings = headingsOf(at, rows, cols, spec.type);
  const first = headings.names ? 1 : 0;
  const [start, from] = inRows ? [source.left, source.top] : [source.top, source.left];
  const lines = linesShown(book, sheet, inRows ? 'col' : 'row', [start + first, start + rows - 1], spec);
  const points = lines.map((line) => line - start);
  const down = (c: number): ChartCell[] => points.map((r) => at(r, c));
  const places = spec.type === 'scatter' ? placesIn(headings.categories ? down(0) : points.map(noCell)) : {};
  const series: ChartData['series'] = [];
  for (let c = headings.categories ? 1 : 0; c < cols && series.length < MAX_CHART_SERIES; c++) {
    const name = headings.names ? nameOf(at(0, c), book) : null;
    const isGone = spec.shownOnly === true && book.isLineHidden(sheet, inRows ? 'row' : 'col', from + c);
    series.push({ name, ...(isGone ? hiddenValues(points.length) : valuesOf(down(c))), ...places });
  }
  return {
    categories: headings.categories
      ? down(0).map((cell) => categoryOf(cell, book, spec))
      : points.map((_, i) => String(i + 1)),
    series,
  };
}

const noCell = (): ChartCell => ({ value: { type: 'empty' } });

const hiddenValues = (count: number): Pick<ChartData['series'][number], 'values' | 'isHidden'> => ({
  values: new Array<number | null>(count).fill(null),
  isHidden: true,
});

/** What `cell` says, as it shows it. */
const nameOf = ({ value, format }: ChartCell, book: { displayLanguage: DisplayLanguageId }): string =>
  formatCellValue(value, format, book.displayLanguage).slice(0, MAX_CHART_TEXT);

/** The name of a category: a number or a date as the axis writes them, when that has a format of its own. */
export function categoryOf(
  cell: ChartCell,
  book: { displayLanguage: DisplayLanguageId },
  { xAxis }: Pick<ChartSpec, 'xAxis'>,
): string {
  const isOwn = xAxis?.format !== undefined && cell.value.type === 'number';
  return nameOf(isOwn ? { value: cell.value, format: xAxis.format ?? undefined } : cell, book);
}

const numberOf = ({ value }: ChartCell): number | null =>
  value.type === 'number' && Number.isFinite(value.value) ? value.value : null;

/** The values of a series in `cells`, and how the first of them is written. */
function valuesOf(cells: readonly ChartCell[]): Pick<ChartData['series'][number], 'values' | 'format'> {
  const format = cells.find((cell) => numberOf(cell) !== null)?.format;
  return { values: cells.map(numberOf), ...(format ? { format } : {}) };
}

/**
 * What the series `all`, with cells of their own, show: as many categories as
 * the longest has values, named by the first that has names. In a pie only
 * the first series counts. In a scatter chart each has places of its own, or
 * those of the first.
 */
function seriesData<S extends ChartSheet>(
  book: ChartCells<S>,
  spec: ChartSpec,
  all: readonly ChartSeries[],
): ChartData {
  const known = new Map<string, readonly number[]>();
  const cellsOf = (own: ChartSource, shown: Shown = spec): ChartCell[] => {
    const sheet = book.sheetById(own.sheetId);
    return cellsShown(book, own, shown, known).map(([row, col]) => chartCell(book, sheet, row, col));
  };
  const named = (own: ChartSource): string =>
    cellsOf(own, {})
      .map((cell) => nameOf(cell, book))
      .filter(Boolean)
      .join(' ')
      .slice(0, MAX_CHART_TEXT);
  type Values = Pick<ChartData['series'][number], 'values' | 'format' | 'isHidden'>;
  const valuesFrom = (own: ChartSource): Values =>
    isStripHidden(book, own, spec) ? hiddenValues(0) : valuesOf(cellsOf(own));
  const isScatter = spec.type === 'scatter';
  const placesFrom = (own: ChartSeries['categories']): Places =>
    isSource(own) ? placesIn(cellsOf(own)) : own ? { x: placesOf(own) } : {};
  const read = all.map(({ name, categories, values }) => ({
    places: isScatter ? placesFrom(categories) : {},
    name: isSource(name) ? named(name) : name,
    categories: isSource(categories)
      ? cellsOf(categories).map((cell) => categoryOf(cell, book, spec))
      : categories,
    ...(isSource(values) ? valuesFrom(values) : ({ values } as Values)),
  }));
  const shown = read.slice(0, spec.type === 'pie' ? 1 : read.length);
  const count = Math.max(0, ...shown.map((s) => Math.max(s.values.length, s.categories?.length ?? 0)));
  const first = read.find((s) => s.categories !== undefined);
  const names = first?.categories;
  const placed = ({ places }: (typeof read)[number]): Places =>
    isScatter
      ? spread(places.x ? places : (first?.places ?? placesIn(Array.from({ length: count }, noCell))), count)
      : {};
  return {
    categories: Array.from({ length: count }, (_, i) => names?.[i] ?? String(i + 1)),
    series: read.map((own) => ({
      name: own.name || null,
      values: Array.from({ length: count }, (_, i) => own.values[i] ?? null),
      ...(own.format ? { format: own.format } : {}),
      ...(own.isHidden ? { isHidden: true as const } : {}),
      ...placed(own),
    })),
  };
}

/**
 * The data that a chart of `type` keeps, as rows of text: series names across
 * the first row (an unnamed series as `seriesName(n)`), category names, or
 * the places of points, down the first column, and each value (empty: none).
 * The shape {@link chartData} reads back as the same data, and
 * {@link chartDataFromRows} too.
 */
export function chartDataToRows(
  data: ChartData,
  type: ChartType,
  seriesName: (n: number) => string,
): string[][] {
  const written = (value: number | null): string => (value === null ? '' : String(value));
  return [
    ['', ...data.series.map((s, i) => s.name ?? seriesName(i + 1))],
    ...(type === 'scatter'
      ? pointRows(data).map((row) => row.map(written))
      : data.categories.map((category, r) => [category, ...data.series.map((s) => written(s.values[r]))])),
  ];
}

/** Rows as {@link chartDataToRows} writes them (typed or pasted) as chart data, within the limits. */
export function chartDataFromRows(rows: readonly (readonly string[])[]): ChartData {
  const header = rows[0] ?? [];
  const body = rows.slice(1, MAX_CHART_CATEGORIES + 1);
  const width = Math.min(Math.max(header.length, ...body.map((row) => row.length)) - 1, MAX_CHART_SERIES);
  const cut = (text: string | undefined): string => (text ?? '').slice(0, MAX_CHART_TEXT);
  return {
    categories: body.map((row) => cut(row[0])),
    series: Array.from({ length: Math.max(0, width) }, (_, i) => ({
      name: cut(header[i + 1]) || null,
      values: body.map((row) => {
        const text = (row[i + 1] ?? '').trim();
        const value = Number(text);
        return text !== '' && Number.isFinite(value) ? value : null;
      }),
    })),
  };
}

/**
 * The block of filled cells around (`row`, `col`), for a chart inserted
 * from a single selected cell: grown one row or column at a time while
 * the next one holds anything, up to the chart limits.
 */
export function dataRegionAround(
  filled: (row: number, col: number) => boolean,
  row: number,
  col: number,
  rows: number,
  cols: number,
): { top: number; left: number; bottom: number; right: number } {
  let top = row;
  let left = col;
  let bottom = row;
  let right = col;
  const rowHas = (r: number): boolean => {
    for (let c = left; c <= right; c++) if (filled(r, c)) return true;
    return false;
  };
  const colHas = (c: number): boolean => {
    for (let r = top; r <= bottom; r++) if (filled(r, c)) return true;
    return false;
  };
  for (let grew = true; grew;) {
    const tall = bottom - top < MAX_CHART_CATEGORIES;
    const wide = right - left < MAX_CHART_SERIES;
    const up = top > 0 && tall && rowHas(top - 1);
    const down = bottom < rows - 1 && tall && rowHas(bottom + 1);
    const back = left > 0 && wide && colHas(left - 1);
    const on = right < cols - 1 && wide && colHas(right + 1);
    top -= up ? 1 : 0;
    bottom += down ? 1 : 0;
    left -= back ? 1 : 0;
    right += on ? 1 : 0;
    grew = up || down || back || on;
  }
  return { top, left, bottom, right };
}
