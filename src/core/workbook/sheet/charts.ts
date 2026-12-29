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
 * deletion brings the range back. What the cells say is read in
 * `src/core/workbook/chart/data.ts`.
 */
import { cellLabel, parseRef } from '../../formula';
import { normalizeHexColor, type NumberFormat } from '../cell/style';
import {
  allErrorsValid,
  type ChartErrors,
  type ChartLimits,
  type ChartLinks,
  type ChartTrend,
  eachValid,
  type ErrorNumbers,
  isFlag,
  linksValid,
  optional,
  trendsValid,
  within,
} from '../chart/analysis';
import {
  axisValid,
  type ChartAxis,
  type ChartLabels,
  isRising,
  type LabelLook,
  type LabelPart,
  labelPlaces,
  labelsValid,
  type LowerAxis,
} from '../chart/axes';
import { type ChartLine, linesValid } from '../chart/lines';
import {
  barsValid,
  bubblesValid,
  cardValid,
  CHART_BLANKS,
  type ChartBars,
  type ChartBubbles,
  type ChartCard,
  type ChartPoint,
  type ChartSlices,
  type ChartTable,
  type LabelPlace,
  pointValid,
  slicesValid,
  tableValid,
} from '../chart/looks';
import { type DrawnFill, drawnFillValid } from '../shape/fills';

export const CHART_TYPES = [
  ...(['bar', 'horizontalBar', 'line', 'area', 'scatter', 'bubble', 'radar', 'pie', 'doughnut'] as const),
] as const;
export type ChartType = (typeof CHART_TYPES)[number];
export const CHART_LEGENDS = ['right', 'left', 'top', 'bottom', 'none'] as const;
/** `sum`: the values of a category add up. `percent`: each is its share of them all. */
export const CHART_STACKS = ['sum', 'percent'] as const;

/** Whether charts of `type` show the parts of a whole, one per category, in place of two axes. */
export const isRound = (type: ChartType): boolean => type === 'pie' || type === 'doughnut';

export const isBar = (type: ChartType): boolean => type === 'bar' || type === 'horizontalBar';

/** Whether the lower axis of charts of `type` has numbers, which say where each value is, in place of categories. */
export const hasPlaces = (type: ChartType): boolean => type === 'scatter' || type === 'bubble';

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
   * `x`: in a scatter or bubble chart, where each value is along the lower
   * axis (null: nowhere), and `xFormat` how these numbers are written.
   * `sizes`: how large each bubble is. `off`: what the cells of each of its
   * errors say, as the chart shows them now.
   */
  series: Array<{
    name: string | null;
    values: Array<number | null>;
    format?: NumberFormat;
    isHidden?: true;
    x?: Array<number | null>;
    xFormat?: NumberFormat;
    sizes?: Array<number | null>;
    off?: Array<ErrorNumbers | undefined>;
  }>;
  /** The days the categories are, for an axis of these, and how they are written. */
  dates?: Array<number | null>;
  dateFormat?: NumberFormat;
}

