// SPDX-License-Identifier: MIT
/**
 * A chart part as the app's {@link ChartSpec}. A chart in the file names a
 * range per series; the app's names one block of cells. The block is used
 * when reading it the app's way gives the very data the file's series hold,
 * so the chart keeps following its cells; otherwise the chart keeps the data
 * itself.
 */
import type { FormulaValue } from '../../formula/value';
import {
  chartColor,
  chartData,
  type ChartData,
  type ChartSource,
  type ChartSpec,
  chartSpecValid,
  MAX_CHART_SERIES,
  MAX_CHART_TEXT,
} from '../../workbook/sheet-charts';
import type { Worksheet } from '../../workbook/worksheet';
import { readOperand, type SheetArea, type StoredCells } from './cell-reader';
import { drawingColor, type Palette } from './color';
import type { FormulaScope } from './formula-read';
import { boolAttr, child, childrenOf, descend, numAttr, type XmlNode } from './xml';

export interface ChartContext {
  cells: StoredCells;
  scope: FormulaScope;
  palette: Palette;
}

/** The app's chart type for each plot of the format, and whether it looks the same. */
const PLOTS: Readonly<Record<string, readonly [ChartSpec['type'], boolean]>> = {
  barChart: ['bar', true],
  bar3DChart: ['bar', false],
  lineChart: ['line', true],
  line3DChart: ['line', false],
  areaChart: ['line', false],
  area3DChart: ['line', false],
  pieChart: ['pie', true],
  pie3DChart: ['pie', false],
  doughnutChart: ['pie', false],
};

interface Series {
  node: XmlNode;
  name: string | null;
  nameArea: SheetArea | null;
  categories: string[] | null;
  categoryArea: SheetArea | null;
  values: Array<number | null>;
  valueArea: SheetArea | null;
}

/**
 * Read a chart, or null when the app has no chart like it (a scatter plot, a
 * radar chart, …). `exact` is false when some of what it shows was left out.
 */
export function readChart(
  root: XmlNode | null,
  ctx: ChartContext,
): { spec: ChartSpec; exact: boolean } | null {
  const chart = child(root ?? undefined, 'chart');
  const area = child(chart, 'plotArea');
  const plots = (area?.children ?? []).filter((c) => c.name.endsWith('Chart'));
  const first = plots[0];
  const known = PLOTS[first?.name ?? ''];
  if (!chart || !first || !known) {
    return null;
  }
  const [type] = known;
  let exact = known[1] && plots.length === 1 && isPlain(first);
  const nodes = plots.filter((plot) => PLOTS[plot.name]).flatMap((plot) => childrenOf(plot, 'ser'));
  const series = nodes.slice(0, MAX_CHART_SERIES).map((node) => readSeries(node, ctx));
  if (series.length === 0 || (type === 'pie' && series.length > 1)) {
    exact = false;
    series.length = Math.min(series.length, 1);
  }
  const data = dataOf(series);
  const block = blockOf(series, data, ctx);
  // Data the chart keeps for itself no longer follows the cells it came from.
  exact &&= block !== null || series.every((s) => s.valueArea === null);
  const spec: ChartSpec = {
    type,
    ...(block ?? { data }),
    ...decoration(chart, area, type, series.length),
    ...labelled(first, series),
  };
  const colors = seriesColors(type, series, data, ctx.palette);
  if (colors.some((color, i) => color !== chartColor(spec, i))) {
    spec.colors = colors;
  }
  const title = shownTitle(chart, data);
  if (title) {
    spec.title = title.slice(0, MAX_CHART_TEXT);
  }
  return chartSpecValid(spec) ? { spec, exact } : null;
}

/** Whether a plot looks as the app draws it: bars that lie down or stack, and stacked lines, do not. */
function isPlain(plot: XmlNode): boolean {
  const stacked = /stacked/i.test(child(plot, 'grouping')?.attrs.val ?? '');
  return !stacked && child(plot, 'barDir')?.attrs.val !== 'bar';
}

/** The title the chart shows: its own, or the name of its only series. */
function shownTitle(chart: XmlNode, data: ChartData): string | null {
  const title = child(chart, 'title');
  const automatic = title !== undefined || !boolAttr(child(chart, 'autoTitleDeleted')?.attrs.val);
  return titleText(title) ?? (automatic && data.series.length === 1 ? data.series[0].name : null);
}

// ----- Data -----

