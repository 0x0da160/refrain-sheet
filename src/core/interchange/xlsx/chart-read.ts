// SPDX-License-Identifier: MIT
/**
 * A chart part as the app's {@link ChartSpec}. A chart in the file names a
 * range per series; the app's names one block of cells where it can. The
 * block is used when reading it the app's way gives the very data the file's
 * series hold; otherwise each series has its own cells, and the chart keeps
 * the data itself only where the app cannot follow them.
 */
import { type FormulaValue, formatValue } from '../../formula';
import {
  CHART_STACKS,
  chartColor,
  chartData,
  type ChartData,
  type ChartSeries,
  type ChartSource,
  type ChartSpec,
  chartSpecValid,
  type ChartType,
  isMixed,
  isRound,
  MAX_CHART_SERIES,
  MAX_CHART_TEXT,
  type MixedType,
  sourcesOf,
} from '../../workbook/sheet-charts';
import type { Worksheet } from '../../workbook/worksheet';
import { cellCount } from './area';
import { readOperand, type SheetArea, type StoredCells } from './cell-reader';
import { axisNumber, innermost, inOrder, isTable, PLOTS, valueAxes } from './chart-layout';
import { drawingColor, type Palette } from './color';
import type { FormulaScope } from './formula-read';
import { boolAttr, child, childrenOf, descend, numAttr, type XmlNode } from './xml';

export interface ChartContext {
  cells: StoredCells;
  scope: FormulaScope;
  palette: Palette;
}

interface Series {
  node: XmlNode;
  name: string | null;
  nameArea: SheetArea | null;
  categories: string[] | null;
  categoryArea: SheetArea | null;
  values: Array<number | null>;
  valueArea: SheetArea | null;
  /** The name and the categories as the app's own charts have them, without a number format. */
  plain: Pick<Series, 'name' | 'categories'>;
  /** Its cells, or what the file has stored where the app cannot follow them. */
  cells: ChartSeries;
  /** Whether that is so for none of the cells the file names. */
  isFollowed: boolean;
}

/** One plot of the chart, of a type the app has. */
interface Plot {
  node: XmlNode;
  type: ChartType;
  stacked: ChartSpec['stacked'];
  /** The number of its value axis: 0, or 1 for the second one. */
  axis: number;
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
  const nodes = (area?.children ?? []).filter((c) => c.name.endsWith('Chart'));
  if (!chart || !area || !PLOTS[nodes[0]?.name ?? '']) {
    return null;
  }
  const { plots, axes } = plotsOf(area, nodes);
  const { type, stacked, isMix } = leadOf(plots);
  const known = inOrder(
    plots.flatMap((plot) => childrenOf(plot.node, 'ser').map((node) => ({ node, plot }))),
    ({ node }) => numAttr(child(node, 'order')?.attrs.val),
  );
  const shown = known.slice(0, MAX_CHART_SERIES);
  const all = shown.map(({ node }) => readSeries(node, ctx));
  const block = blockOf(all, ctx);
  // A pie shows the first series only, there as in the app, but may have the cells of more.
  const series = type === 'pie' ? all.slice(0, 1) : all;
  const data = dataOf(series);
  const exact =
    known.length > 0 &&
    known.length === all.length &&
    (nodes.length === 1 || isMix) &&
    nodes.every(({ name }) => PLOTS[name]?.[1]) &&
    plots.every((own) => own.axis < 2 && own.stacked === (own.type === type ? stacked : undefined)) &&
    // Data the chart keeps for itself no longer follows the cells it came from.
    (block !== null || series.every((s) => s.isFollowed));
  const spec: ChartSpec = {
    type,
    ...(block ?? (series.some(hasCells) ? { series: series.map((s) => s.cells) } : { data })),
    ...arrangement(type, stacked, area),
    ...(isMix ? mixture(type, shown) : {}),
    ...decoration(chart, type, series.length),
    ...axisTitles(area, axes, type),
    ...labelled(plots, series),
  };
  const colors = seriesColors(type, series, data, ctx.palette);
  if (colors.some((color, i) => color !== chartColor(spec, i))) {
    spec.colors = colors;
  }
  const title = shownTitle(chart, all);
  if (title) {
    spec.title = title.slice(0, MAX_CHART_TEXT);
  }
  return chartSpecValid(spec) ? { spec, exact } : null;
}

