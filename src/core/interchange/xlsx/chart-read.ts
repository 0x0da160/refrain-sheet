// SPDX-License-Identifier: MIT
/**
 * A chart part as the app's {@link ChartSpec}. A chart in the file names a
 * range per series; the app's names one block of cells where it can. The
 * block is used when reading it the app's way gives the very data the file's
 * series hold; otherwise each series has its own cells, and the chart keeps
 * the data itself only where the app cannot follow them.
 */
import { formatCellNumber } from '../../workbook/cell-number-format';
import type { NumberFormat } from '../../workbook/cell-style';
import { linesFor } from '../../workbook/chart-lines';
import { type Places, placesIn, placesOf, spread } from '../../workbook/chart-points';
import {
  categoryOf,
  cellsShown,
  CHART_STACKS,
  chartCell,
  type ChartCell,
  chartColor,
  chartData,
  type ChartData,
  type ChartSeries,
  type ChartSource,
  type ChartSpec,
  chartSpecValid,
  type ChartType,
  hasSides,
  isMixed,
  isRound,
  isStripHidden,
  MAX_CHART_CATEGORIES,
  MAX_CHART_SERIES,
  MAX_CHART_TEXT,
  type MixedType,
  sourcesOf,
} from '../../workbook/sheet-charts';
import { cellCount } from './area';
import { readOperand, type SheetArea, type StoredCells } from './cell-reader';
import {
  axisNumber,
  innermost,
  inOrder,
  isTable,
  namesAxis,
  PLOTS,
  POINT_PARTS,
  readPlots,
  valueAxes,
} from './chart-layout';
import { isSet, readLine } from './chart-lines';
import {
  isBackwards,
  isHidden,
  readLabels,
  readNames,
  readValueAxis,
  type ReadingChart,
} from './chart-numbers';
import { drawingColor, type Palette } from './color';
import type { FormulaScope } from './formula-read';
import { readNumberFormat } from './number-format';
import { boolAttr, child, childrenOf, descend, numAttr, type XmlNode } from './xml';

export interface ChartContext {
  cells: StoredCells;
  scope: FormulaScope;
  palette: Palette;
  isLater: ReadingChart['isLater'];
  /** Whether the chart leaves out the cells in hidden rows and columns. */
  shownOnly?: true;
}

interface Series {
  node: XmlNode;
  name: string | null;
  nameArea: SheetArea | null;
  categories: string[] | null;
  categoryArea: SheetArea | null;
  values: Array<number | null>;
  valueArea: SheetArea | null;
  /** The number format stored with the values, for those the app has no cells for. */
  format: NumberFormat | null;
  /** In a scatter chart, where the values are. */
  places: Places;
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
  /** The axis of the places of points. */
  lower?: XmlNode;
}

/**
 * Read a chart, or null when the app has no chart like it (a radar chart, a
 * bubble chart, …). `exact` is false when some of what it shows was left out.
 */