/** Where one series has its cells, each a part of one row or column, or what it has in their place. */
export interface ChartSeries {
  /** The texts of several cells are one name. */
  name?: ChartSource | string;
  /** In a scatter or bubble chart the numbers along the lower axis. */
  categories?: ChartSource | string[];
  values: ChartSource | Array<number | null>;
  /** In a bubble chart how large the bubbles are. */
  sizes?: ChartSource | Array<number | null>;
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
  /** `#rrggbb` per series, or per category as {@link colorsCategories} says, in order; left out or short: the default colors. */
  colors?: string[];
  /** What those have in place of their one color, in order; null, left out or short: only that color. */
  fills?: Array<DrawnFill | null>;
  /** The numbers of the series, or of the categories, that keep their place but are not filled with their color. */
  unpainted?: number[];
  /** Each bar of the only series has a color of its own. */
  varied?: true;
  /** What some of the values have of their own, per series. */
  points?: Array<ChartPoint[] | null>;
  /** Per series, how its line looks when it is one, in order; null, left out or short: as usual. */
  lines?: Array<ChartLine | null>;
  /** Show each value next to its bar, point or slice, as `labels` says. */
  dataLabels?: true;
  labels?: ChartLabels;
  /**
   * The axis of the categories, or the lower one of a scatter or bubble
   * chart, that of the values, and the second one of these.
   */
  xAxis?: LowerAxis;
  yAxis?: ChartAxis;
  y2Axis?: ChartAxis;
  /** The lines that the values of each series follow, and how far these may be off. */
  trends?: Array<ChartTrend[] | null>;
  errors?: Array<ChartErrors[] | null>;
  /** Lines and bars between the lines of a chart. */
  links?: ChartLinks;
  /** What a line does where a value is missing; left out: it has a gap. */
  blanks?: Exclude<(typeof CHART_BLANKS)[number], 'gap'>;
  bars?: ChartBars;
  slices?: ChartSlices;
  bubbles?: ChartBubbles;
  /** A radar chart whose lines are filled. */
  filled?: true;
  /** Bars and pies drawn as bodies. */
  depth?: true;
  card?: ChartCard;
  /** What the whole card, and the part behind the marks, have in place of the one color that `card` says. */
  cardFill?: DrawnFill;
  plotFill?: DrawnFill;
  /** The values as a table below the plot. */
  table?: ChartTable;
  /** How much shows through areas and bubbles, in percent; left out: as {@link usualClearness} says. */
  clear?: number;
  /** The legend is there for one name too. */
  legendAlways?: true;
  /** The numbers of the names ({@link legendCount}) that the legend leaves out. */
  unlisted?: number[];
}

export const isMixed = (type: ChartType): type is MixedType => MIXED_TYPES.includes(type as MixedType);

/** Whether some series of a chart of `type` can go by a second value axis. */
export const hasSides = (type: ChartType): boolean => isMixed(type) || hasPlaces(type);

/** Whether the categories of a chart are days, each at its place in time. */
export const hasDates = ({ type, xAxis }: ChartSpec): boolean =>
  xAxis?.dates === true && (isMixed(type) || type === 'horizontalBar');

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

/** Whether the first value axis is at the other side. Next to a second one, which is there, it stays where it is. */
export const hasOppositeValues = (spec: ChartSpec, count: number): boolean =>
  spec.yAxis?.opposite === true && seriesOn(spec, count, true).length === 0;

/** Whether series of `type` can be on top of each other. */
export const canStack = (type: ChartType): boolean => isMixed(type) || type === 'horizontalBar';

/** How the series of `type` are stacked: those of the chart's own type only. */
export const stackOf = (spec: ChartSpec, type: ChartType): ChartSpec['stacked'] =>
  type === spec.type && canStack(type) ? spec.stacked : undefined;

/** How much bars of `type` lie on each other, in percent of their width: those in a stack do as a whole. */
export const overlapOf = (spec: ChartSpec, type: ChartType): number =>
  spec.bars?.overlap ?? (stackOf(spec, type) === undefined ? 0 : 100);

/** Whether the value axis that `series` go by shows shares of 0 to 1. */
export const hasShares = (spec: ChartSpec, series: readonly number[]): boolean =>
  stackOf(spec, spec.type) === 'percent' && series.some((i) => seriesType(spec, i) === spec.type);

/** What is set for the first value axis, or the second one. */
export const valueAxisOf = ({ yAxis, y2Axis }: ChartSpec, isSecond: boolean): ChartAxis =>
  (isSecond ? y2Axis : yAxis) ?? {};

/** How the labels of the series number `index` look: in their own way, or like the others. */
export const labelLookOf = ({ labels }: Pick<ChartSpec, 'labels'>, index: number): LabelLook =>
  labels?.own?.[index] ?? labels ?? {};

/** What the labels at the values of the series number `index` say: nothing when it has none. */
export const labelPartsOf = (spec: ChartSpec, index: number): LabelPart[] =>
  !spec.dataLabels || spec.labels?.series?.includes(index) === false ? [] : labelPartsIn(spec, index);

