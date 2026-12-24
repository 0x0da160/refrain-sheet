// SPDX-License-Identifier: MIT
/** A chart as a chart part, as `chart-read.ts` reads it back: each series names its own cells. */
import {
  type ChartCells,
  chartColor,
  chartData,
  type ChartData,
  type ChartSpec,
  isRound,
  MAX_CHART_SERIES,
} from '../../workbook/sheet-charts';
import type { Area } from './area';
import { GROUPINGS, LEGEND_PLACES } from './chart-read';
import { absoluteArea } from './sheet-frame';
import { DRAWING_NS, escapeXml, tag } from './xml';

const CHART_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';

/** The cells of one series; null where it has none. */
interface SeriesCells {
  name: Area | null;
  categories: Area | null;
  values: Area;
  /** How many cells the values are, of which the app shows the first. */
  count: number;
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
  const name = spec.source ? sheetName(spec.source.sheetId) : null;
  const cells = name === null ? null : seriesCells(spec, data);
  const series = data.series.map((_, i) => seriesXml(spec, data, i, name, cells?.[i] ?? null)).join('');
  const plot = isRound(spec.type) ? roundXml(spec, series) : axesXml(spec, series);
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

/** Where each series' name, categories and values are, going by what `chartData` took for headings. */
function seriesCells(spec: ChartSpec, data: ChartData): SeriesCells[] {
  const { top, left, bottom, right } = spec.source!;
  const inRows = spec.seriesInRows === true;
  // Along a series: its name, then its values. Across: the categories, then each series.
  const across = (inRows ? bottom - top : right - left) + 1;
  const along = inRows ? right - left : bottom - top;
  const named = data.series.some((s) => s.name !== null) ? 1 : 0;
  const labelled =
    across - data.series.length === 1 || (across > data.series.length && data.categories[0] !== '1');
  const area = ([from, to]: readonly [number, number], at: number): Area =>
    inRows
      ? { top: top + at, bottom: top + at, left: left + from, right: left + to }
      : { top: top + from, bottom: top + to, left: left + at, right: left + at };
  const points: readonly [number, number] = [named, along];
  return data.series.map((_, i) => ({
    name: named ? area([0, 0], i + (labelled ? 1 : 0)) : null,
    categories: labelled ? area(points, 0) : null,
    values: area(points, i + (labelled ? 1 : 0)),
    count: along - named + 1,
  }));
}

function seriesXml(
  spec: ChartSpec,
  data: ChartData,
  i: number,
  sheet: string | null,
  cells: SeriesCells | null,
): string {
  const { name, values } = data.series[i];
  const formula = (area: Area): string => `<c:f>${escapeXml(absoluteArea(sheet!, area))}</c:f>`;
  const count = cells?.count ?? values.length;
  const strings = (items: readonly string[], all = items.length): string =>
    val('ptCount', all) +
    items.map((item, n) => tag('c:pt', { idx: n }, `<c:v>${escapeXml(item)}</c:v>`)).join('');
  const numbers =
    val('ptCount', count) +
    values.map((v, n) => (v === null ? '' : tag('c:pt', { idx: n }, `<c:v>${v}</c:v>`))).join('');
  const tx =
    name === null
      ? ''
      : cells?.name
        ? `<c:tx><c:strRef>${formula(cells.name)}<c:strCache>${strings([name])}</c:strCache></c:strRef></c:tx>`
        : `<c:tx><c:v>${escapeXml(name)}</c:v></c:tx>`;
  const cat = cells?.categories
    ? `<c:cat><c:strRef>${formula(cells.categories)}<c:strCache>${strings(data.categories, count)}</c:strCache></c:strRef></c:cat>`
    : cells || data.categories.length === 0
      ? ''
      : `<c:cat><c:strLit>${strings(data.categories)}</c:strLit></c:cat>`;
  const value = cells
    ? `<c:numRef>${formula(cells.values)}<c:numCache><c:formatCode>General</c:formatCode>${numbers}</c:numCache></c:numRef>`
    : `<c:numLit><c:formatCode>General</c:formatCode>${numbers}</c:numLit>`;
  return (
    `<c:ser>${val('idx', i)}${val('order', i)}${tx}${seriesLook(spec, i, data.categories.length)}${labels(spec)}` +
    `${cat}<c:val>${value}</c:val>${spec.type === 'line' ? val('smooth', false) : ''}</c:ser>`
  );
}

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
  switch (spec.type) {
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

const roundXml = ({ type }: ChartSpec, series: string): string =>
  type === 'pie'
    ? `<c:pieChart>${val('varyColors', true)}${series}${val('firstSliceAng', 0)}</c:pieChart>`
    : `<c:doughnutChart>${val('varyColors', true)}${series}${val('firstSliceAng', 0)}${val('holeSize', 55)}</c:doughnutChart>`;

/** Ids that connect a plot to its two axes, within one chart. */
const CATEGORY_AXIS = 111111111;
const VALUE_AXIS = 222222222;

/** The way the axis of the categories runs. Bars that lie begin at the top, which is backwards in the format. */
export const directionOf = ({ type, reverse }: ChartSpec): 'minMax' | 'maxMin' =>
  (reverse === true) === (type === 'horizontalBar') ? 'minMax' : 'maxMin';

export const barDirection = ({ type }: ChartSpec): string =>
  val('barDir', type === 'horizontalBar' ? 'bar' : 'col');

/** How a plot has its series: on top of each other, or as its type has them. */
export const grouping = ({ type, stacked }: ChartSpec): string =>
  val(
    'grouping',
    stacked ? GROUPINGS[stacked] : type === 'line' || type === 'area' ? 'standard' : 'clustered',
  );

/** Bars of one stack are not next to each other. */
export const STACKED_OVERLAP = val('overlap', 100);

/** The format of the numbers along the axis of the values. */
export const valueFormat = ({ stacked }: ChartSpec): string =>
  stacked === 'percent'
    ? '<c:numFmt formatCode="0%" sourceLinked="0"/>'
    : '<c:numFmt formatCode="General" sourceLinked="1"/>';

function plotXml(spec: ChartSpec, series: string): string {
  const own = `${grouping(spec)}${val('varyColors', false)}${series}`;
  const ids = val('axId', CATEGORY_AXIS) + val('axId', VALUE_AXIS);
  switch (spec.type) {
    case 'line':
      return `<c:lineChart>${own}${val('marker', true)}${ids}</c:lineChart>`;
    case 'area':
      return `<c:areaChart>${own}${ids}</c:areaChart>`;
    default: {
      const apart = val('gapWidth', 60) + (spec.stacked ? STACKED_OVERLAP : '');
      return `<c:barChart>${barDirection(spec)}${own}${apart}${ids}</c:barChart>`;
    }
  }
}

function axesXml(spec: ChartSpec, series: string): string {
  const lies = spec.type === 'horizontalBar';
  const line = `<c:spPr><a:ln w="9525">${solid('#c8c8c8')}</a:ln></c:spPr>`;
  const start = (own: number, runs: string, position: string): string =>
    `${val('axId', own)}<c:scaling>${val('orientation', runs)}</c:scaling>${val('delete', false)}${val('axPos', position)}`;
  const title = (text: string | undefined): string => (text ? titleXml(text, 1000) : '');
  const end = (other: number, labels: string, crosses: string): string =>
    `${val('majorTickMark', 'none')}${val('minorTickMark', 'none')}` +
    `${val('tickLblPos', labels)}${line}${val('crossAx', other)}${val('crosses', crosses)}`;
  // The values stand at the left or below, which is where the categories end when they run backwards.
  const crosses = directionOf(spec) === 'minMax' ? 'autoZero' : 'max';
  return (
    `${plotXml(spec, series)}<c:catAx>${start(CATEGORY_AXIS, directionOf(spec), lies ? 'l' : 'b')}${title(spec.xTitle)}` +
    `<c:numFmt formatCode="General" sourceLinked="0"/>${end(VALUE_AXIS, 'low', 'autoZero')}` +
    `${val('auto', false)}${val('lblAlgn', 'ctr')}${val('lblOffset', 100)}</c:catAx>` +
    `<c:valAx>${start(VALUE_AXIS, 'minMax', lies ? 'b' : 'l')}` +
    `<c:majorGridlines><c:spPr><a:ln w="9525">${solid('#e6e6e6')}</a:ln></c:spPr></c:majorGridlines>` +
    `${title(spec.yTitle)}${valueFormat(spec)}${end(CATEGORY_AXIS, 'nextTo', crosses)}` +
    `${val('crossBetween', spec.type === 'area' ? 'midCat' : 'between')}</c:valAx>`
  );
}
