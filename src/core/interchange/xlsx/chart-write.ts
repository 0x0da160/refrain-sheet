// SPDX-License-Identifier: MIT
/** A chart as a chart part, as `chart-read.ts` reads it back: each series names its own cells. */
import {
  categoryOf,
  cellsShown,
  type ChartCell,
  chartCell,
  type ChartCells,
  chartColor,
  chartData,
  type ChartData,
  type ChartSeries,
  type ChartSheet,
  type ChartSource,
  type ChartSpec,
  type ChartType,
  hasShares,
  isRound,
  reachesEdges,
  isSource,
  isStripHidden,
  labelPartsOf,
  MAX_CHART_SERIES,
  seriesOn,
  seriesType,
  stackOf,
  valueAxisOf,
} from '../../workbook/sheet-charts';
import type { ChartAxis } from '../../workbook/chart-axes';
import { lineOf } from '../../workbook/chart-lines';
import type { NumberFormat } from '../../workbook/cell-style';
import type { DisplayLanguageId } from '../../workbook/display-language';
import { cellCount } from './area';
import { lineXml, smoothXml } from './chart-lines';
import { axisFormat, codeOf, LABEL_FLAGS, labelFormat } from './chart-numbers';
import { GROUPINGS, LEGEND_PLACES } from './chart-read';
import { POINT_PARTS } from './chart-layout';
import { absoluteArea } from './sheet-frame';
import { DRAWING_NS, escapeXml, tag } from './xml';

const CHART_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

/** The cells of one series, as references; null where it has none. */
interface SeriesCells {
  name: string | null;
  categories: string | null;
  values: string | null;
  /** How many cells the values are that the chart shows, of which the app shows the first. */
  count: number;
  /** The same of the categories. */
  names: number;
  /** What is in the cells of the categories: numbers or dates when all are, else texts. */
  stored: StoredNumbers | string[];
}

interface StoredNumbers {
  values: ReadonlyArray<number | null>;
  format?: NumberFormat;
}

/** A chart, what it shows, and where that is in the file. */
interface Chart {
  spec: ChartSpec;
  data: ChartData;
  cells: readonly SeriesCells[];
  language: DisplayLanguageId;
}

export const val = (name: string, value: string | number | boolean): string =>
  tag(`c:${name}`, { val: value === false ? '0' : value });

export const solid = (color: string): string =>
  `<a:solidFill>${tag('a:srgbClr', { val: color.slice(1).toUpperCase() })}</a:solidFill>`;

/**
 * The chart part, or null when the chart has no data to show.
 * `sheetName` gives a worksheet's name in the file, by its id.
 */
export function chartXml<S extends ChartSheet>(
  book: ChartCells<S>,
  spec: ChartSpec,
  sheetName: (id: string) => string | null,
): string | null {
  const data = chartData(book, spec);
  if (!data) {
    return null;
  }
  const cells = seriesCells(book, spec, data, sheetName);
  const plot = (isRound(spec.type) ? roundXml : axesXml)({
    spec,
    data,
    cells,
    language: book.displayLanguage,
  });
  const entries = isRound(spec.type) ? data.categories.length : data.series.length;
  const legend = entries < 2 ? '' : legendXml(spec.legend);
  return (
    `<c:chartSpace xmlns:c="${CHART_NS}" xmlns:a="${DRAWING_NS}"><c:roundedCorners val="0"/><c:chart>` +
    (spec.title ? titleXml(spec.title, 1200) : '') +
    val('autoTitleDeleted', !spec.title) +
    `<c:plotArea><c:layout/>${plot}</c:plotArea>${legend}` +
    `${val('plotVisOnly', spec.shownOnly === true)}${val('dispBlanksAs', 'gap')}</c:chart></c:chartSpace>`
  );
}