function readSeries(node: XmlNode, ctx: ChartContext): Series {
  const tx = child(node, 'tx');
  const nameArea = areaOf(child(tx, 'strRef'), ctx);
  const cat = child(node, 'cat');
  const catRef = child(cat, 'strRef') ?? child(cat, 'numRef') ?? child(cat, 'multiLvlStrRef');
  const val = child(node, 'val');
  const valueArea = areaOf(child(val, 'numRef'), ctx);
  const categoryArea = areaOf(catRef, ctx);
  const name = child(tx, 'v')?.text ?? cachedPoints(child(child(tx, 'strRef'), 'strCache'))?.[0];
  const cachedValues = cachedPoints(child(child(val, 'numRef'), 'numCache') ?? child(val, 'numLit'));
  return {
    node,
    nameArea,
    name: name ?? (nameArea ? textAt(nameArea, ctx)[0] : undefined) ?? null,
    categoryArea,
    categories:
      cachedPoints(child(catRef, 'strCache') ?? child(cat, 'strLit'))?.map((v) => v ?? '') ??
      (categoryArea ? textAt(categoryArea, ctx) : null) ??
      cachedPoints(child(catRef, 'numCache') ?? child(cat, 'numLit'))?.map((v) => v ?? '') ??
      null,
    valueArea,
    values: cachedValues?.map((v) => numAttr(v)) ?? (valueArea ? cellsOf(valueArea, ctx).map(numberOf) : []),
  };
}

function areaOf(ref: XmlNode | undefined, ctx: ChartContext): SheetArea | null {
  const operand = readOperand(child(ref, 'f')?.text, ctx.scope);
  return operand && 'area' in operand ? operand.area : null;
}

/** Most points of one series (the app shows a thousand). */
const MAX_POINTS = 1000;

/** The cached points in order, a missing one null; null without a cache. */
function cachedPoints(cache: XmlNode | undefined): Array<string | null> | null {
  if (!cache) {
    return null;
  }
  const count = Math.min(MAX_POINTS, numAttr(child(cache, 'ptCount')?.attrs.val) ?? 0);
  const points = new Array<string | null>(count).fill(null);
  for (const pt of childrenOf(cache, 'pt')) {
    const index = numAttr(pt.attrs.idx);
    if (index !== null && index >= 0 && index < count) {
      points[index] = child(pt, 'v')?.text ?? null;
    }
  }
  return points;
}

/** The cells of an area that is one row or one column, at most {@link MAX_POINTS}. */
function eachCell<T>(
  area: SheetArea,
  ctx: ChartContext,
  read: (sheet: Worksheet, r: number, c: number) => T,
): T[] {
  const sheet = ctx.cells.sheetByName(area.sheet);
  const out: T[] = [];
  for (let r = area.top; sheet && r <= Math.min(area.bottom, sheet.rowCount - 1); r++) {
    for (let c = area.left; c <= Math.min(area.right, sheet.columnCount - 1); c++) {
      if (out.length >= MAX_POINTS) {
        return out;
      }
      out.push(read(sheet, r, c));
    }
  }
  return out;
}

const cellsOf = (area: SheetArea, ctx: ChartContext): FormulaValue[] =>
  eachCell(area, ctx, (sheet, r, c) => ctx.cells.evaluateInSheet(sheet, r, c));
const textAt = (area: SheetArea, ctx: ChartContext): string[] =>
  eachCell(area, ctx, (sheet, r, c) => ctx.cells.display(sheet, r, c));
const numberOf = (value: FormulaValue): number | null => (value.type === 'number' ? value.value : null);

function dataOf(series: readonly Series[]): ChartData {
  const count = Math.max(0, ...series.map((s) => Math.max(s.values.length, s.categories?.length ?? 0)));
  const names = series.find((s) => s.categories !== null)?.categories;
  const cut = (text: string): string => text.slice(0, MAX_CHART_TEXT);
  return {
    categories: Array.from({ length: count }, (_, i) => cut(names?.[i] ?? String(i + 1))),
    series: series.map((s) => ({
      name: s.name === null ? null : cut(s.name),
      values: Array.from({ length: count }, (_, i) => s.values[i] ?? null),
    })),
  };
}