const hasCells = ({ cells }: Series): boolean => sourcesOf({ type: 'bar', series: [cells] }).length > 0;

// ----- Plots -----

const idsOf = (node: XmlNode): string[] => childrenOf(node, 'axId').map(({ attrs }) => attrs.val ?? '');

/** The plots among `nodes`, those of the plot area, of the types the app has, and the axes of their values. */
function plotsOf(area: XmlNode, nodes: readonly XmlNode[]): { plots: Plot[]; axes: XmlNode[] } {
  const own = nodes.filter(({ name }) => PLOTS[name]);
  const all = childrenOf(area, 'valAx');
  const ids = valueAxes(
    own.map((node) => ({ ids: idsOf(node), count: childrenOf(node, 'ser').length })),
    all.flatMap(idsOf),
  );
  const plots = own.map((node): Plot => {
    const [type] = PLOTS[node.name];
    const grouping = child(node, 'grouping')?.attrs.val;
    return {
      node,
      type: type === 'bar' && child(node, 'barDir')?.attrs.val === 'bar' ? 'horizontalBar' : type,
      stacked: isRound(type) ? undefined : CHART_STACKS.find((stack) => GROUPINGS[stack] === grouping),
      axis: axisNumber(idsOf(node), ids),
    };
  });
  return { plots, axes: ids.map((id) => all.find((axis) => idsOf(axis).includes(id))!) };
}

/** The type of the chart, how it stacks series, and whether it can have all of `plots`, each with its own type and axis. */
function leadOf(plots: readonly Plot[]): Pick<Plot, 'type' | 'stacked'> & { isMix: boolean } {
  const isMix = plots.every(({ type }) => isMixed(type));
  // Only the series of the type of the chart are in stacks.
  const { type, stacked } = (isMix ? plots.find((own) => own.stacked) : undefined) ?? plots[0];
  return { type, stacked, isMix };
}

/** What of `series`, those of a chart of `type`, is of another type or goes by the second value axis. */
function mixture(
  type: ChartType,
  series: ReadonlyArray<{ plot: Plot }>,
): Pick<ChartSpec, 'seriesTypes' | 'secondAxis'> {
  const types = series.map(({ plot }) => (plot.type === type ? null : (plot.type as MixedType)));
  const last = types.reduce((found, own, i) => (own ? i : found), -1);
  const second = series.flatMap(({ plot }, i) => (plot.axis > 0 ? [i] : []));
  return {
    ...(last >= 0 ? { seriesTypes: types.slice(0, last + 1) } : {}),
    ...(second.length > 0 ? { secondAxis: second } : {}),
  };
}

/** The way a plot groups its series, for each way the app stacks them. */
export const GROUPINGS: Readonly<Record<NonNullable<ChartSpec['stacked']>, string>> = {
  sum: 'stacked',
  percent: 'percentStacked',
};

/** Whether the series are on top of each other, and the way the categories run. */
function arrangement(
  type: ChartType,
  stacked: ChartSpec['stacked'],
  area: XmlNode | undefined,
): Pick<ChartSpec, 'stacked' | 'reverse'> {
  if (isRound(type)) {
    return {};
  }
  const axis = child(area, 'catAx') ?? child(area, 'dateAx');
  const isBackwards = child(child(axis, 'scaling'), 'orientation')?.attrs.val === 'maxMin';
  // Bars that lie begin at the bottom in the format, and at the top in the app.
  const reverse = isBackwards !== (type === 'horizontalBar');
  return { ...(stacked ? { stacked } : {}), ...(reverse ? { reverse } : {}) };
}

/** The title the chart shows: its own, or the name of its only series. */
function shownTitle(chart: XmlNode, series: readonly Series[]): string | null {
  const title = child(chart, 'title');
  const automatic = title !== undefined || !boolAttr(child(chart, 'autoTitleDeleted')?.attrs.val);
  return titleText(title) ?? (automatic && series.length === 1 ? series[0].name : null);
}

// ----- Data -----