/** Where each series has its name, categories and values. */
function seriesCells<S extends ChartSheet>(
  book: ChartCells<S>,
  spec: ChartSpec,
  data: ChartData,
  sheetName: (id: string) => string | null,
): SeriesCells[] {
  const reference = (own: unknown): string | null => {
    const sheet = isSource(own) ? sheetName(own.sheetId) : null;
    return sheet === null ? null : absoluteArea(sheet, own as ChartSource);
  };
  const lines = new Map<string, readonly number[]>();
  const countOf = (own: ChartSource | readonly unknown[]): number =>
    !isSource(own) ? own.length : spec.shownOnly ? cellsShown(book, own, spec, lines).length : cellCount(own);
  const valuesIn = (own: ChartSource | readonly unknown[]): number =>
    isSource(own) && isStripHidden(book, own, spec) ? 0 : countOf(own);
  // Most series have the same categories.
  const known = new Map<string, SeriesCells['stored']>();
  const storedIn = (own: unknown): SeriesCells['stored'] => {
    const at = reference(own);
    if (at !== null && !known.has(at)) {
      const { sheetId } = own as ChartSource;
      const cells = cellsShown(book, own as ChartSource, spec, lines).slice(0, data.categories.length);
      const sheet = book.sheetById(sheetId);
      known.set(
        at,
        storedAs(
          book,
          spec,
          cells.map(([row, col]) => chartCell(book, sheet, row, col)),
        ),
      );
    }
    return at === null ? [] : known.get(at)!;
  };
  if (!spec.series) {
    return spec.source && sheetName(spec.source.sheetId) !== null
      ? blockCells(spec, data).map(({ name, categories, values }) => ({
          name: reference(name),
          categories: reference(categories),
          values: reference(values),
          count: valuesIn(values),
          names: countOf(values),
          stored: storedIn(categories),
        }))
      : [];
  }
  // The names of the categories are those of the first series that has some.
  const names = spec.series.find((own) => own.categories !== undefined)?.categories;
  return spec.series.map(({ name, categories, values }) => ({
    name: reference(name),
    categories: reference(categories ?? names),
    values: reference(values),
    count: valuesIn(values),
    names: countOf(categories ?? names ?? []),
    stored: storedIn(categories ?? names),
  }));
}

/** The numbers in `cells`, and how these are written; the texts they show when one of them is something else. */
function storedAs(
  book: { displayLanguage: DisplayLanguageId },
  spec: ChartSpec,
  cells: readonly ChartCell[],
): SeriesCells['stored'] {
  const first = cells.find(({ value }) => value.type === 'number');
  return first && cells.every(({ value }) => value.type === 'number' || value.type === 'empty')
    ? {
        values: cells.map(({ value }) => (value.type === 'number' ? value.value : null)),
        format: first.format,
      }
    : cells.map((cell) => categoryOf(cell, book, spec));
}

/** Where each series of a chart of one range has its cells, going by what `chartData` took for headings. */
function blockCells(
  spec: ChartSpec,
  data: ChartData,
): Array<Record<'name' | 'categories', ChartSource | null> & { values: ChartSource }> {
  const { sheetId, top, left, bottom, right } = spec.source!;
  const inRows = spec.seriesInRows === true;
  // Along a series: its name, then its values. Across: the categories, then each series.
  const across = (inRows ? bottom - top : right - left) + 1;
  const along = inRows ? right - left : bottom - top;
  const named = data.series.some((s) => s.name !== null) ? 1 : 0;
  const labelled =
    (spec.type === 'scatter' && across > 1) ||
    across - data.series.length === 1 ||
    (across > data.series.length && data.categories[0] !== '1');
  const area = ([from, to]: readonly [number, number], at: number): ChartSource =>
    inRows
      ? { sheetId, top: top + at, bottom: top + at, left: left + from, right: left + to }
      : { sheetId, top: top + from, bottom: top + to, left: left + at, right: left + at };
  const points: readonly [number, number] = [named, along];
  return data.series.map((_, i) => ({
    name: named ? area([0, 0], i + (labelled ? 1 : 0)) : null,
    categories: labelled ? area(points, 0) : null,
    values: area(points, i + (labelled ? 1 : 0)),
  }));
}