/** The one block of cells holding every series, when the app reads the same data from it. */
function blockOf(
  series: readonly Series[],
  data: ChartData,
  ctx: ChartContext,
): Pick<ChartSpec, 'source' | 'seriesInRows'> | null {
  const areas = series.flatMap((s) => [s.nameArea, s.categoryArea, s.valueArea]).filter((a) => a !== null);
  const values = series.map((s) => s.valueArea);
  const sheet = areas.length > 0 ? ctx.cells.sheetByName(areas[0].sheet) : null;
  if (!sheet || values.includes(null) || areas.some((a) => a.sheet !== areas[0].sheet)) {
    return null;
  }
  const source: ChartSource = {
    sheetId: sheet.id,
    top: Math.min(...areas.map((a) => a.top)),
    left: Math.min(...areas.map((a) => a.left)),
    bottom: Math.min(Math.max(...areas.map((a) => a.bottom)), sheet.rowCount - 1),
    right: Math.min(Math.max(...areas.map((a) => a.right)), sheet.columnCount - 1),
  };
  if (source.bottom < source.top || source.right < source.left) {
    return null;
  }
  const inRows = values.every((a) => a!.top === a!.bottom) && values.some((a) => a!.left !== a!.right);
  for (const seriesInRows of inRows ? [true, false] : [false, true]) {
    const candidate = { source, ...(seriesInRows ? { seriesInRows: true as const } : {}) };
    const read = chartData(ctx.cells, { type: 'bar', ...candidate });
    if (read && sameData(read, data, series)) {
      return candidate;
    }
  }
  return null;
}

/** Whether the app reads the file's data from a block. Category names count only when the file has them. */
function sameData(read: ChartData, data: ChartData, series: readonly Series[]): boolean {
  const named = series.some((s) => s.categories !== null);
  return (
    read.categories.length === data.categories.length &&
    read.series.length === data.series.length &&
    (!named ||
      read.categories.every((c, i) => c === data.categories[i] || looseNumber(c, data.categories[i]))) &&
    read.series.every(
      (s, i) =>
        (s.name ?? '') === (data.series[i].name ?? '') &&
        s.values.every((v, j) => v === data.series[i].values[j]),
    )
  );
}

/** A number or date category: its serial in one, its displayed text in the other. */
const looseNumber = (a: string, b: string): boolean => a !== '' && Number(a) === Number(b);

// ----- Looks -----

function decoration(
  chart: XmlNode,
  area: XmlNode | undefined,
  type: ChartSpec['type'],
  seriesCount: number,
): Partial<ChartSpec> {
  const legend = child(chart, 'legend');
  const position = child(legend, 'legendPos')?.attrs.val ?? 'r';
  const out: Partial<ChartSpec> = {};
  if (!legend) {
    // The app shows none for one series anyway.
    if (type === 'pie' || seriesCount > 1) {
      out.legend = 'none';
    }
  } else if (position === 'b' || position === 't') {
    out.legend = 'bottom';
  }
  if (type !== 'pie') {
    const x = titleText(child(child(area, 'catAx') ?? child(area, 'dateAx'), 'title'));
    const y = titleText(child(child(area, 'valAx'), 'title'));
    if (x) out.xTitle = x.slice(0, MAX_CHART_TEXT);
    if (y) out.yTitle = y.slice(0, MAX_CHART_TEXT);
  }
  return out;
}

/** A title's own text, or null when it has none (it then shows a name of the data). */
function titleText(title: XmlNode | undefined): string | null {
  const tx = child(title, 'tx');
  const cached = cachedPoints(child(child(tx, 'strRef'), 'strCache'))?.[0];
  const rich = childrenOf(child(tx, 'rich'), 'p')
    .map((p) =>
      childrenOf(p, 'r')
        .map((r) => child(r, 't')?.text ?? '')
        .join(''),
    )
    .join(' ')
    .trim();
  return rich || cached || null;
}

function labelled(plot: XmlNode, series: readonly Series[]): { dataLabels?: true } {
  const shows = (labels: XmlNode | undefined): boolean =>
    ['showVal', 'showPercent'].some((name) => boolAttr(child(labels, name)?.attrs.val, false));
  return shows(child(plot, 'dLbls')) || series.some((s) => shows(child(s.node, 'dLbls')))
    ? { dataLabels: true }
    : {};
}

/** Each series' (pie: slice's) color: its own, or the theme's in order, as the format fills them in. */
function seriesColors(
  type: ChartSpec['type'],
  series: readonly Series[],
  data: ChartData,
  palette: Palette,
): string[] {
  const accent = (index: number): string => `#${palette.theme[4 + (index % 6)] ?? '4472c4'}`.toLowerCase();
  const own = (node: XmlNode | undefined): string | null => {
    const props = child(node, 'spPr');
    return (
      drawingColor(child(props, 'solidFill'), palette) ??
      drawingColor(descend(props, 'ln', 'solidFill'), palette)
    );
  };
  if (type !== 'pie') {
    return series.map((s, i) => own(s.node) ?? accent(numAttr(child(s.node, 'idx')?.attrs.val) ?? i));
  }
  const points = new Map(
    childrenOf(series[0]?.node, 'dPt').map((pt) => [numAttr(child(pt, 'idx')?.attrs.val), own(pt)]),
  );
  return data.categories.slice(0, MAX_CHART_SERIES).map((_, i) => points.get(i) ?? accent(i));
}
