// SPDX-License-Identifier: MIT
/**
 * A chart object's `chart` key in `.rsf` (knowledge/formats/rsf/json-document.md):
 * its type, the range it shows (`{ "sheet": "<worksheet id>", "range": "A1:C5" }`),
 * those of each series or the data it keeps, and its titles, legend, looks and labels. Like
 * every key in the codec, a known key with the wrong shape fails the whole
 * file; whether the worksheet and range exist is checked with the file's
 * worksheets ({@link checkChartSources}).
 *
 * Releases that know only some types and places of the legend refuse a file
 * with another one, so `type` and `legend` have the nearest they know, and
 * the keys `variant` and `legendAt`, which they ignore, have the rest.
 * Likewise `data` has the values of the cells that `series` names, and
 * `dataLabels` says that there are labels, whatever `labels` has them say.
 */
import { cellLabel, parseRef } from '../formula';
import type { ChartLabels, LabelLook, LowerAxis } from '../workbook/chart/axes';
import type { ChartLine } from '../workbook/chart/lines';
import { type DrawnFill, isPatternFill } from '../workbook/shape/fills';
import { gradientFromJson, gradientToJson, numberFormatFromJson, numberFormatToJson } from './cell-style';
import {
  chartRangeLabel,
  chartSourceFits,
  type ChartData,
  type ChartSeries,
  type ChartSource,
  type ChartSpec,
  type ChartType,
  sourcesOf,
} from '../workbook/sheet/charts';
import type { SheetObject } from '../workbook/sheet/objects';

type Fail = (reason?: 'too-large') => never;
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** The settings written only when set, in this order. */
const PLAIN_KEYS = [
  ...(['seriesInRows', 'title', 'legend', 'xTitle', 'yTitle', 'colors', 'dataLabels'] as const),
  ...(['stacked', 'reverse', 'seriesTypes', 'secondAxis', 'y2Title', 'shownOnly'] as const),
  ...(['varied', 'blanks', 'filled', 'depth', 'clear', 'legendAlways', 'unlisted'] as const),
  'unpainted' as const,
];
/** The settings that have some of their own, a number format among them, and the others of these. */
const NESTED_KEYS = ['labels', 'xAxis', 'yAxis', 'y2Axis'] as const;
const LABEL_KEYS = ['series', 'parts', 'place'] as const;
const LOOK_KEYS = ['parts', 'place'] as const;
const AXIS_KEYS = [
  ...(['min', 'max', 'step', 'hidden', 'noLines', 'minorLines', 'log', 'unit', 'dates', 'lines'] as const),
  ...(['reverse', 'opposite'] as const),
] as const;
const LINE_KEYS = ['marker', 'dash', 'width', 'smooth'] as const;
/** The settings with plain ones of their own. */
const GROUP_KEYS = {
  links: ['highLow', 'upDown', 'up', 'down', 'drop'],
  bars: ['gap', 'overlap'],
  slices: ['start', 'hole', 'apart'],
  bubbles: ['scale', 'byWidth'],
  card: ['fill', 'line', 'plot', 'ink', 'text', 'heading', 'font'],
  table: ['rows', 'columns', 'outline', 'keys'],
} as const;
/** What each series has some of, and which of that names cells or lists numbers in place of them. */
const EACH_KEYS = {
  trends: [
    ...(['kind', 'order', 'period', 'forward', 'backward', 'start', 'name', 'equation', 'fit'] as const),
    ...(['color', 'dash', 'width'] as const),
  ],
  errors: ['along', 'side', 'kind', 'amount', 'plus', 'minus', 'noCaps', 'color'],
  points: ['at', 'color', 'fill', 'label'],
} as const;
const CELL_KEYS: readonly string[] = ['plus', 'minus'];
/** What parts of the chart have in place of one color. */
const FILL_KEYS = ['cardFill', 'plotFill'] as const;
/** The types that not every release knows: the one they are shown as there, and what `variant` says of them. */
const VARIANTS: ReadonlyArray<readonly [ChartType, shownAs: ChartType, variant: string]> = [
  ['horizontalBar', 'bar', 'horizontal'],
  ['area', 'line', 'area'],
  ['scatter', 'line', 'scatter'],
  ['bubble', 'line', 'bubble'],
  ['radar', 'line', 'radar'],
  ['doughnut', 'pie', 'doughnut'],
];
/** The places of the legend that not every release knows, and where it is there. */
const LEGENDS_AT: ReadonlyArray<readonly [ChartSpec['legend'], shownAt: ChartSpec['legend']]> = [
  ['top', 'bottom'],
  ['left', undefined],
];