export function readChart(
  root: XmlNode | null,
  file: Omit<ChartContext, 'shownOnly'>,
): { spec: ChartSpec; exact: boolean } | null {
  const chart = child(root ?? undefined, 'chart');
  const ctx: ChartContext = {
    ...file,
    ...(isSet(chart, 'plotVisOnly', file.isLater) ? { shownOnly: true } : {}),
  };
  const area = child(chart, 'plotArea');
  const nodes = (area?.children ?? []).filter((c) => c.name.endsWith('Chart'));
  if (!chart || !area || !PLOTS[nodes[0]?.name ?? '']) {
    return null;
  }
  const { plots, axes, names } = plotsOf(area, nodes);
  const { type, stacked, isMix, isTogether } = leadOf(plots);
  const known = inOrder(
    plots.flatMap((plot) => childrenOf(plot.node, 'ser').map((node) => ({ node, plot }))),
    ({ node }) => numAttr(child(node, 'order')?.attrs.val),
  );
  const shown = known.slice(0, MAX_CHART_SERIES);
  const { own: numbers, exact: hasNumbers } = numbersOf(names, axes, leadOf(plots), shown, ctx);
  const all = shown.map(({ node, plot }) => readSeries(node, plot.type, ctx, numbers));
  const block = blockOf(all, type, ctx, numbers);
  // A pie shows the first series only, there as in the app, but may have the cells of more.
  const series = type === 'pie' ? all.slice(0, 1) : all;
  const data = dataOf(series, type);
  const exact =
    hasNumbers &&
    known.length > 0 &&
    known.length === all.length &&
    plots.length === nodes.length &&
    isTogether &&
    nodes.every(({ name }) => PLOTS[name]?.[1]) &&
    !known.some(hasExtras) &&
    plots.every((own) => own.axis < 2 && own.stacked === (own.type === type ? stacked : undefined)) &&
    // Data the chart keeps for itself no longer follows the cells it came from.
    (block !== null || series.every((s) => s.isFollowed));
  const spec: ChartSpec = {
    type,
    ...(block ?? (series.some(hasCells) ? { series: series.map((s) => s.cells) } : { data })),
    ...(ctx.shownOnly && series.some(hasCells) ? { shownOnly: true } : {}),
    ...arrangement(type, stacked, names),
    ...(isMix || type === 'scatter' ? mixture(type, shown) : {}),
    ...decoration(chart, type, series.length),
    ...axisTitles(names, axes, type),
    ...numbers,
  };
  const colors = seriesColors(type, series, data, ctx.palette);
  if (colors.some((color, i) => color !== chartColor(spec, i))) {
    spec.colors = colors;
  }
  const lines = linesFor(
    type,
    known
      .slice(0, series.length)
      .map(({ node, plot }) =>
        ['line', 'scatter'].includes(plot.type) ? readLine(node, plot.node, ctx.isLater) : null,
      ),
  );
  if (lines) {
    spec.lines = lines;
  }
  const title = shownTitle(chart, all);
  if (title) {
    spec.title = title.slice(0, MAX_CHART_TEXT);
  }
  return chartSpecValid(spec) ? { spec, exact } : null;
}

/** Whether a series has a trend line or error bars, which the app does not draw. */
const hasExtras = ({ node }: { node: XmlNode }): boolean =>
  ['trendline', 'errBars'].some((name) => child(node, name) !== undefined);

const hasCells = ({ cells }: Series): boolean => sourcesOf({ type: 'bar', series: [cells] }).length > 0;

// ----- Plots -----

const idsOf = (node: XmlNode): string[] => childrenOf(node, 'axId').map(({ attrs }) => attrs.val ?? '');

/** The plots among `nodes`, those of the plot area, of the types the app has, and the axes of values and of names. */
function plotsOf(
  area: XmlNode,
  nodes: readonly XmlNode[],
): { plots: Plot[]; axes: XmlNode[]; names: XmlNode | undefined } {
  const isRead = readPlots(nodes.map(({ name }) => name));
  const own = nodes.filter((_, i) => isRead[i]);
  const all = childrenOf(area, 'valAx');
  const known = own.map((node) => ({
    name: node.name,
    ids: idsOf(node),
    count: childrenOf(node, 'ser').length,
  }));
  const ids = valueAxes(known, all.flatMap(idsOf));
  const id = namesAxis(known, ids) ?? '';
  const plots = own.map((node): Plot => {
    const [type] = PLOTS[node.name];
    const grouping = child(node, 'grouping')?.attrs.val;
    return {
      node,
      type: type === 'bar' && child(node, 'barDir')?.attrs.val === 'bar' ? 'horizontalBar' : type,
      stacked: isRound(type) ? undefined : CHART_STACKS.find((stack) => GROUPINGS[stack] === grouping),
      axis: axisNumber(idsOf(node), ids),
      ...(type === 'scatter' ? { lower: all.find((axis) => idsOf(axis).includes(idsOf(node)[0])) } : {}),
    };
  });
  return {
    plots,
    axes: ids.map((value) => all.find((axis) => idsOf(axis).includes(value))!),
    names: area.children.find(
      (axis) => ['catAx', 'dateAx', 'valAx'].includes(axis.name) && idsOf(axis).includes(id),
    ),
  };
}

/**
 * The type of the chart, how it stacks series, whether each series has a type
 * of its own, and whether the chart can have all of `plots`.
 */