function readSeries(node: XmlNode, ctx: ChartContext): Series {
  const tx = child(node, 'tx');
  const nameRef = child(tx, 'strRef');
  const nameArea = areaOf(nameRef, ctx);
  const cat = child(node, 'cat');
  const catRef = child(cat, 'strRef') ?? child(cat, 'numRef') ?? child(cat, 'multiLvlStrRef');
  const val = child(node, 'val');
  const valueArea = areaOf(child(val, 'numRef'), ctx);
  const allCategories = areaOf(catRef, ctx);
  const categoryArea = allCategories && innermost(allCategories, valueArea);
  const names = cachedPoints(child(nameRef, 'strCache'));
  const labels = cachedPoints(
    child(catRef, 'strCache') ?? child(catRef, 'numCache') ?? child(cat, 'strLit') ?? child(cat, 'numLit'),
  );
  const values = cachedPoints(child(child(val, 'numRef'), 'numCache') ?? child(val, 'numLit'));
  const stored = {
    name: child(tx, 'v')?.text ?? (names ? nameFrom(names) : null),
    categories: labels?.map((label) => label ?? '') ?? null,
  };
  const texts = (read: (area: SheetArea, ctx: ChartContext) => string[]): Series['plain'] => ({
    name: isStoreOf(names, nameArea) ? nameFrom(read(nameArea, ctx)) : stored.name,
    categories: isStoreOf(labels, categoryArea) ? read(categoryArea, ctx) : stored.categories,
  });
  const shown = {
    ...texts(textAt),
    values: isStoreOf(values, valueArea)
      ? cellsOf(valueArea, ctx).map(numberOf)
      : (values?.map((v) => numAttr(v)) ?? []),
  };
  const follow = (stored: readonly unknown[] | null, area: SheetArea | null): ChartSource | null =>
    isStoreOf(stored, area) ? stripOf(area, ctx) : null;
  const found = [follow(names, nameArea), follow(labels, categoryArea), follow(values, valueArea)];
  const refs = [nameRef, catRef, child(val, 'numRef')];
  return {
    node,
    nameArea,
    categoryArea,
    ...shown,
    plain: texts((area) => cellsOf(area, ctx).map(formatValue)),
    valueArea,
    cells: seriesCells(shown, found),
    isFollowed:
      !(allCategories && isTable(allCategories)) &&
      refs.every((ref, i) => found[i] !== null || !hasReference(ref)),
  };
}

/** The cells `found` for the name, the categories and the values of a series, or what it has of them in their place. */
function seriesCells(
  { name, categories, values }: Pick<Series, 'name' | 'categories' | 'values'>,
  found: ReadonlyArray<ChartSource | null>,
): ChartSeries {
  const [ownName, ownCategories] = [found[0] ?? (name && cut(name)), found[1] ?? categories?.map(cut)];
  return {
    ...(ownName ? { name: ownName } : {}),
    ...(ownCategories ? { categories: ownCategories } : {}),
    values: found[2] ?? values,
  };
}

const cut = (text: string): string => text.slice(0, MAX_CHART_TEXT);

/** The name that the texts of the cells for it make up, or null. */
const nameFrom = (texts: ReadonlyArray<string | null>): string | null =>
  texts.filter(Boolean).join(' ') || null;

/** Whether `ref` names cells that are there: those that were deleted cannot be followed in any app. */
function hasReference(ref: XmlNode | undefined): boolean {
  const formula = child(ref, 'f')?.text ?? '';
  return formula !== '' && !formula.includes('#REF!');
}

/** The cells of `area` that its worksheet has, when they are a part of one row or column. */
function stripOf(area: SheetArea, ctx: ChartContext): ChartSource | null {
  const sheet = ctx.cells.sheetByName(area.sheet);
  if (!sheet || isTable(area) || area.top >= sheet.rowCount || area.left >= sheet.columnCount) {
    return null;
  }
  return {
    sheetId: sheet.id,
    top: area.top,
    left: area.left,
    bottom: Math.min(area.bottom, sheet.rowCount - 1),
    right: Math.min(area.right, sheet.columnCount - 1),
  };
}

