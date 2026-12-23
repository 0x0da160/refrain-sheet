// SPDX-License-Identifier: MIT
/** A chart as a chart part, as `chart-read.ts` reads it back: each series names its own cells. */
import {
  type ChartCells,
  chartColor,
  chartData,
  type ChartData,
  type ChartSpec,
  MAX_CHART_SERIES,
} from '../../workbook/sheet-charts';
import type { Area } from './area';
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
  const isPie = spec.type === 'pie';
  const entries = isPie ? data.categories.length : data.series.length;
  const legend = spec.legend === 'none' || entries < 2 ? '' : legendXml(spec.legend === 'bottom' ? 'b' : 'r');
  return (
    `<c:chartSpace xmlns:c="${CHART_NS}" xmlns:a="${DRAWING_NS}"><c:roundedCorners val="0"/><c:chart>` +
    (spec.title ? titleXml(spec.title, 1200) : '') +
    val('autoTitleDeleted', !spec.title) +
    `<c:plotArea><c:layout/>${isPie ? pieXml(series) : axesXml(spec, series)}</c:plotArea>${legend}` +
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
  const color = chartColor(spec, i);
  // The colors of slices that are not there now are for those that come with more cells.
  const slices = Math.max(data.categories.length, Math.min(spec.colors?.length ?? 0, MAX_CHART_SERIES));
  const look =
    spec.type === 'line'
      ? `<c:spPr><a:ln w="19050" cap="rnd">${solid(color)}<a:round/></a:ln></c:spPr><c:marker>${val('symbol', 'circle')}${val('size', 6)}` +
        `<c:spPr>${solid(color)}<a:ln w="9525">${solid('#ffffff')}</a:ln></c:spPr></c:marker>`
      : spec.type === 'bar'
        ? `<c:spPr>${solid(color)}</c:spPr>${val('invertIfNegative', false)}`
        : Array.from(
            { length: slices },
            (_, n) =>
              `<c:dPt>${val('idx', n)}${val('bubble3D', false)}<c:spPr>${solid(chartColor(spec, n))}` +
              `<a:ln w="9525">${solid('#ffffff')}</a:ln></c:spPr></c:dPt>`,
          ).join('');
  return (
    `<c:ser>${val('idx', i)}${val('order', i)}${tx}${look}${labels(spec)}` +
    `${cat}<c:val>${value}</c:val>${spec.type === 'line' ? val('smooth', false) : ''}</c:ser>`
  );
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

export const legendXml = (position: 'b' | 'r'): string =>
  `<c:legend>${val('legendPos', position)}${val('overlay', false)}</c:legend>`;

const pieXml = (series: string): string =>
  `<c:pieChart>${val('varyColors', true)}${series}${val('firstSliceAng', 0)}</c:pieChart>`;

/** Ids that connect a plot to its two axes, within one chart. */
const CATEGORY_AXIS = 111111111;
const VALUE_AXIS = 222222222;

function axesXml(spec: ChartSpec, series: string): string {
  const ids = val('axId', CATEGORY_AXIS) + val('axId', VALUE_AXIS);
  const plot =
    spec.type === 'line'
      ? `<c:lineChart>${val('grouping', 'standard')}${val('varyColors', false)}${series}${val('marker', true)}${ids}</c:lineChart>`
      : `<c:barChart>${val('barDir', 'col')}${val('grouping', 'clustered')}${val('varyColors', false)}${series}${val('gapWidth', 60)}${ids}</c:barChart>`;
  const line = `<c:spPr><a:ln w="9525">${solid('#c8c8c8')}</a:ln></c:spPr>`;
  const axis = (
    own: number,
    other: number,
    position: 'b' | 'l',
    title: string | undefined,
    rest: string,
  ): string =>
    `${val('axId', own)}<c:scaling>${val('orientation', 'minMax')}</c:scaling>${val('delete', false)}${val('axPos', position)}` +
    (position === 'l'
      ? `<c:majorGridlines><c:spPr><a:ln w="9525">${solid('#e6e6e6')}</a:ln></c:spPr></c:majorGridlines>`
      : '') +
    (title ? titleXml(title, 1000) : '') +
    `<c:numFmt formatCode="General" sourceLinked="${position === 'l' ? 1 : 0}"/>${val('majorTickMark', 'none')}${val('minorTickMark', 'none')}` +
    `${val('tickLblPos', position === 'b' ? 'low' : 'nextTo')}${line}${val('crossAx', other)}${val('crosses', 'autoZero')}${rest}`;
  return (
    `${plot}<c:catAx>${axis(CATEGORY_AXIS, VALUE_AXIS, 'b', spec.xTitle, val('auto', false) + val('lblAlgn', 'ctr') + val('lblOffset', 100))}</c:catAx>` +
    `<c:valAx>${axis(VALUE_AXIS, CATEGORY_AXIS, 'l', spec.yTitle, val('crossBetween', 'between'))}</c:valAx>`
  );
}