function leadOf(
  plots: readonly Plot[],
): Pick<Plot, 'type' | 'stacked'> & Record<'isMix' | 'isTogether', boolean> {
  const isMix = plots.every(({ type }) => isMixed(type));
  // Only the series of the type of the chart are in stacks.
  const { type, stacked } = (isMix ? plots.find((own) => own.stacked) : undefined) ?? plots[0];
  const isTogether = isMix || plots.length === 1 || plots.every((own) => own.type === 'scatter');
  return { type, stacked, isMix, isTogether };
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
  axis: XmlNode | undefined,
): Pick<ChartSpec, 'stacked' | 'reverse'> {
  if (isRound(type)) {
    return {};
  }
  // Bars that lie begin at the bottom in the format, and at the top in the app.
  const reverse = isBackwards(axis) !== (type === 'horizontalBar');
  return { ...(stacked ? { stacked } : {}), ...(reverse ? { reverse } : {}) };
}

/** The title the chart shows: its own, or the name of its only series. */
function shownTitle(chart: XmlNode, series: readonly Series[]): string | null {
  const title = child(chart, 'title');
  const automatic = title !== undefined || !boolAttr(child(chart, 'autoTitleDeleted')?.attrs.val);
  return titleText(title) ?? (automatic && series.length === 1 ? series[0].name : null);
}

type Numbers = Pick<ChartSpec, 'dataLabels' | 'labels' | 'xAxis' | 'yAxis' | 'y2Axis'>;

/** The axes and labels of a chart with the plots and series `shown`, and whether they say all the file does. */
function numbersOf(
  names: XmlNode | undefined,
  axes: readonly XmlNode[],
  { type, stacked }: Pick<Plot, 'type' | 'stacked'>,
  shown: ReadonlyArray<{ node: XmlNode; plot: Plot }>,
  ctx: ChartContext,
): { own: Numbers; exact: boolean } {
  const reading: ReadingChart = { language: ctx.cells.displayLanguage, isLater: ctx.isLater };
  // A pie shows the first series only.
  const series = (type === 'pie' ? shown.slice(0, 1) : shown).map(({ node, plot }) => ({
    node,
    plot: plot.node,
  }));
  const labels = readLabels(series, type, reading.language);
  if (isRound(type)) {
    return labels;
  }
  const [first, second] = [0, 1].map((n) => {
    const hasShares =
      stacked === 'percent' && shown.some(({ plot }) => plot.axis === n && plot.type === type);
    return readValueAxis(axes[n], n > 0, hasShares, reading);
  });
  const isScatter = type === 'scatter';
  const places = isScatter ? readValueAxis(names, false, false, reading) : null;
  const { format, ...xAxis } = places?.own ?? readNames(names, reading);
  // Without a format, the names are as they would be anyway, unless the cells have one.
  const isOwn =
    format ||
    (format === null &&
      (isScatter || shown.some(({ node, plot }) => formatIn(numbersFor(node, plot.type), ctx))));
  const set = <T extends object>(key: keyof Numbers, own: T): Numbers =>
    Object.keys(own).length > 0 ? { [key]: own } : {};
  return {
    own: {
      ...labels.own,
      ...set('xAxis', isOwn ? { ...xAxis, format } : xAxis),
      ...set('yAxis', first.own),
      ...(hasSides(type) ? set('y2Axis', second.own) : {}),
    },
    exact:
      [labels, first, second, places].every((own) => own?.exact !== false) &&
      !axes.slice(0, 2).some(isBackwards) &&
      !shown.some(({ plot }) => plot.lower && plot.lower !== names && !isHidden(plot.lower, ctx.isLater)),
  };
}

// ----- Data -----

/** The categories of the series `node`, or its values, which a series of points has under other names. */
const partIn = (node: XmlNode, name: 'cat' | 'val', type: ChartType): XmlNode | undefined =>
  child(node, type === 'scatter' ? POINT_PARTS[name] : name);

/** What the series `node` of a plot of `type` has stored of its categories, when these are numbers. */
function numbersFor(node: XmlNode, type: ChartType): XmlNode | undefined {
  const cat = partIn(node, 'cat', type);
  return child(child(cat, 'numRef'), 'numCache') ?? child(cat, 'numLit');
}