export function chartToJson(spec: ChartSpec): { [key: string]: Json } {
  const [, type, variant] = VARIANTS.find(([own]) => own === spec.type) ?? [spec.type, spec.type];
  const out: { [key: string]: Json } = { type, ...(variant ? { variant } : {}) };
  if (spec.source) {
    out.source = sourceToJson(spec.source);
  }
  if (spec.series) {
    out.series = spec.series.map(({ name, categories, values, sizes }) => ({
      ...(name === undefined ? {} : { name: typeof name === 'string' ? name : sourceToJson(name) }),
      ...(categories === undefined ? {} : { categories: listToJson(categories) }),
      values: listToJson(values),
      ...(sizes === undefined ? {} : { sizes: listToJson(sizes) }),
    }));
  }
  if (spec.data) {
    out.data = {
      categories: spec.data.categories.slice(),
      series: spec.data.series.map((s) => ({
        ...(s.name !== null ? { name: s.name } : {}),
        values: s.values.slice(),
        ...(s.format ? { format: numberFormatToJson(s.format) } : {}),
        ...(s.x ? { x: s.x.slice() } : {}),
        ...(s.xFormat ? { xFormat: numberFormatToJson(s.xFormat) } : {}),
        ...(s.sizes ? { sizes: s.sizes.slice() } : {}),
      })),
      ...(spec.data.dates ? { dates: spec.data.dates.slice() } : {}),
      ...(spec.data.dateFormat ? { dateFormat: numberFormatToJson(spec.data.dateFormat) } : {}),
    };
  }
  const [legendAt, legend] = LEGENDS_AT.find(([own]) => own === spec.legend) ?? [undefined, spec.legend];
  for (const key of PLAIN_KEYS) {
    const value = key === 'legend' ? legend : spec[key];
    if (value !== undefined) {
      out[key] = Array.isArray(value) ? value.slice() : value;
    }
  }
  if (legendAt) out.legendAt = legendAt;
  if (spec.lines) out.lines = spec.lines.map((line) => line && ({ ...line } as { [key: string]: Json }));
  for (const key of NESTED_KEYS) {
    if (spec[key]) out[key] = settingsToJson(spec[key]);
  }
  for (const key of keysOf(GROUP_KEYS)) {
    if (spec[key]) out[key] = plainToJson(spec[key]);
  }
  for (const key of keysOf(EACH_KEYS)) {
    if (spec[key]) out[key] = spec[key].map((all) => all && all.map(plainToJson));
  }
  if (spec.fills) out.fills = spec.fills.map((fill) => fill && fillToJson(fill));
  for (const key of FILL_KEYS) {
    if (spec[key]) out[key] = fillToJson(spec[key]);
  }
  return out;
}

/** A pattern, or a run of colors as cells have theirs. */
const fillToJson = (fill: DrawnFill): { [key: string]: Json } =>
  isPatternFill(fill) ? { ...fill } : gradientToJson(fill);

function fillFromJson(value: unknown, fail: Fail): DrawnFill {
  const { pattern, back } = object(value, fail);
  return pattern === undefined ? gradientFromJson(value, fail) : ({ pattern, back } as DrawnFill);
}

const listFromJson = <T>(value: unknown, read: (own: unknown) => T, fail: Fail): Array<T | null> =>
  Array.isArray(value) ? value.map((own: unknown) => (own === null ? null : read(own))) : fail();

const keysOf = <T extends object>(own: T): Array<keyof T> => Object.keys(own) as Array<keyof T>;

/** Settings that are texts, numbers, flags, lists of numbers, cells or fills. */
const plainToJson = (settings: object): { [key: string]: Json } =>
  Object.fromEntries(
    Object.entries(settings)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]: [string, Json | ChartSource | DrawnFill]) => [
        key,
        key === 'fill' && typeof value === 'object'
          ? fillToJson(value as DrawnFill)
          : typeof value === 'object' && value !== null
            ? listToJson(value as ChartSource | number[])
            : value,
      ]),
  );

