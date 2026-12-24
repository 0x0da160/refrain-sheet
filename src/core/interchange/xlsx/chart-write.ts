// SPDX-License-Identifier: MIT
/** A chart as a chart part, as `chart-read.ts` reads it back: each series names its own cells. */
import {
  type ChartCells,
  chartColor,
  chartData,
  type ChartData,
  type ChartSeries,
  type ChartSource,
  type ChartSpec,
  type ChartType,
  reachesEdges,
  isRound,
  isSource,
  MAX_CHART_SERIES,
  seriesOn,
  seriesType,
  stackOf,
} from '../../workbook/sheet-charts';
import { cellCount } from './area';
import { GROUPINGS, LEGEND_PLACES } from './chart-read';
import { absoluteArea } from './sheet-frame';
import { DRAWING_NS, escapeXml, tag } from './xml';

const CHART_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

/** The cells of one series, as references; null where it has none. */
interface SeriesCells {
  name: string | null;
  categories: string | null;
  values: string | null;
  /** How many cells the values are, of which the app shows the first. */
  count: number;
  /** The same of the categories. */
  names: number;
}

export const val = (name: string, value: string | number | boolean): string =>
  tag(`c:${name}`, { val: value === false ? '0' : value });

export const solid = (color: string): string =>
  `<a:solidFill>${tag('a:srgbClr', { val: color.slice(1).toUpperCase() })}</a:solidFill>`;

/**
 * The chart part, or null when the chart has no data to show.
 * `sheetName` gives a worksheet's name in the file, by its id.
 */
export function chartXml<S>(
  book: ChartCells<S>,
  spec: ChartSpec,
  sheetName: (id: string) => string | null,
): string | null {
  const data = chartData(book, spec);
  if (!data) {
    return null;
  }
  const cells = seriesCells(spec, data, sheetName);
  const plot = isRound(spec.type) ? roundXml(spec, data, cells) : axesXml(spec, data, cells);
  const entries = isRound(spec.type) ? data.categories.length : data.series.length;
  const legend = entries < 2 ? '' : legendXml(spec.legend);
  return (
    `<c:chartSpace xmlns:c="${CHART_NS}" xmlns:a="${DRAWING_NS}"><c:roundedCorners val="0"/><c:chart>` +
    (spec.title ? titleXml(spec.title, 1200) : '') +
    val('autoTitleDeleted', !spec.title) +
    `<c:plotArea><c:layout/>${plot}</c:plotArea>${legend}` +
    `${val('plotVisOnly', false)}${val('dispBlanksAs', 'gap')}</c:chart></c:chartSpace>`
  );
}

/** Where each series has its name, categories and values. */
function seriesCells(
  spec: ChartSpec,
  data: ChartData,
  sheetName: (id: string) => string | null,
): SeriesCells[] {
  const reference = (own: unknown): string | null => {
    const sheet = isSource(own) ? sheetName(own.sheetId) : null;
    return sheet === null ? null : absoluteArea(sheet, own as ChartSource);
  };
  if (!spec.series) {
    return spec.source && sheetName(spec.source.sheetId) !== null
      ? blockCells(spec, data).map(({ name, categories, values, count }) => ({
          name: reference(name),
          categories: reference(categories),
          values: reference(values),
          count,
          names: count,
        }))
      : [];
  }
  // The names of the categories are those of the first series that has some.
  const names = spec.series.find((own) => own.categories !== undefined)?.categories;
  const countOf = (own: ChartSource | readonly unknown[]): number =>
    isSource(own) ? cellCount(own) : own.length;
  return spec.series.map(({ name, categories, values }) => ({
    name: reference(name),
    categories: reference(categories ?? names),
    values: reference(values),
    count: countOf(values),
    names: countOf(categories ?? names ?? []),
  }));
}