function seriesXml({ spec, data, cells: all, language }: Chart, i: number): string {
  const { name, values, format } = data.series[i];
  const cells = all[i] as SeriesCells | undefined;
  const formula = (own: string): string => `<c:f>${escapeXml(own)}</c:f>`;
  const count = cells?.count ?? values.length;
  const strings = (items: readonly string[], all = items.length): string =>
    val('ptCount', all) +
    items.map((item, n) => tag('c:pt', { idx: n }, `<c:v>${escapeXml(item)}</c:v>`)).join('');
  const numbersXml = (own: StoredNumbers, all: number): string =>
    `<c:formatCode>${escapeXml(codeOf(own.format, language))}</c:formatCode>${val('ptCount', all)}` +
    own.values.map((v, n) => (v === null ? '' : tag('c:pt', { idx: n }, `<c:v>${v}</c:v>`))).join('');
  const numbers = numbersXml({ values: values.slice(0, count), format }, count);
  const tx =
    name === null
      ? ''
      : cells?.name
        ? `<c:tx><c:strRef>${formula(cells.name)}<c:strCache>${strings([name])}</c:strCache></c:strRef></c:tx>`
        : `<c:tx><c:v>${escapeXml(name)}</c:v></c:tx>`;
  const { categories } = data;
  // Numbers in place of names are what a chart shows by itself.
  const isNumbered = spec.source !== undefined || (spec.series !== undefined && !spec.series.some(hasNames));
  const kept = seriesType(spec, i) === 'scatter' ? keptPlaces(spec, data, i) : categories;
  const cat = cells?.categories
    ? Array.isArray(cells.stored)
      ? `<c:strRef>${formula(cells.categories)}<c:strCache>${strings(cells.stored, cells.names)}</c:strCache></c:strRef>`
      : `<c:numRef>${formula(cells.categories)}<c:numCache>${numbersXml(cells.stored, cells.names)}</c:numCache></c:numRef>`
    : isNumbered || kept.length === 0
      ? ''
      : isTexts(kept)
        ? `<c:strLit>${strings(kept)}</c:strLit>`
        : `<c:numLit>${numbersXml({ values: kept, format: data.series[i].xFormat }, kept.length)}</c:numLit>`;
  const isPoints = seriesType(spec, i) === 'scatter';
  const isLined = isPoints || seriesType(spec, i) === 'line';
  const part = (own: 'cat' | 'val', xml: string): string =>
    `<c:${isPoints ? POINT_PARTS[own] : own}>${xml}</c:${isPoints ? POINT_PARTS[own] : own}>`;
  const value = cells?.values
    ? `<c:numRef>${formula(cells.values)}<c:numCache>${numbers}</c:numCache></c:numRef>`
    : `<c:numLit>${numbers}</c:numLit>`;
  return (
    `<c:ser>${val('idx', i)}${val('order', i)}${tx}${seriesLook(spec, i, categories.length)}${labelsXml(spec, i, language)}` +
    `${cat === '' ? '' : part('cat', cat)}${part('val', value)}${isLined ? smoothXml(lineOf(spec, i)) : ''}</c:ser>`
  );
}

const isTexts = (own: ReadonlyArray<string | number | null>): own is string[] => typeof own[0] === 'string';

/** Where the points of the series number `i` are that has no cells for this: the numbers, or the texts it has. */
function keptPlaces({ series }: ChartSpec, data: ChartData, i: number): string[] | Array<number | null> {
  const own = series?.[i].categories ?? series?.find(hasNames)?.categories;
  const isCounted =
    Array.isArray(own) && own.some((text) => text.trim() !== '' && !Number.isFinite(Number(text)));
  return isCounted ? own : (data.series[i].x ?? []);
}

const hasNames = ({ categories }: ChartSeries): boolean => categories !== undefined;

/** The colors of the series number `i`, or those of its slices, one for each category. */
function seriesLook(spec: ChartSpec, i: number, categories: number): string {
  const color = solid(chartColor(spec, i));
  if (isRound(spec.type)) {
    // The colors of slices that are not there now are for those that come with more cells.
    const slices = Math.max(categories, Math.min(spec.colors?.length ?? 0, MAX_CHART_SERIES));
    return Array.from(
      { length: slices },
      (_, n) =>
        `<c:dPt>${val('idx', n)}${val('bubble3D', false)}<c:spPr>${solid(chartColor(spec, n))}` +
        `<a:ln w="9525">${solid('#ffffff')}</a:ln></c:spPr></c:dPt>`,
    ).join('');
  }
  switch (seriesType(spec, i)) {
    case 'line':
    case 'scatter':
      return lineXml(lineOf(spec, i), color);
    case 'area':
      return `<c:spPr>${color}</c:spPr>`;
    default:
      return `<c:spPr>${color}</c:spPr>${val('invertIfNegative', false)}`;
  }
}

/** The labels at the values of the series number `i`. */
export function labelsXml(spec: ChartSpec, i: number, language: DisplayLanguageId): string {
  const parts = labelPartsOf(spec, i);
  if (parts.length === 0) {
    return '';
  }
  const shown = parts.map((part) => LABEL_FLAGS[part]);
  const flags = ['showLegendKey', 'showVal', 'showCatName', 'showSerName', 'showPercent', 'showBubbleSize'];
  return `<c:dLbls>${labelFormat(spec, parts, language)}${flags.map((name) => val(name, shown.includes(name))).join('')}</c:dLbls>`;
}