/** What the labels of the series number `index` say where there are some. */
export function labelPartsIn(spec: ChartSpec, index: number): LabelPart[] {
  const hasPercent = isRound(spec.type);
  const parts = labelLookOf(spec, index).parts ?? [hasPercent ? 'percent' : 'value'];
  // Only the values of a round chart are shares of a whole.
  const own = hasPercent ? parts : parts.filter((part) => part !== 'percent');
  return own.length > 0 ? own : ['value'];
}

/** What the label at the value `at` of the series number `index` says: a text of its own, or the same as others. */
export function labelAt(spec: ChartSpec, index: number, at: number): string | LabelPart[] {
  const own = pointOf(spec, index, at)?.label;
  if (typeof own === 'string') {
    return own;
  }
  return own === true ? labelPartsIn(spec, index) : own === false ? [] : labelPartsOf(spec, index);
}

/** Where the labels of the series number `index` are; undefined where these have one place only. */
export function labelPlaceOf(spec: ChartSpec, index: number): LabelPlace | undefined {
  const type = seriesType(spec, index);
  const places = labelPlaces(type, stackOf(spec, type) !== undefined);
  return places.find((place) => place === labelLookOf(spec, index).place) ?? places[0];
}

/** Whether the values of a chart are in a table below it: where it has an axis of categories. */
export const hasTable = ({ type, table }: ChartSpec): boolean =>
  table !== undefined && (isMixed(type) || type === 'horizontalBar');

/** Whether the first and the last category of a chart of `count` series are at the edges: with areas, but no bars. */
export function reachesEdges(spec: ChartSpec, count: number): boolean {
  const types = Array.from({ length: count }, (_, i) => seriesType(spec, i));
  // Each category is over its column of a table.
  return !hasTable(spec) && types.includes('area') && !types.includes('bar');
}

/** Whether the values of a series of `type` are on a line. */
export const isLined = (type: ChartType): boolean =>
  type === 'line' || type === 'scatter' || type === 'radar';

/** Whether a chart of `count` series has lines, for which a missing value can be something else than a gap. */
export const hasLines = (spec: ChartSpec, count: number): boolean =>
  Array.from({ length: count }, (_, i) => seriesType(spec, i)).some(isLined);

/** Whether a chart of `count` series is drawn as bodies: one of bars alone, or a pie. */
export const isDeep = (spec: ChartSpec, count: number): boolean =>
  spec.depth === true &&
  (spec.type === 'pie' ||
    (isBar(spec.type) &&
      Array.from({ length: count }, (_, i) => i).every(
        (i) => seriesType(spec, i) === spec.type && !onSecondAxis(spec, count, i),
      )));

/** Whether the series of a chart are areas around its middle. */
export const isFilled = ({ type, filled }: ChartSpec): boolean => type === 'radar' && filled === true;

/** How much shows through what series of `type` are filled with, in percent: areas in stacks hide none of the others. */
export const usualClearness = (spec: ChartSpec, type: ChartType): number =>
  type === 'area'
    ? stackOf(spec, type) === undefined
      ? 75
      : 30
    : type === 'bubble'
      ? 25
      : type === 'radar' && isFilled(spec)
        ? 50
        : 0;

export const clearness = (spec: ChartSpec, type: ChartType): number => {
  const usual = usualClearness(spec, type);
  return usual === 0 ? 0 : (spec.clear ?? usual);
};

/**
 * How many names a legend has: those of the series and, after them, of their
 * trend lines, or in charts with colors for the categories those of these.
 */
export const legendCount = (spec: ChartSpec, series: number, categories: number): number =>
  colorsCategories(spec, series) ? categories : series + trendsOf(spec, series).length;

/** Whether a chart with `count` names for a legend shows one. */
export const hasLegend = ({ legend, legendAlways }: ChartSpec, count: number): boolean =>
  legend !== 'none' && (count >= 2 || (legendAlways === true && count === 1));

/** The trend lines of the `count` series of a chart, in order, each with the number of its series. */
export const trendsOf = (spec: ChartSpec, count: number): Array<{ trend: ChartTrend; index: number }> =>
  Array.from({ length: count }, (_, index) => index).flatMap((index) =>
    hasExtras(spec, count, index) ? (spec.trends?.[index] ?? []).map((trend) => ({ trend, index })) : [],
  );