function plainFromJson(value: unknown, keys: readonly string[], fail: Fail): { [key: string]: unknown } {
  const entry = object(value, fail);
  const known = keys.filter((key) => entry[key] !== undefined);
  const read = (key: string): unknown =>
    CELL_KEYS.includes(key) && !Array.isArray(entry[key])
      ? sourceFromJson(entry[key], fail)
      : key === 'fill' && keys === EACH_KEYS.points
        ? fillFromJson(entry[key], fail)
        : entry[key];
  return Object.fromEntries(known.map((key) => [key, read(key)]));
}

/** What is set for an axis or the labels, its number format as cells have theirs. */
function settingsToJson(settings: LowerAxis | ChartLabels): { [key: string]: Json } {
  const { format, own, ...rest } = settings as LowerAxis & ChartLabels;
  const out: { [key: string]: Json } = {};
  for (const [key, value] of Object.entries(rest) as Array<[string, Json]>) {
    out[key] = Array.isArray(value) ? value.slice() : value;
  }
  if (format !== undefined) out.format = format && numberFormatToJson(format);
  if (own) out.own = own.map((look) => look && settingsToJson(look));
  return out;
}

function settingsFromJson(
  value: unknown,
  keys: typeof LABEL_KEYS | typeof LOOK_KEYS | typeof AXIS_KEYS,
  fail: Fail,
): LowerAxis & ChartLabels {
  const out: { [key: string]: unknown } = {};
  const entry = object(value, fail);
  for (const key of keys) {
    if (entry[key] !== undefined) out[key] = entry[key];
  }
  const { format, own } = entry;
  if (format !== undefined) out.format = format && numberFormatFromJson(format, fail);
  if (own !== undefined && keys === LABEL_KEYS) {
    out.own = listFromJson(own, (look): LabelLook => settingsFromJson(look, LOOK_KEYS, fail), fail);
  }
  return out;
}

const linesFromJson = (value: unknown, fail: Fail): Array<ChartLine | null> =>
  listFromJson(value, (own): ChartLine => plainFromJson(own, LINE_KEYS, fail), fail);

/** What each series has some of; null where it has none. */
const eachFromJson = (value: unknown, keys: readonly string[], fail: Fail): unknown[] =>
  listFromJson(
    value,
    (all) => (Array.isArray(all) ? all.map((own) => plainFromJson(own, keys, fail)) : fail()),
    fail,
  );

const sourceToJson = (s: ChartSource): { [key: string]: Json } => ({
  sheet: s.sheetId,
  range: chartRangeLabel(s),
});

const listToJson = (own: ChartSource | ReadonlyArray<string | number | null>): Json =>
  Array.isArray(own) ? own.slice() : sourceToJson(own as ChartSource);

function object(value: unknown, fail: Fail): { [key: string]: unknown } {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as { [key: string]: unknown })
    : fail();
}

function sourceFromJson(value: unknown, fail: Fail): ChartSource {
  const { sheet, range } = object(value, fail);
  const ends = typeof range === 'string' ? range.split(':') : [];
  const a = ends.length === 2 ? parseRef(ends[0]) : null;
  const b = ends.length === 2 ? parseRef(ends[1]) : null;
  // The range exactly as the writer spells it (upper case, no `$`, top-left first).
  if (!a || !b || `${cellLabel(a.row, a.col)}:${cellLabel(b.row, b.col)}` !== range) {
    return fail();
  }
  return { sheetId: sheet as string, top: a.row, left: a.col, bottom: b.row, right: b.col };
}

function seriesFromJson(value: unknown, fail: Fail): ChartSeries[] {
  if (!Array.isArray(value)) {
    return fail();
  }
  const read = <T>(own: unknown): T | ChartSource =>
    Array.isArray(own) || typeof own === 'string' ? (own as T) : sourceFromJson(own, fail);
  return value.map((raw: unknown) => {
    const { name, categories, values, sizes } = object(raw, fail);
    return {
      ...(name === undefined ? {} : { name: read<string>(name) }),
      ...(categories === undefined ? {} : { categories: read<string[]>(categories) }),
      values: read<Array<number | null>>(values),
      ...(sizes === undefined ? {} : { sizes: read<Array<number | null>>(sizes) }),
    };
  });
}

