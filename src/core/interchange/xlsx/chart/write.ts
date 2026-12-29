// SPDX-License-Identifier: MIT
/** A chart as a chart part, as `read.ts` reads it back: each series names its own cells. */
import {
  categoryOf,
  cellsShown,
  type ChartCell,
  chartCell,
  type ChartCells,
  chartData,
  type ChartSheet,
  isStripHidden,
} from '../../../workbook/chart/data';
import {
  chartColor,
  clearness,
  type ChartData,
  type ChartSeries,
  type ChartSource,
  type ChartSpec,
  type ChartType,
  colorsCategories,
  fillOf,
  hasDates,
  hasExtras,
  hasLegend,
  hasPlaces,
  isDeep,
  isFilled,
  hasShares,
  isRound,
  isSource,
  hasOppositeValues,
  hasTable,
  labelAt,
  labelLookOf,
  labelPartsIn,
  labelPartsOf,
  labelPlaceOf,
  legendCount,
  overlapOf,
  MAX_CHART_SERIES,
  paintOf,
  reachesEdges,
  seriesOn,
  seriesType,
  stackOf,
  valueAxisOf,
} from '../../../workbook/sheet/charts';
import type { ChartAxis, LabelPart } from '../../../workbook/chart/axes';
import { dateUnitOf } from '../../../workbook/chart/dates';
import { lineOf } from '../../../workbook/chart/lines';
import type { ChartCard, ChartTable } from '../../../workbook/chart/looks';
import type { DrawnFill } from '../../../workbook/shape/fills';
import type { NumberFormat } from '../../../workbook/cell/style';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import { cellCount } from '../area';
import { drawnFillXml, solidXml as solid } from '../drawn-fill';
import { takeApart } from '../raw-xml';
import { errorsXml, linksXml, trendsXml } from './extras';
import { lineXml, smoothXml } from './lines';
import { TABLE_FLAGS, USUAL_GAP, USUAL_HOLE } from './looks';
import { axisFormat, codeOf, impliedPlace, LABEL_FLAGS, labelFormat, PLACES, UNIT_NAMES } from './numbers';
import { GROUPINGS, LEGEND_PLACES } from './read';
import { POINT_PARTS, SIZES } from './layout';
import { absoluteArea } from '../sheet/frame';
import { CHART_NS, DRAWING_NS, escapeXml, tag } from '../xml';
import { headingSize, textSize, titleSize } from './texts';

/** The cells of one series, as references; null where it has none. */
interface SeriesCells {
  name: string | null;
  categories: string | null;
  values: string | null;
  /** How many cells the values are that the chart shows, of which the app shows the first. */
  count: number;
  /** The same of the categories. */
  names: number;
  /** The cells of the sizes of bubbles. */
  sizes: string | null;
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
  /** The cells of `source` as text, or null when the file does not have them. */
  reference(source: ChartSource): string | null;
  /** Whether the values of the cells are left out. */
  bare: boolean;
}

export const val = (name: string, value: string | number | boolean): string =>
  tag(`c:${name}`, { val: value === false ? '0' : value });

/**
 * The chart part, or null when the chart has no data to show.
 * `sheetName` gives a worksheet's name in the file, by its id. One that is
 * `bare` names the cells without their values, to see which these are.
 */
export function chartXml<S extends ChartSheet>(
  book: ChartCells<S>,
  spec: ChartSpec,
  sheetName: (id: string) => string | null,
  bare = false,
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
    reference: (source) => {
      const sheet = sheetName(source.sheetId);
      return sheet === null ? null : absoluteArea(sheet, source);
    },
    bare,
  });
  const names = legendCount(spec, data.series.length, data.categories.length);
  const legend = hasLegend(spec, names) ? legendXml(spec) : '';
  return (
    `<c:chartSpace xmlns:c="${CHART_NS}" xmlns:a="${DRAWING_NS}"><c:roundedCorners val="0"/><c:chart>` +
    (spec.title ? titleXml(spec.title, headingSize(spec)) : '') +
    val('autoTitleDeleted', !spec.title) +
    (isDeep(spec, data.series.length) ? viewXml(spec) : '') +
    `<c:plotArea><c:layout/>${plot}${tableXml(spec)}${plotLook(spec)}</c:plotArea>${legend}` +
    `${val('plotVisOnly', spec.shownOnly === true)}${val('dispBlanksAs', spec.blanks ?? 'gap')}</c:chart>` +
    takeApart(spaceXml(spec))
      .children.map(({ xml }) => xml)
      .join('') +
    '</c:chartSpace>'
  );
}