/** Whether the series number `index` of a chart of `count` can have trend lines and errors. */
export function hasExtras(spec: ChartSpec, count: number, index: number): boolean {
  const type = seriesType(spec, index);
  return !isRound(type) && type !== 'radar' && !isDeep(spec, count) && stackOf(spec, type) === undefined;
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
export const DEFAULT_CHART_COLORS = [
  '#2a78d6',
  '#eb6834',
  '#1baf7a',
  '#eda100',
  '#e87ba4',
  '#008300',
  '#4a3aa7',
  '#e34948',
] as const;

/** Whether the colors of a chart of `count` series are those of its categories: in round charts, and in others that say so. */
export const colorsCategories = (spec: ChartSpec, count: number): boolean =>
  isRound(spec.type) || (spec.varied === true && count === 1 && isBar(seriesType(spec, 0)));

/** What the value `at` of the series number `index` has of its own. */
export const pointOf = ({ points }: ChartSpec, index: number, at: number): ChartPoint | undefined =>
  points?.[index]?.find((point) => point.at === at);

/** The color of the value `at` of the series number `index` of `count`; `none` when it is not filled. */
export const pointColor = (spec: ChartSpec, count: number, index: number, at: number): string =>
  pointOf(spec, index, at)?.color ?? paintOf(spec, count, colorsCategories(spec, count) ? at : index);

/** What the value `at` of the series number `index` of `count` is filled with in place of its one color, if anything. */
export function pointFill(spec: ChartSpec, count: number, index: number, at: number): DrawnFill | undefined {
  const own = pointOf(spec, index, at);
  return own?.color === undefined ? fillOf(spec, colorsCategories(spec, count) ? at : index) : own.fill;
}

/** The same of the series, or of the category, `index`. */
export const fillOf = ({ fills }: ChartSpec, index: number): DrawnFill | undefined =>
  fills?.[index] ?? undefined;

/** What the series, or the category, `index` of a chart of `count` series is filled with; lines and marks always are. */
export function paintOf(spec: ChartSpec, count: number, index: number): string {
  const isLine = !colorsCategories(spec, count) && !isFilled(spec) && isLined(seriesType(spec, index));
  return !isLine && spec.unpainted?.includes(index) ? 'none' : chartColor(spec, index);
}

/** The color of the series, or of the category, `index` ({@link colorsCategories}). */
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

/** Whether `value` is a strip of cells, or a list in place of them whose items pass `test`. */
const list = (value: unknown, test: (item: unknown) => boolean): boolean =>
  Array.isArray(value)
    ? value.length <= MAX_CHART_CATEGORIES && value.every(test)
    : isStrip(value as ChartSource);

function seriesValid(all: ChartSeries[]): boolean {
  return (
    Array.isArray(all) &&
    all.length <= MAX_CHART_SERIES &&
    all.every(
      (s) =>
        typeof s === 'object' &&
        s !== null &&
        (s.name === undefined || text(s.name) || (typeof s.name !== 'string' && isStrip(s.name))) &&
        (s.categories === undefined || list(s.categories, text)) &&
        (s.sizes === undefined || list(s.sizes, isValue)) &&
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
  const isList = (own: Array<number | null> | undefined): boolean =>
    own === undefined || (Array.isArray(own) && own.length === n && own.every(isValue));
  return (
    n <= MAX_CHART_CATEGORIES &&
    d.series.length <= MAX_CHART_SERIES &&
    d.categories.every(text) &&
    isList(d.dates) &&
    axisValid({ format: d.dateFormat }) &&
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
        isList(s.x) &&
        isList(s.sizes),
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
    [spec.seriesInRows, spec.shownOnly, spec.dataLabels, spec.reverse].every(isFlag) &&
    extrasValid(spec)
  );
}

const LIMITS: ChartLimits = {
  series: MAX_CHART_SERIES,
  isText: text,
  isCells: (value) => list(value, (n) => typeof n === 'number' && Number.isFinite(n)),
};

/** Whether what a chart shows beside its values, and how it looks, is in range. */
const extrasValid = (spec: ChartSpec): boolean =>
  trendsValid(spec.trends, LIMITS) &&
  allErrorsValid(spec.errors, LIMITS) &&
  eachValid(spec.points, LIMITS, MAX_CHART_CATEGORIES, (own) =>
    pointValid(own, MAX_CHART_CATEGORIES, text),
  ) &&
  linksValid(spec.links) &&
  barsValid(spec.bars) &&
  slicesValid(spec.slices, MAX_CHART_CATEGORIES) &&
  bubblesValid(spec.bubbles) &&
  cardValid(spec.card) &&
  tableValid(spec.table) &&
  optional(
    spec.fills,
    (fills) =>
      Array.isArray(fills) &&
      fills.length <= MAX_CHART_SERIES &&
      fills.every((fill) => fill === null || drawnFillValid(fill)),
  ) &&
  [spec.cardFill, spec.plotFill].every((fill) => optional(fill, drawnFillValid)) &&
  optional(spec.blanks, (own) => own !== ('gap' as string) && CHART_BLANKS.includes(own)) &&
  [spec.unlisted, spec.unpainted].every((all) =>
    optional(all, (own) => isRising(own, MAX_CHART_CATEGORIES)),
  ) &&
  optional(spec.clear, within(0, 100)) &&
  [spec.varied, spec.filled, spec.depth, spec.legendAlways].every(isFlag);

/** Whether a chart's range lies inside a worksheet of `rows` × `cols`. */
export function chartSourceFits(source: ChartSource, rows: number, cols: number): boolean {
  return source.bottom < rows && source.right < cols;
}

export const isSource = (value: unknown): value is ChartSource =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The cells that say how far values of `errors` may be off. */
const errorCells = ({ errors }: ChartSpec): ChartSource[] =>
  (errors ?? []).flatMap((own) =>
    (own ?? []).flatMap(({ plus, minus }) => [plus, minus].filter((cells) => isSource(cells))),
  );

/** Every range of cells the chart shows. */
export const sourcesOf = (spec: ChartSpec): ChartSource[] => [
  ...(spec.source
    ? [spec.source]
    : (spec.series ?? []).flatMap((s) =>
        [s.name, s.categories, s.values, s.sizes].filter((own) => isSource(own)),
      )),
  ...errorCells(spec),
];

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
            ...(s.sizes === undefined ? {} : { sizes: own(s.sizes) }),
          })),
        }
      : {}),
    ...(errorCells(spec).length > 0
      ? { errors: spec.errors!.map((all) => all && all.map((one) => withErrorCells(one, own))) }
      : {}),
  };
  return isOther ? next : spec;
}