/**
 * Whether the values stored with a chart are those of the cells of `area`,
 * all of them, so that the cells tell what they are now. With hidden cells
 * there are fewer.
 */
const isStoreOf = (stored: readonly unknown[] | null, area: SheetArea | null): area is SheetArea =>
  area !== null && (stored === null || stored.length === Math.min(MAX_POINTS, cellCount(area)));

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
  ctx: ChartContext,
): Pick<ChartSpec, 'source' | 'seriesInRows'> | null {
  const data = dataOf(series.map((own) => ({ ...own, ...own.plain })));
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

/**
 * Whether the app reads the file's data from a block. Category names count
 * only when the file has them, and the name of a series that is in no cell
 * not when it is the only one: it shows as the title.
 */
function sameData(read: ChartData, data: ChartData, series: readonly Series[]): boolean {
  const named = series.some((s) => s.categories !== null);
  const isTitle = series.length === 1 && series[0].nameArea === null;
  return (
    read.categories.length === data.categories.length &&
    read.series.length === data.series.length &&
    (!named ||
      read.categories.every((c, i) => c === data.categories[i] || looseNumber(c, data.categories[i]))) &&
    read.series.every(
      (s, i) =>
        (isTitle || (s.name ?? '') === (data.series[i].name ?? '')) &&
        s.values.every((v, j) => v === data.series[i].values[j]),
    )
  );
}

/** A number or date category: its serial in one, its displayed text in the other. */
const looseNumber = (a: string, b: string): boolean => a !== '' && Number(a) === Number(b);

// ----- Looks -----

/** The places of the legend other than at the right, as the format calls them. */
export const LEGEND_PLACES: Readonly<Record<Exclude<ChartSpec['legend'], 'none' | undefined>, string>> = {
  left: 'l',
  top: 't',
  bottom: 'b',
};

function decoration(chart: XmlNode, type: ChartType, seriesCount: number): Pick<ChartSpec, 'legend'> {
  const legend = child(chart, 'legend');
  const position = child(legend, 'legendPos')?.attrs.val ?? 'r';
  const out: Pick<ChartSpec, 'legend'> = {};
  if (!legend) {
    // The app shows none for one series anyway.
    if (isRound(type) || seriesCount > 1) {
      out.legend = 'none';
    }
  } else {
    const [own] = Object.entries(LEGEND_PLACES).find(([, place]) => place === position) ?? [];
    if (own) out.legend = own as ChartSpec['legend'];
  }
  return out;
}

/** The titles of the axes; `axes` are those of the values. */
function axisTitles(
  area: XmlNode,
  axes: readonly XmlNode[],
  type: ChartType,
): Pick<ChartSpec, 'xTitle' | 'yTitle' | 'y2Title'> {
  if (isRound(type)) {
    return {};
  }
  const names = child(area, 'catAx') ?? child(area, 'dateAx');
  const [x, y, y2] = [names, axes[0], axes[1]].map((axis) => titleText(child(axis, 'title')));
  return {
    ...(x ? { xTitle: cut(x) } : {}),
    ...(y ? { yTitle: cut(y) } : {}),
    ...(y2 && isMixed(type) ? { y2Title: cut(y2) } : {}),
  };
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

function labelled(plots: readonly Plot[], series: readonly Series[]): { dataLabels?: true } {
  const shows = (labels: XmlNode | undefined): boolean =>
    ['showVal', 'showPercent'].some((name) => boolAttr(child(labels, name)?.attrs.val, false));
  return plots.some(({ node }) => shows(child(node, 'dLbls'))) ||
    series.some((s) => shows(child(s.node, 'dLbls')))
    ? { dataLabels: true }
    : {};
}

/** Each series' (round charts: slice's) color: its own, or the theme's in order, as the format fills them in. */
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
  if (!isRound(type)) {
    return series.map((s, i) => own(s.node) ?? accent(numAttr(child(s.node, 'idx')?.attrs.val) ?? i));
  }
  const points = new Map(
    childrenOf(series[0]?.node, 'dPt').map((pt) => [numAttr(child(pt, 'idx')?.attrs.val), own(pt)]),
  );
  return data.categories.slice(0, MAX_CHART_SERIES).map((_, i) => points.get(i) ?? accent(i));
}