/** What is behind the marks. */
function plotLook({ card, plotFill }: ChartSpec): string {
  const own = paintXml(card?.plot, plotFill);
  return own === '' ? '' : `<c:spPr>${own}</c:spPr>`;
}

/** The values as a table below the plot. */
export const tableXml = (spec: ChartSpec): string =>
  spec.table && hasTable(spec)
    ? `<c:dTable>${Object.entries(TABLE_FLAGS)
        .map(([key, name]) => val(name, spec.table![key as keyof ChartTable] === true))
        .join('')}</c:dTable>`
    : '';

/** The looks of a whole chart, in an element that has nothing else: its card, and all of its texts. */
export function spaceXml(spec: ChartSpec): string {
  const { fill, line } = spec.card ?? {};
  const card =
    fill || spec.cardFill || line
      ? `<c:spPr>${paintXml(fill, spec.cardFill)}${line ? `<a:ln w="9525">${paintXml(line)}</a:ln>` : ''}</c:spPr>`
      : '';
  return `<c:chartSpace>${card}${textsXml(textSize(spec), spec.card)}</c:chartSpace>`;
}

/** How texts look that are written somewhere else. */
export const textsXml = (size: number, { ink, font }: ChartCard = {}): string =>
  `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}">${ink ? solid(ink) : ''}` +
  (font ? tag('a:latin', { typeface: font }) + tag('a:ea', { typeface: font }) : '') +
  '</a:defRPr></a:pPr><a:endParaRPr/></a:p></c:txPr>';

/** What something is filled with: a color, or `fill` in place of it, nothing, or as usual when both are left out. */
const paintXml = (color: string | undefined, fill?: DrawnFill): string =>
  color === undefined && fill === undefined ? '' : drawnFillXml(color ?? '#ffffff', fill);

/** How far a pie with depth is turned. */
export const rotationXml = ({ slices }: ChartSpec): string => val('rotY', Math.round(slices?.start ?? 0));