/** Where each series of a chart of one range has its cells, going by what `chartData` took for headings. */
function blockCells(
  spec: ChartSpec,
  data: ChartData,
): Array<Record<'name' | 'categories', ChartSource | null> & { values: ChartSource; count: number }> {
  const { sheetId, top, left, bottom, right } = spec.source!;
  const inRows = spec.seriesInRows === true;
  // Along a series: its name, then its values. Across: the categories, then each series.
  const across = (inRows ? bottom - top : right - left) + 1;
  const along = inRows ? right - left : bottom - top;
  const named = data.series.some((s) => s.name !== null) ? 1 : 0;
  const labelled =
    across - data.series.length === 1 || (across > data.series.length && data.categories[0] !== '1');
  const area = ([from, to]: readonly [number, number], at: number): ChartSource =>
    inRows
      ? { sheetId, top: top + at, bottom: top + at, left: left + from, right: left + to }
      : { sheetId, top: top + from, bottom: top + to, left: left + at, right: left + at };
  const points: readonly [number, number] = [named, along];
  return data.series.map((_, i) => ({
    name: named ? area([0, 0], i + (labelled ? 1 : 0)) : null,
    categories: labelled ? area(points, 0) : null,
    values: area(points, i + (labelled ? 1 : 0)),
    count: along - named + 1,
  }));
}

function seriesXml(spec: ChartSpec, data: ChartData, i: number, cells: SeriesCells | undefined): string {
  const { name, values } = data.series[i];
  const formula = (own: string): string => `<c:f>${escapeXml(own)}</c:f>`;
  const count = cells?.count ?? values.length;
  const strings = (items: readonly string[], all = items.length): string =>
    val('ptCount', all) +
    items.map((item, n) => tag('c:pt', { idx: n }, `<c:v>${escapeXml(item)}</c:v>`)).join('');
  const shown = values.slice(0, count);
  const numbers =
    val('ptCount', count) +
    shown.map((v, n) => (v === null ? '' : tag('c:pt', { idx: n }, `<c:v>${v}</c:v>`))).join('');
  const tx =
    name === null
      ? ''
      : cells?.name
        ? `<c:tx><c:strRef>${formula(cells.name)}<c:strCache>${strings([name])}</c:strCache></c:strRef></c:tx>`
        : `<c:tx><c:v>${escapeXml(name)}</c:v></c:tx>`;
  const { categories } = data;
  // Numbers in place of names are what a chart shows by itself.
  const isNumbered = spec.source !== undefined || (spec.series !== undefined && !spec.series.some(hasNames));
  const cat = cells?.categories
    ? `<c:cat><c:strRef>${formula(cells.categories)}<c:strCache>${strings(categories.slice(0, cells.names), cells.names)}</c:strCache></c:strRef></c:cat>`
    : isNumbered || categories.length === 0
      ? ''
      : `<c:cat><c:strLit>${strings(categories)}</c:strLit></c:cat>`;
  const value = cells?.values
    ? `<c:numRef>${formula(cells.values)}<c:numCache><c:formatCode>General</c:formatCode>${numbers}</c:numCache></c:numRef>`
    : `<c:numLit><c:formatCode>General</c:formatCode>${numbers}</c:numLit>`;
  return (
    `<c:ser>${val('idx', i)}${val('order', i)}${tx}${seriesLook(spec, i, categories.length)}${labels(spec)}` +
    `${cat}<c:val>${value}</c:val>${seriesType(spec, i) === 'line' ? val('smooth', false) : ''}</c:ser>`
  );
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
      return (
        `<c:spPr><a:ln w="19050" cap="rnd">${color}<a:round/></a:ln></c:spPr><c:marker>${val('symbol', 'circle')}${val('size', 6)}` +
        `<c:spPr>${color}<a:ln w="9525">${solid('#ffffff')}</a:ln></c:spPr></c:marker>`
      );
    case 'area':
      return `<c:spPr>${color}</c:spPr>`;
    default:
      return `<c:spPr>${color}</c:spPr>${val('invertIfNegative', false)}`;
  }
}