function dataFromJson(value: unknown, fail: Fail): ChartData {
  const { categories, series, dates, dateFormat } = object(value, fail);
  if (!Array.isArray(series)) {
    return fail();
  }
  return {
    categories: categories as string[],
    series: series.map((raw: unknown) => {
      const { name, values, format, x, xFormat, sizes } = object(raw, fail);
      return {
        name: name === undefined ? null : (name as string),
        values: values as Array<number | null>,
        ...(format === undefined ? {} : { format: numberFormatFromJson(format, fail) }),
        ...(x === undefined ? {} : { x: x as Array<number | null> }),
        ...(xFormat === undefined ? {} : { xFormat: numberFormatFromJson(xFormat, fail) }),
        ...(sizes === undefined ? {} : { sizes: sizes as Array<number | null> }),
      };
    }),
    ...(dates === undefined ? {} : { dates: dates as Array<number | null> }),
    ...(dateFormat === undefined ? {} : { dateFormat: numberFormatFromJson(dateFormat, fail) }),
  };
}

/** A chart's settings as read (ranges and types are checked with the object: `chartSpecValid`). */
export function chartFromJson(value: unknown, fail: Fail): ChartSpec {
  const entry = object(value, fail);
  const spec = { type: typeFromJson(entry, fail) } as ChartSpec;
  if (entry.source !== undefined) spec.source = sourceFromJson(entry.source, fail);
  if (entry.series !== undefined) spec.series = seriesFromJson(entry.series, fail);
  // Other releases need it, so a file without it is not one the app wrote.
  if (entry.data !== undefined || spec.series) spec.data = dataFromJson(entry.data, fail);
  for (const key of PLAIN_KEYS) {
    if (entry[key] !== undefined) {
      (spec as unknown as Record<string, unknown>)[key] = entry[key];
    }
  }
  for (const key of NESTED_KEYS) {
    if (entry[key] !== undefined) {
      spec[key] = settingsFromJson(entry[key], key === 'labels' ? LABEL_KEYS : AXIS_KEYS, fail);
    }
  }
  if (entry.lines !== undefined) spec.lines = linesFromJson(entry.lines, fail);
  if (entry.fills !== undefined) {
    spec.fills = listFromJson(entry.fills, (own) => fillFromJson(own, fail), fail);
  }
  for (const key of FILL_KEYS) {
    if (entry[key] !== undefined) spec[key] = fillFromJson(entry[key], fail);
  }
  const settings = spec as unknown as Record<string, unknown>;
  for (const key of keysOf(GROUP_KEYS)) {
    if (entry[key] !== undefined) settings[key] = plainFromJson(entry[key], GROUP_KEYS[key], fail);
  }
  for (const key of keysOf(EACH_KEYS)) {
    if (entry[key] !== undefined) settings[key] = eachFromJson(entry[key], EACH_KEYS[key], fail);
  }
  const legend = legendFromJson(entry, fail);
  if (legend !== undefined) spec.legend = legend;
  return spec;
}

/** The type: the variant of one that this release has, or else the one all releases have. */
function typeFromJson({ type, variant }: { [key: string]: unknown }, fail: Fail): ChartType {
  const isVariant = VARIANTS.some(([own]) => own === type);
  if (isVariant || (variant !== undefined && typeof variant !== 'string')) {
    return fail();
  }
  const [own] = VARIANTS.find(([, shownAs, name]) => shownAs === type && name === variant) ?? [type];
  return own as ChartType;
}

/** The place of the legend: one all releases have, or another together with the one they show it at. */
function legendFromJson({ legend, legendAt }: { [key: string]: unknown }, fail: Fail): ChartSpec['legend'] {
  if (legendAt === undefined) {
    return LEGENDS_AT.some(([own]) => own === legend) ? fail() : (legend as ChartSpec['legend']);
  }
  const [own] = LEGENDS_AT.find(([place, shownAt]) => place === legendAt && shownAt === legend) ?? fail();
  return own;
}

/** Fails the file when a chart shows a worksheet it does not hold, or cells outside it. */
export function checkChartSources(
  sheets: ReadonlyArray<{
    id: string;
    kind?: string;
    rowCount: number;
    columnCount: number;
    objects?: readonly SheetObject[];
  }>,
  fail: Fail,
): void {
  const byId = new Map(sheets.map((sheet) => [sheet.id, sheet]));
  const isLost = (source: ChartSource): boolean => {
    const target = byId.get(source.sheetId);
    const isGrid = target !== undefined && (target.kind ?? 'grid') === 'grid';
    return !isGrid || !chartSourceFits(source, target.rowCount, target.columnCount);
  };
  const charts = sheets.flatMap((sheet) => (sheet.objects ?? []).flatMap(({ chart }) => chart ?? []));
  if (charts.flatMap(sourcesOf).some(isLost)) {
    fail();
  }
}