function readSeries(node: XmlNode, type: ChartType, ctx: ChartContext, numbers: Numbers): Series {
  const tx = child(node, 'tx');
  const nameRef = child(tx, 'strRef');
  const nameArea = areaOf(nameRef, ctx);
  const cat = partIn(node, 'cat', type);
  const catRef = child(cat, 'strRef') ?? child(cat, 'numRef') ?? child(cat, 'multiLvlStrRef');
  const val = partIn(node, 'val', type);
  const valueArea = areaOf(child(val, 'numRef'), ctx);
  const allCategories = areaOf(catRef, ctx);
  const categoryArea = allCategories && innermost(allCategories, valueArea);
  const names = cachedPoints(child(nameRef, 'strCache'));
  const numbered = numbersFor(node, type);
  const labels = cachedPoints(child(catRef, 'strCache') ?? child(cat, 'strLit') ?? numbered);
  const store = child(child(val, 'numRef'), 'numCache') ?? child(val, 'numLit');
  const values = cachedPoints(store);
  const textOf = (cell: ChartCell): string => categoryOf(cell, ctx.cells, {});
  const categoryText = (cell: ChartCell): string => categoryOf(cell, ctx.cells, numbers);
  const categoryCells = categoryArea && cellsOf(categoryArea, 'categories', ctx);
  const shown = {
    name: nameArea
      ? nameFrom(cellsOf(nameArea, 'name', ctx).map(textOf))
      : (child(tx, 'v')?.text ?? (names ? nameFrom(names) : null)),
    categories: categoryCells
      ? categoryCells.map(categoryText)
      : (labels?.map((label) => writtenAs(label ?? '', numbered, numbers, ctx)) ?? null),
    values: valueArea
      ? cellsOf(valueArea, 'values', ctx).map(numberOf)
      : (values?.map((v) => numAttr(v)) ?? []),
  };
  // The app has the numbers themselves in place of cells it cannot follow, and not as they are written.
  const kept = type === 'scatter' ? { ...shown, categories: labels?.map((n) => n ?? '') ?? null } : shown;
  const xFormat = formatIn(numbered, ctx);
  const found = [nameArea, categoryArea, valueArea].map((area) => area && stripOf(area, ctx));
  const refs = [nameRef, catRef, child(val, 'numRef')];
  return {
    node,
    nameArea,
    categoryArea,
    ...shown,
    valueArea,
    format: formatIn(store, ctx),
    places: categoryCells
      ? placesIn(categoryCells)
      : labels
        ? { x: placesOf(labels.map((n) => n ?? '')), ...(xFormat ? { xFormat } : {}) }
        : {},
    cells: seriesCells(kept, found),
    isFollowed:
      !(allCategories && isTable(allCategories)) &&
      refs.every((ref, i) => found[i] !== null || !hasReference(ref)),
  };
}

/** The number format in a store of values. */
const formatIn = (store: XmlNode | undefined, { cells }: ChartContext): NumberFormat | null =>
  readNumberFormat(child(store, 'formatCode')?.text ?? 'General', cells.displayLanguage).format;