/** `errors` with its cells as `change` gives them back. */
const withErrorCells = (
  errors: ChartErrors,
  change: (own: ChartSource | number[]) => ChartSource | number[],
): ChartErrors => ({
  ...errors,
  ...(errors.plus ? { plus: change(errors.plus) } : {}),
  ...(errors.minus ? { minus: change(errors.minus) } : {}),
});

/** `spec` with `data` in place of the cells it shows. */
export const withKeptData = (spec: ChartSpec, data: ChartData | null | undefined): ChartSpec => ({
  ...without(spec, 'source', 'series', 'seriesInRows', 'shownOnly'),
  ...(errorCells(spec).length > 0 ? { errors: keptErrors(spec, data) } : {}),
  data: {
    categories: data?.categories ?? [],
    series: (data?.series ?? []).map(({ isHidden: _, off: _off, ...own }) => own),
    ...(data?.dates ? { dates: data.dates } : {}),
    ...(data?.dateFormat ? { dateFormat: data.dateFormat } : {}),
  },
});

/** The errors of `spec` with the numbers in `data` in place of the cells they were read from. */
const keptErrors = ({ errors }: ChartSpec, data: ChartData | null | undefined): ChartSpec['errors'] =>
  errors!.map(
    (all, i) =>
      all &&
      all.map((one, n) => {
        const numbers = data?.series[i]?.off?.[n];
        const listed = (side: 'plus' | 'minus'): number[] => (numbers?.[side] ?? []).map((v) => v ?? 0);
        return withErrorCells(one, (own) => (own === one.plus ? listed('plus') : listed('minus')));
      }),
  );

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