export function titleXml(text: string, size: number): string {
  return (
    `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}" b="0"/></a:pPr><a:r>` +
    `<a:rPr sz="${size}" b="0"/><a:t>${escapeXml(text)}</a:t></a:r></a:p></c:rich></c:tx>` +
    `${val('overlay', false)}</c:title>`
  );
}

/** Where the format has the legend that the app has at `legend`. */
export const legendPlace = (legend: Exclude<ChartSpec['legend'], 'none'>): string =>
  legend ? LEGEND_PLACES[legend] : 'r';

export const legendXml = (legend: ChartSpec['legend']): string =>
  legend === 'none'
    ? ''
    : `<c:legend>${val('legendPos', legendPlace(legend))}${val('overlay', false)}</c:legend>`;

function roundXml(chart: Chart): string {
  const series = chart.data.series.map((_, i) => seriesXml(chart, i)).join('');
  return chart.spec.type === 'pie'
    ? `<c:pieChart>${val('varyColors', true)}${series}${val('firstSliceAng', 0)}</c:pieChart>`
    : `<c:doughnutChart>${val('varyColors', true)}${series}${val('firstSliceAng', 0)}${val('holeSize', 55)}</c:doughnutChart>`;
}

/** Ids that connect a plot to its two axes, within one chart: those of the chart, and the second ones. */
const AXES = [
  { categories: 111111111, values: 222222222 },
  { categories: 333333333, values: 444444444 },
] as const;

/** The way the axis of the categories runs. Bars that lie begin at the top, which is backwards in the format. */
export const directionOf = ({ type, reverse }: ChartSpec): 'minMax' | 'maxMin' =>
  (reverse === true) === (type === 'horizontalBar') ? 'minMax' : 'maxMin';

export const barDirection = ({ type }: ChartSpec): string =>
  val('barDir', type === 'horizontalBar' ? 'bar' : 'col');

/** How the series of a type that has them `stacked` are together: on top of each other, or as the type has them. */
export const grouping = (type: ChartType, stacked: ChartSpec['stacked']): string =>
  val(
    'grouping',
    stacked ? GROUPINGS[stacked] : type === 'line' || type === 'area' ? 'standard' : 'clustered',
  );

/** Bars of one stack are not next to each other. */
export const STACKED_OVERLAP = val('overlap', 100);

/** The format of the numbers along a value axis of a chart of `count` series; `data` has that of the cells. */
export function valueFormat(
  spec: ChartSpec,
  count: number,
  isSecond: boolean,
  language: DisplayLanguageId,
  data?: ChartData,
): string {
  const series = seriesOn(spec, count, isSecond);
  const linked = data?.series[series[0]]?.format;
  return axisFormat(valueAxisOf(spec, isSecond), hasShares(spec, series), linked, language);
}

/** The format of the names along the axis of the categories, where these are numbers; `linked` is that of their cells. */
export const namesFormat = (
  { xAxis = {} }: ChartSpec,
  language: DisplayLanguageId,
  linked?: NumberFormat,
): string => axisFormat(xAxis, false, linked, language);

/** How the bars stand in their part of the axis: areas reach from one edge to the other, and points are not in parts. */
export const crossBetween = (spec: ChartSpec, count: number): string =>
  val('crossBetween', spec.type === 'scatter' || reachesEdges(spec, count) ? 'midCat' : 'between');

/** The types of the plots of one value axis, those drawn over the others last. */
const PLOT_TYPES: readonly ChartType[] = ['area', 'bar', 'horizontalBar', 'line', 'scatter'];

function plotXml(spec: ChartSpec, type: ChartType, series: string, axes: (typeof AXES)[number]): string {
  const stacked = stackOf(spec, type);
  const own = `${grouping(type, stacked)}${val('varyColors', false)}${series}`;
  const ids = val('axId', axes.categories) + val('axId', axes.values);
  switch (type) {
    case 'line':
      return `<c:lineChart>${own}${val('marker', true)}${ids}</c:lineChart>`;
    case 'area':
      return `<c:areaChart>${own}${ids}</c:areaChart>`;
    case 'scatter':
      return `<c:scatterChart>${val('scatterStyle', 'lineMarker')}${val('varyColors', false)}${series}${ids}</c:scatterChart>`;
    default: {
      const apart = val('gapWidth', 60) + (stacked ? STACKED_OVERLAP : '');
      return `<c:barChart>${barDirection(spec)}${own}${apart}${ids}</c:barChart>`;
    }
  }
}