/** The stored name `text` of a category: when it is one of the numbers in `store`, as the chart writes these. */
function writtenAs(text: string, store: XmlNode | undefined, { xAxis }: Numbers, ctx: ChartContext): string {
  const value = store ? numAttr(text) : null;
  const format = xAxis?.format === undefined ? formatIn(store, ctx) : xAxis.format;
  return value === null || !format ? text : formatCellNumber(value, format, ctx.cells.displayLanguage);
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

type SeriesPart = keyof ChartSeries;

function areaOf(ref: XmlNode | undefined, ctx: ChartContext): SheetArea | null {
  const operand = readOperand(child(ref, 'f')?.text, ctx.scope);
  return operand && 'area' in operand ? operand.area : null;
}

/** Most points of one series that are looked at: those the app shows. */
const MAX_POINTS = MAX_CHART_CATEGORIES;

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

/** The cells of an area that a chart has as the names or values of a series, at most {@link MAX_POINTS}. */
function cellsOf(area: SheetArea, part: SeriesPart, ctx: ChartContext): ChartCell[] {
  const { cells, shownOnly } = ctx;
  const sheet = cells.sheetByName(area.sheet);
  const strip = shownOnly && part !== 'name' ? stripOf(area, ctx) : null;
  if (strip) {
    return part === 'values' && isStripHidden(cells, strip, ctx)
      ? []
      : cellsShown(cells, strip, ctx).map(([row, col]) => chartCell(cells, sheet, row, col));
  }
  const out: ChartCell[] = [];
  for (let r = area.top; sheet && r <= Math.min(area.bottom, sheet.rowCount - 1); r++) {
    for (let c = area.left; c <= Math.min(area.right, sheet.columnCount - 1); c++) {
      if (out.length >= MAX_POINTS) {
        return out;
      }
      out.push(chartCell(cells, sheet, r, c));
    }
  }
  return out;
}

const numberOf = ({ value }: ChartCell): number | null => (value.type === 'number' ? value.value : null);

function dataOf(series: readonly Series[], type: ChartType): ChartData {
  const count = Math.max(0, ...series.map((s) => Math.max(s.values.length, s.categories?.length ?? 0)));
  const first = series.find((s) => s.categories !== null);
  const names = first?.categories;
  const placed = ({ places }: Series): Places =>
    spread(places.x ? places : (first?.places ?? { x: placesOf(new Array<string>(count).fill('')) }), count);
  return {
    categories: Array.from({ length: count }, (_, i) => cut(names?.[i] ?? String(i + 1))),
    series: series.map((s) => ({
      name: s.name === null ? null : cut(s.name),
      values: Array.from({ length: count }, (_, i) => s.values[i] ?? null),
      ...(s.format ? { format: s.format } : {}),
      ...(type === 'scatter' ? placed(s) : {}),
    })),
  };
}

/** The one block of cells holding every series, when the app reads the same data from it. */
function blockOf(
  series: readonly Series[],
  type: ChartType,
  ctx: ChartContext,
  { xAxis }: Numbers,
): Pick<ChartSpec, 'source' | 'seriesInRows'> | null {
  const data = dataOf(series, type);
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
    const { shownOnly } = ctx;
    const as = type === 'scatter' ? type : 'bar';
    const read = chartData(ctx.cells, { type: as, ...candidate, xAxis, shownOnly });
    if (read && sameData(read, data, series)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Whether the app reads the file's data from a block. Category names count
 * only when the file has them, and the name of a series that is in no cell
 * not when it is the only one: it shows as the title. A file whose cells are
 * all hidden has no points, where the app has empty ones.
 */
function sameData(read: ChartData, data: ChartData, series: readonly Series[]): boolean {
  const named = series.some((s) => s.categories !== null);
  const isTitle = series.length === 1 && series[0].nameArea === null;
  return (
    (read.categories.length === data.categories.length || data.categories.length === 0) &&
    read.series.length === data.series.length &&
    (!named || read.categories.every((c, i) => c === data.categories[i])) &&
    read.series.every(
      (s, i) =>
        (isTitle || (s.name ?? '') === (data.series[i].name ?? '')) &&
        s.values.every((v, j) => v === (data.series[i].values[j] ?? null)) &&
        (s.x ?? []).every((v, j) => v === data.series[i].x?.[j]),
    )
  );
}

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
  names: XmlNode | undefined,
  axes: readonly XmlNode[],
  type: ChartType,
): Pick<ChartSpec, 'xTitle' | 'yTitle' | 'y2Title'> {
  if (isRound(type)) {
    return {};
  }
  const [x, y, y2] = [names, axes[0], axes[1]].map((axis) => titleText(child(axis, 'title')));
  return {
    ...(x ? { xTitle: cut(x) } : {}),
    ...(y ? { yTitle: cut(y) } : {}),
    ...(y2 && hasSides(type) ? { y2Title: cut(y2) } : {}),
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
  // A line that is not drawn has the color of its marks.
  const ofSeries = ({ node }: Series): string | null => own(node) ?? own(child(node, 'marker'));
  if (!isRound(type)) {
    return series.map((s, i) => ofSeries(s) ?? accent(numAttr(child(s.node, 'idx')?.attrs.val) ?? i));
  }
  const points = new Map(
    childrenOf(series[0]?.node, 'dPt').map((pt) => [numAttr(child(pt, 'idx')?.attrs.val), own(pt)]),
  );
  // Slices whose cells are hidden have a color all the same.
  const cells = series[0]?.valueArea ? cellCount(series[0].valueArea) : 0;
  const count = Math.max(data.categories.length, cells, ...[...points.keys()].map((at) => (at ?? -1) + 1));
  return Array.from({ length: Math.min(count, MAX_CHART_SERIES) }, (_, i) => points.get(i) ?? accent(i));
}