/** From where bodies are looked at. */
const viewXml = (spec: ChartSpec): string =>
  spec.type === 'pie'
    ? `<c:view3D>${val('rotX', 30)}${rotationXml(spec)}${val('rAngAx', false)}</c:view3D>`
    : `<c:view3D>${val('rotX', 15)}${val('rotY', 20)}${val('rAngAx', true)}</c:view3D>`;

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
      ? blockCells(spec, data).map(({ name, categories, values, sizes }) => ({
          name: reference(name),
          sizes: reference(sizes),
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
  return spec.series.map(({ name, categories, values, sizes }) => ({
    name: reference(name),
    sizes: reference(sizes),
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
): Array<Record<'name' | 'categories' | 'sizes', ChartSource | null> & { values: ChartSource }> {
  const { sheetId, top, left, bottom, right } = spec.source!;
  const inRows = spec.seriesInRows === true;
  // Along a series: its name, then its values. Across: the categories, then each series.
  const across = (inRows ? bottom - top : right - left) + 1;
  const along = inRows ? right - left : bottom - top;
  const named = data.series.some((s) => s.name !== null) ? 1 : 0;
  // Bubbles have a column for their sizes after that of the values.
  const each = spec.type === 'bubble' ? 2 : 1;
  const labelled =
    (hasPlaces(spec.type) && across > 1) ||
    across - data.series.length === 1 ||
    (across > data.series.length && data.categories[0] !== '1');
  const area = ([from, to]: readonly [number, number], at: number): ChartSource =>
    inRows
      ? { sheetId, top: top + at, bottom: top + at, left: left + from, right: left + to }
      : { sheetId, top: top + from, bottom: top + to, left: left + at, right: left + at };
  const points: readonly [number, number] = [named, along];
  return data.series.map((_, i) => {
    const at = i * each + (labelled ? 1 : 0);
    return {
      name: named ? area([0, 0], at) : null,
      categories: labelled ? area(points, 0) : null,
      values: area(points, at),
      sizes: each > 1 && at + 1 < across ? area(points, at + 1) : null,
    };
  });
}

function seriesXml({ spec, data, cells: all, language, reference, bare }: Chart, i: number): string {
  const { name, values, format, sizes, off = [] } = data.series[i];
  const type = seriesType(spec, i);
  const cells = all[i] as SeriesCells | undefined;
  const formula = (own: string): string => `<c:f>${escapeXml(own)}</c:f>`;
  const count = cells?.count ?? values.length;
  const pointsXml = (items: ReadonlyArray<string | number | null>): string =>
    bare
      ? ''
      : items.map((item, n) => (item === null ? '' : `<c:pt idx="${n}"><c:v>${item}</c:v></c:pt>`)).join('');
  const strings = (items: readonly string[], all = items.length): string =>
    val('ptCount', all) + pointsXml(items.map(escapeXml));
  const numbersXml = (own: StoredNumbers, all: number): string =>
    `<c:formatCode>${escapeXml(codeOf(own.format, language))}</c:formatCode>${val('ptCount', all)}` +
    pointsXml(own.values);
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
  const isPoints = hasPlaces(type);
  const kept = isPoints ? keptPlaces(spec, data, i) : categories;
  const cat = cells?.categories
    ? Array.isArray(cells.stored)
      ? `<c:strRef>${formula(cells.categories)}<c:strCache>${strings(cells.stored, cells.names)}</c:strCache></c:strRef>`
      : `<c:numRef>${formula(cells.categories)}<c:numCache>${numbersXml(cells.stored, cells.names)}</c:numCache></c:numRef>`
    : isNumbered || kept.length === 0
      ? ''
      : isTexts(kept)
        ? `<c:strLit>${strings(kept)}</c:strLit>`
        : `<c:numLit>${numbersXml({ values: kept, format: data.series[i].xFormat }, kept.length)}</c:numLit>`;
  const isLined = type === 'scatter' || type === 'line';
  const part = (own: 'cat' | 'val', xml: string): string =>
    `<c:${isPoints ? POINT_PARTS[own] : own}>${xml}</c:${isPoints ? POINT_PARTS[own] : own}>`;
  const value = cells?.values
    ? `<c:numRef>${formula(cells.values)}<c:numCache>${numbers}</c:numCache></c:numRef>`
    : `<c:numLit>${numbers}</c:numLit>`;
  const isExtra = hasExtras(spec, data.series.length, i);
  const extras = isExtra ? [...trendsXml(spec, i), ...errorsXml(spec, i, off, reference)].join('') : '';
  const sizesXml = (): string => {
    const stored = numbersXml({ values: sizes ?? values.map(() => 1) }, values.length);
    return cells?.sizes
      ? `<c:numRef>${formula(cells.sizes)}<c:numCache>${stored}</c:numCache></c:numRef>`
      : `<c:numLit>${stored}</c:numLit>`;
  };
  const size = type === 'bubble' ? sizesXml() : '';
  return (
    `<c:ser>${val('idx', i)}${val('order', i)}${tx}${seriesLook(spec, i, data)}${labelsXml(spec, data.series.length, i, language)}` +
    `${extras}${cat === '' ? '' : part('cat', cat)}${part('val', value)}` +
    `${size === '' ? '' : `<c:${SIZES}>${size}</c:${SIZES}>${val('bubble3D', false)}`}` +
    `${isLined ? smoothXml(lineOf(spec, i)) : ''}</c:ser>`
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

/** What the series number `i` is filled with, or a value of it: `color` (`none`: nothing), or `fill` in place of it. */
export const fillXml = (spec: ChartSpec, i: number, color: string, fill?: DrawnFill): string =>
  drawnFillXml(color, fill, clearness(spec, seriesType(spec, i)));

/** The colors of the series number `i`, or those of its slices, one for each category. */
function seriesLook(spec: ChartSpec, i: number, { series, categories }: ChartData): string {
  const color = solid(chartColor(spec, i));
  const fill = fillXml(spec, i, paintOf(spec, series.length, i), fillOf(spec, i));
  const type = seriesType(spec, i);
  if (colorsCategories(spec, series.length)) {
    // The colors of slices that are not there now are for those that come with more cells.
    const slices = Math.max(categories.length, Math.min(spec.colors?.length ?? 0, MAX_CHART_SERIES));
    const own = isRound(type) ? '' : `<c:spPr>${color}</c:spPr>${val('invertIfNegative', false)}`;
    return own + Array.from({ length: slices }, (_, n) => sliceXml(spec, n)).join('');
  }
  const points = pointsXml(spec, i);
  switch (type) {
    case 'line':
    case 'scatter':
      return lineXml(lineOf(spec, i), color) + points;
    case 'radar':
      return (isFilled(spec) ? `<c:spPr>${fill}</c:spPr>` : lineXml(lineOf(spec, i), color)) + points;
    case 'area':
      return `<c:spPr>${fill}</c:spPr>${points}`;
    default:
      return `<c:spPr>${fill}</c:spPr>${val('invertIfNegative', false)}${points}`;
  }
}

/** The slice, or bar, number `n` in its color. */
function sliceXml(spec: ChartSpec, n: number): string {
  const apart = isRound(spec.type) ? (spec.slices?.apart?.[n] ?? 0) : 0;
  const isPainted = !spec.unpainted?.includes(n);
  const line = isPainted && isRound(spec.type) ? `<a:ln w="9525">${solid('#ffffff')}</a:ln>` : '';
  return (
    `<c:dPt>${val('idx', n)}${isRound(spec.type) ? '' : val('invertIfNegative', false)}${val('bubble3D', false)}` +
    `${apart > 0 ? val('explosion', Math.round(apart)) : ''}` +
    `<c:spPr>${drawnFillXml(isPainted ? chartColor(spec, n) : 'none', fillOf(spec, n))}${line}</c:spPr></c:dPt>`
  );
}

/** The values of the series number `i` that have a color of their own. */
const pointsXml = (spec: ChartSpec, i: number): string =>
  (spec.points?.[i] ?? [])
    .flatMap(({ at, color, fill }) => (color === undefined ? [] : [pointXml(spec, i, at, color, fill)]))
    .join('');

function pointXml(spec: ChartSpec, i: number, at: number, color: string, fill?: DrawnFill): string {
  const type = seriesType(spec, i);
  if (type === 'line' || type === 'scatter' || (type === 'radar' && !isFilled(spec))) {
    // A value without a mark has its part of the line in its color.
    const look = lineOf(spec, i);
    const [, line = '', marker = ''] = /^(.*)(<c:marker>.*)$/.exec(lineXml(look, solid(color))) ?? [];
    return `<c:dPt>${val('idx', at)}${marker}${val('bubble3D', false)}${look.marker === 'none' ? line : ''}</c:dPt>`;
  }
  const inverted = type === 'area' || type === 'radar' ? '' : val('invertIfNegative', false);
  return `<c:dPt>${val('idx', at)}${inverted}${val('bubble3D', false)}<c:spPr>${fillXml(spec, i, color, fill)}</c:spPr></c:dPt>`;
}

const LABEL_NAMES = [
  'showLegendKey',
  'showVal',
  'showCatName',
  'showSerName',
  'showPercent',
  'showBubbleSize',
];

/** What labels say, where they are, and how their numbers are written. */
function labelXml(
  spec: ChartSpec,
  i: number,
  parts: readonly LabelPart[],
  isBody: boolean,
  language: DisplayLanguageId,
): string {
  const type = seriesType(spec, i);
  const place = labelPlaceOf(spec, i);
  const isImplied = place === impliedPlace(type, stackOf(spec, type) !== undefined);
  // Bodies have their labels in one place only.
  const at = place && !isImplied && !(isBody && type !== 'pie') ? val('dLblPos', PLACES[place]) : '';
  const shown = parts.map((part) => LABEL_FLAGS[part]);
  return (
    (parts.length > 0 ? labelFormat(labelLookOf(spec, i), parts, language) : '') +
    at +
    LABEL_NAMES.map((name) => val(name, shown.includes(name))).join('')
  );
}

/** The labels at the values of the series number `i`. */
export function labelsXml(spec: ChartSpec, count: number, i: number, language: DisplayLanguageId): string {
  const parts = labelPartsOf(spec, i);
  const isBody = isDeep(spec, count);
  const own = (spec.points?.[i] ?? []).flatMap(({ at, label }) => {
    if (label === undefined) {
      return [];
    }
    const said = labelAt(spec, i, at);
    const text =
      typeof said === 'string'
        ? `<c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${escapeXml(said)}</a:t></a:r></a:p></c:rich></c:tx>`
        : '';
    const shown = typeof said === 'string' ? labelPartsIn(spec, i) : said;
    return [
      `<c:dLbl>${val('idx', at)}` +
        `${label === false ? val('delete', true) : text + labelXml(spec, i, shown, isBody, language)}</c:dLbl>`,
    ];
  });
  return parts.length === 0 && own.length === 0
    ? ''
    : `<c:dLbls>${own.join('')}${labelXml(spec, i, parts, isBody, language)}</c:dLbls>`;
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

export const legendXml = ({ legend, unlisted = [] }: ChartSpec): string =>
  legend === 'none'
    ? ''
    : `<c:legend>${val('legendPos', legendPlace(legend))}` +
      unlisted.map((n) => `<c:legendEntry>${val('idx', n)}${val('delete', true)}</c:legendEntry>`).join('') +
      `${val('overlay', false)}</c:legend>`;

function roundXml(chart: Chart): string {
  const series = chart.data.series.map((_, i) => seriesXml(chart, i)).join('');
  const { type, depth, slices = {} } = chart.spec;
  const own = `${val('varyColors', true)}${series}`;
  if (type === 'pie' && depth) {
    return `<c:pie3DChart>${own}</c:pie3DChart>`;
  }
  const start = val('firstSliceAng', Math.round(slices.start ?? 0));
  return type === 'pie'
    ? `<c:pieChart>${own}${start}</c:pieChart>`
    : `<c:doughnutChart>${own}${start}${val('holeSize', Math.round(slices.hole ?? USUAL_HOLE))}</c:doughnutChart>`;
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

/** How much the bars of `type` lie on each other, when they do. */
export function overlapXml(spec: ChartSpec, type: ChartType): string {
  const overlap = Math.round(overlapOf(spec, type));
  return overlap === 0 ? '' : val('overlap', overlap);
}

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
  val('crossBetween', hasPlaces(spec.type) || reachesEdges(spec, count) ? 'midCat' : 'between');

/** The types of the plots of one value axis, those drawn over the others last. */
const PLOT_TYPES: readonly ChartType[] = [
  ...(['area', 'bar', 'horizontalBar', 'line', 'scatter', 'bubble', 'radar'] as const),
];

function plotXml(
  spec: ChartSpec,
  type: ChartType,
  series: string,
  count: number,
  axes: (typeof AXES)[number],
): string {
  const stacked = stackOf(spec, type);
  const isVaried = colorsCategories(spec, count);
  const own = `${grouping(type, stacked)}${val('varyColors', isVaried)}${series}`;
  const { dropLines, hiLowLines, upDownBars } = linksXml(spec, type);
  const links = [dropLines, hiLowLines, upDownBars].join('');
  const ids = val('axId', axes.categories) + val('axId', axes.values);
  switch (type) {
    case 'line':
      return `<c:lineChart>${own}${links}${val('marker', true)}${ids}</c:lineChart>`;
    case 'area':
      return `<c:areaChart>${own}${links}${ids}</c:areaChart>`;
    case 'radar':
      return `<c:radarChart>${val('radarStyle', spec.filled ? 'filled' : 'marker')}${val('varyColors', false)}${series}${ids}</c:radarChart>`;
    case 'bubble':
      return (
        `<c:bubbleChart>${val('varyColors', false)}${series}${val('bubbleScale', Math.round(spec.bubbles?.scale ?? 100))}` +
        `${val('showNegBubbles', false)}${val('sizeRepresents', spec.bubbles?.byWidth ? 'w' : 'area')}${ids}</c:bubbleChart>`
      );
    case 'scatter':
      return `<c:scatterChart>${val('scatterStyle', 'lineMarker')}${val('varyColors', false)}${series}${ids}</c:scatterChart>`;
    default: {
      const width = val('gapWidth', Math.round(spec.bars?.gap ?? USUAL_GAP));
      if (isDeep(spec, count)) {
        return `<c:bar3DChart>${barDirection(spec)}${own}${width}${val('shape', 'box')}${ids}${val('axId', 0)}</c:bar3DChart>`;
      }
      return `<c:barChart>${barDirection(spec)}${own}${width}${overlapXml(spec, type)}${ids}</c:barChart>`;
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
      return plotXml(spec, type, own.map((i) => seriesXml(chart, i)).join(''), count, axes);
    });
  });
  const hasSecond = seriesOn(spec, count, true).length > 0;
  return plots.join('') + axisPair(chart, false) + (hasSecond ? axisPair(chart, true) : '');
}

/** The lines across the plot. */
export const GRID_LINES = `<c:majorGridlines><c:spPr><a:ln w="9525">${solid('#e6e6e6')}</a:ln></c:spPr></c:majorGridlines>`;

export const MINOR_LINES = `<c:minorGridlines><c:spPr><a:ln w="6350">${solid('#f2f2f2')}</a:ln></c:spPr></c:minorGridlines>`;

/** The lines across the plot at the values of `axis`, those between them included. */
const linesXml = ({ noLines, minorLines }: ChartAxis = {}): string =>
  (noLines ? '' : GRID_LINES) + (minorLines ? MINOR_LINES : '');

/** The number that the numbers of an axis are written as so many of. */
export function unitXml({ unit }: ChartAxis = {}): string {
  if (unit === undefined) {
    return '';
  }
  const [name] = Object.entries(UNIT_NAMES).find(([, own]) => own === unit) ?? [];
  return `<c:dispUnits>${name ? val('builtInUnit', name) : val('custUnit', unit)}<c:dispUnitsLbl/></c:dispUnits>`;
}

/** Whether the values stand where the categories end, which is at the left or below when these run backwards. */
export const crossesAtEnd = (spec: ChartSpec, count: number): boolean =>
  (directionOf(spec) === 'maxMin') !== hasOppositeValues(spec, count);

/** Where along the values the lower axis has its names, which is below the plot unless they are to be on top. */
export const namesPlace = ({ xAxis, yAxis }: ChartSpec): 'low' | 'high' =>
  (yAxis?.reverse === true) === (xAxis?.opposite === true) ? 'low' : 'high';

/** The axes of the chart, or its second ones, whose categories are not shown again. */
function axisPair({ spec, data, cells, language }: Chart, isSecond: boolean): string {
  const { categories, values } = AXES[isSecond ? 1 : 0];
  const count = data.series.length;
  const own = valueAxisOf(spec, isSecond);
  const { hidden } = own;
  const lies = spec.type === 'horizontalBar';
  const line = `<c:spPr><a:ln w="9525">${solid('#c8c8c8')}</a:ln></c:spPr>`;
  const start = (id: number, runs: string, isHidden: boolean, position: string): string =>
    `${val('axId', id)}<c:scaling>${runs}</c:scaling>${val('delete', isHidden)}${val('axPos', position)}`;
  const title = (text: string | undefined): string => (text ? titleXml(text, titleSize(spec)) : '');
  const end = (other: number, labels: string, crosses: string): string =>
    `${val('majorTickMark', 'none')}${val('minorTickMark', 'none')}` +
    `${val('tickLblPos', labels)}${line}${val('crossAx', other)}${val('crosses', crosses)}`;
  // The second values are at the other side.
  const crosses = crossesAtEnd(spec, count) === isSecond ? 'autoZero' : 'max';
  const valueAxis = (): string =>
    `<c:valAx>${start(values, scalingXml(own.reverse ? 'maxMin' : 'minMax', own), hidden === true, lies ? 'b' : isSecond ? 'r' : 'l')}` +
    (isSecond ? '' : linesXml(own)) +
    title(isSecond ? spec.y2Title : spec.yTitle) +
    `${valueFormat(spec, count, isSecond, language, data)}${end(categories, 'nextTo', crosses)}` +
    `${crossBetween(spec, count)}${stepXml(own)}${unitXml(own)}</c:valAx>`;
  const isNameless = isSecond || spec.xAxis?.hidden === true;
  const below = namesPlace(spec);
  const numbers = cells.flatMap(({ stored }) => (Array.isArray(stored) ? [] : [stored]));
  const linked = numbers[0]?.format ?? data.series[0]?.xFormat;
  if (hasPlaces(spec.type)) {
    // Both axes of points show numbers. The second lower one, which is not shown, runs like the first.
    return (
      `<c:valAx>${start(categories, scalingXml(directionOf(spec), spec.xAxis), isNameless, 'b')}` +
      (isSecond ? '' : linesXml(spec.xAxis)) +
      title(isSecond ? undefined : spec.xTitle) +
      `${namesFormat(spec, language, linked)}${end(values, below, 'autoZero')}` +
      `${crossBetween(spec, count)}${stepXml(spec.xAxis)}${unitXml(spec.xAxis)}</c:valAx>${valueAxis()}`
    );
  }
  const hasLines = spec.xAxis?.lines || spec.type === 'radar';
  const name = hasDates(spec) ? 'dateAx' : 'catAx';
  return (
    `<c:${name}>${start(categories, val('orientation', directionOf(spec)), isNameless, lies ? 'l' : 'b')}` +
    (hasLines && !isSecond ? GRID_LINES : '') +
    title(isSecond ? undefined : spec.xTitle) +
    `${namesFormat(spec, language, linked)}${end(values, below, 'autoZero')}` +
    `${val('auto', false)}${name === 'catAx' ? val('lblAlgn', 'ctr') : ''}${val('lblOffset', 100)}` +
    `${name === 'dateAx' ? val('baseTimeUnit', dateUnitOf(data.dates ?? [])) : ''}</c:${name}>${valueAxis()}`
  );
}

/** Which way an axis runs, from where to where, and whether evenly. */
const scalingXml = (direction: string, axis: ChartAxis = {}): string =>
  (axis.log === undefined ? '' : val('logBase', axis.log)) + val('orientation', direction) + limitsXml(axis);

const limitsXml = ({ min, max }: ChartAxis = {}): string =>
  (max === undefined ? '' : val('max', max)) + (min === undefined ? '' : val('min', min));

const stepXml = ({ step }: ChartAxis = {}): string => (step === undefined ? '' : val('majorUnit', step));