function axesXml(chart: Chart): string {
  const { spec, data } = chart;
  const count = data.series.length;
  const plots = AXES.flatMap((axes, n) => {
    const known = seriesOn(spec, count, n > 0);
    // A chart without series has the plot for them.
    const types = PLOT_TYPES.filter((type) =>
      count === 0 ? n === 0 && type === spec.type : known.some((i) => seriesType(spec, i) === type),
    );
    return types.map((type) => {
      const own = known.filter((i) => seriesType(spec, i) === type);
      return plotXml(spec, type, own.map((i) => seriesXml(chart, i)).join(''), axes);
    });
  });
  const hasSecond = seriesOn(spec, count, true).length > 0;
  return plots.join('') + axisPair(chart, false) + (hasSecond ? axisPair(chart, true) : '');
}

/** The lines across the plot. */
export const GRID_LINES = `<c:majorGridlines><c:spPr><a:ln w="9525">${solid('#e6e6e6')}</a:ln></c:spPr></c:majorGridlines>`;

/** The axes of the chart, or its second ones, whose categories are not shown again. */
function axisPair({ spec, data, cells, language }: Chart, isSecond: boolean): string {
  const { categories, values } = AXES[isSecond ? 1 : 0];
  const count = data.series.length;
  const { hidden, noLines } = valueAxisOf(spec, isSecond);
  const lies = spec.type === 'horizontalBar';
  const line = `<c:spPr><a:ln w="9525">${solid('#c8c8c8')}</a:ln></c:spPr>`;
  const start = (own: number, runs: string, isHidden: boolean, position: string): string =>
    `${val('axId', own)}<c:scaling>${runs}</c:scaling>${val('delete', isHidden)}${val('axPos', position)}`;
  const title = (text: string | undefined): string => (text ? titleXml(text, 1000) : '');
  const end = (other: number, labels: string, crosses: string): string =>
    `${val('majorTickMark', 'none')}${val('minorTickMark', 'none')}` +
    `${val('tickLblPos', labels)}${line}${val('crossAx', other)}${val('crosses', crosses)}`;
  // The values stand at the left or below, which is where the categories end when they run backwards. The
  // second ones are at the other side.
  const crosses = (directionOf(spec) === 'minMax') !== isSecond ? 'autoZero' : 'max';
  const valueAxis = (): string =>
    `<c:valAx>${start(values, val('orientation', 'minMax') + limitsXml(valueAxisOf(spec, isSecond)), hidden === true, lies ? 'b' : isSecond ? 'r' : 'l')}` +
    (isSecond || noLines ? '' : GRID_LINES) +
    title(isSecond ? spec.y2Title : spec.yTitle) +
    `${valueFormat(spec, count, isSecond, language, data)}${end(categories, 'nextTo', crosses)}` +
    `${crossBetween(spec, count)}${stepXml(valueAxisOf(spec, isSecond))}</c:valAx>`;
  const isNameless = isSecond || spec.xAxis?.hidden === true;
  const numbers = cells.flatMap(({ stored }) => (Array.isArray(stored) ? [] : [stored]));
  const linked = numbers[0]?.format ?? data.series[0]?.xFormat;
  if (spec.type === 'scatter') {
    // Both axes of points show numbers. The second lower one, which is not shown, runs like the first.
    return (
      `<c:valAx>${start(categories, val('orientation', directionOf(spec)) + limitsXml(spec.xAxis), isNameless, 'b')}` +
      (isSecond || spec.xAxis?.noLines ? '' : GRID_LINES) +
      title(isSecond ? undefined : spec.xTitle) +
      `${namesFormat(spec, language, linked)}${end(values, 'low', 'autoZero')}` +
      `${crossBetween(spec, count)}${stepXml(spec.xAxis)}</c:valAx>${valueAxis()}`
    );
  }
  return (
    `<c:catAx>${start(categories, val('orientation', directionOf(spec)), isNameless, lies ? 'l' : 'b')}` +
    title(isSecond ? undefined : spec.xTitle) +
    `${namesFormat(spec, language, linked)}${end(values, 'low', 'autoZero')}` +
    `${val('auto', false)}${val('lblAlgn', 'ctr')}${val('lblOffset', 100)}</c:catAx>${valueAxis()}`
  );
}

const limitsXml = ({ min, max }: ChartAxis = {}): string =>
  (max === undefined ? '' : val('max', max)) + (min === undefined ? '' : val('min', min));

const stepXml = ({ step }: ChartAxis = {}): string => (step === undefined ? '' : val('majorUnit', step));