function labels(spec: ChartSpec): string {
  return spec.dataLabels
    ? `<c:dLbls>${['showLegendKey', 'showVal', 'showCatName', 'showSerName', 'showPercent', 'showBubbleSize']
        .map((name) => val(name, name === 'showVal'))
        .join('')}</c:dLbls>`
    : '';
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

function roundXml(spec: ChartSpec, data: ChartData, cells: readonly SeriesCells[]): string {
  const series = data.series.map((_, i) => seriesXml(spec, data, i, cells[i])).join('');
  return spec.type === 'pie'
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

/** The format of the numbers along the value axis that `series` go by. */
export const valueFormat = (spec: ChartSpec, series: readonly number[]): string =>
  spec.stacked === 'percent' && series.some((i) => seriesType(spec, i) === spec.type)
    ? '<c:numFmt formatCode="0%" sourceLinked="0"/>'
    : '<c:numFmt formatCode="General" sourceLinked="1"/>';

/** How the bars stand in their part of the axis: areas reach from one edge to the other. */
export const crossBetween = (spec: ChartSpec, count: number): string =>
  val('crossBetween', reachesEdges(spec, count) ? 'midCat' : 'between');

/** The types of the plots of one value axis, those drawn over the others last. */
const PLOT_TYPES: readonly ChartType[] = ['area', 'bar', 'horizontalBar', 'line'];

function plotXml(spec: ChartSpec, type: ChartType, series: string, axes: (typeof AXES)[number]): string {
  const stacked = stackOf(spec, type);
  const own = `${grouping(type, stacked)}${val('varyColors', false)}${series}`;
  const ids = val('axId', axes.categories) + val('axId', axes.values);
  switch (type) {
    case 'line':
      return `<c:lineChart>${own}${val('marker', true)}${ids}</c:lineChart>`;
    case 'area':
      return `<c:areaChart>${own}${ids}</c:areaChart>`;
    default: {
      const apart = val('gapWidth', 60) + (stacked ? STACKED_OVERLAP : '');
      return `<c:barChart>${barDirection(spec)}${own}${apart}${ids}</c:barChart>`;
    }
  }
}

function axesXml(spec: ChartSpec, data: ChartData, cells: readonly SeriesCells[]): string {
  const count = data.series.length;
  const plots = AXES.flatMap((axes, n) => {
    const known = seriesOn(spec, count, n > 0);
    // A chart without series has the plot for them.
    const types = PLOT_TYPES.filter((type) =>
      count === 0 ? n === 0 && type === spec.type : known.some((i) => seriesType(spec, i) === type),
    );
    return types.map((type) => {
      const own = known.filter((i) => seriesType(spec, i) === type);
      return plotXml(spec, type, own.map((i) => seriesXml(spec, data, i, cells[i])).join(''), axes);
    });
  });
  const hasSecond = seriesOn(spec, count, true).length > 0;
  return plots.join('') + axisPair(spec, count, false) + (hasSecond ? axisPair(spec, count, true) : '');
}

/** The axes of the chart, or its second ones, whose categories are not shown again. */
function axisPair(spec: ChartSpec, count: number, isSecond: boolean): string {
  const { categories, values } = AXES[isSecond ? 1 : 0];
  const lies = spec.type === 'horizontalBar';
  const line = `<c:spPr><a:ln w="9525">${solid('#c8c8c8')}</a:ln></c:spPr>`;
  const start = (own: number, runs: string, isHidden: boolean, position: string): string =>
    `${val('axId', own)}<c:scaling>${val('orientation', runs)}</c:scaling>${val('delete', isHidden)}${val('axPos', position)}`;
  const title = (text: string | undefined): string => (text ? titleXml(text, 1000) : '');
  const end = (other: number, labels: string, crosses: string): string =>
    `${val('majorTickMark', 'none')}${val('minorTickMark', 'none')}` +
    `${val('tickLblPos', labels)}${line}${val('crossAx', other)}${val('crosses', crosses)}`;
  // The values stand at the left or below, which is where the categories end when they run backwards. The
  // second ones are at the other side.
  const crosses = (directionOf(spec) === 'minMax') !== isSecond ? 'autoZero' : 'max';
  const grid = `<c:majorGridlines><c:spPr><a:ln w="9525">${solid('#e6e6e6')}</a:ln></c:spPr></c:majorGridlines>`;
  return (
    `<c:catAx>${start(categories, directionOf(spec), isSecond, lies ? 'l' : 'b')}` +
    title(isSecond ? undefined : spec.xTitle) +
    `<c:numFmt formatCode="General" sourceLinked="0"/>${end(values, 'low', 'autoZero')}` +
    `${val('auto', false)}${val('lblAlgn', 'ctr')}${val('lblOffset', 100)}</c:catAx>` +
    `<c:valAx>${start(values, 'minMax', false, lies ? 'b' : isSecond ? 'r' : 'l')}` +
    (isSecond ? title(spec.y2Title) : grid + title(spec.yTitle)) +
    `${valueFormat(spec, seriesOn(spec, count, isSecond))}${end(categories, 'nextTo', crosses)}` +
    `${crossBetween(spec, count)}</c:valAx>`
  );
}
