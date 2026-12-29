// SPDX-License-Identifier: MIT
/**
 * A chart part as the app's {@link ChartSpec}. A chart in the file names a
 * range per series; the app's names one block of cells where it can. The
 * block is used when reading it the app's way gives the very data the file's
 * series hold; otherwise each series has its own cells, and the chart keeps
 * the data itself only where the app cannot follow them.
 */
import type { LowerAxis } from '../../../workbook/chart/axes';
import { shaded } from '../../../workbook/chart/looks';
import { linesFor } from '../../../workbook/chart/lines';
import type { DrawnFill } from '../../../workbook/shape/fills';
import {
  CHART_STACKS,
  chartColor,
  type ChartData,
  type ChartSpec,
  chartSpecValid,
  type ChartType,
  colorsCategories,
  hasPlaces,
  hasSides,
  hasTable,
  isBar,
  isFilled,
  isLined,
  isMixed,
  isRound,
  labelPartsOf,
  legendCount,
  MAX_CHART_SERIES,
  MAX_CHART_TEXT,
  type MixedType,
  seriesType,
  sourcesOf,
  usualClearness,
} from '../../../workbook/sheet/charts';
import { cellCount } from '../area';
import { drawingColor, type Palette } from '../color';
import { readDrawnFill } from '../drawn-fill';
import { boolAttr, child, childrenOf, numAttr, type XmlNode } from '../xml';
import { readErrors, type ReadingExtras, readLinks, readTrends } from './extras';
import { axisNumber, inOrder, namesAxis, PLOTS, readPlots, valueAxes } from './layout';
import { isSet, readLine } from './lines';
import {
  clearOf,
  fillOf,
  readBars,
  readBubbles,
  readCard,
  readCardFills,
  readPoints,
  readSlices,
  readTable,
  readUnlisted,
  some,
} from './looks';
import {
  type ChartNumbers,
  crossesElsewhere,
  isBackwards,
  isHidden,
  isOpposite,
  partsOf,
  readLabels,
  readNames,
  readValueAxis,
  type ReadingChart,
} from './numbers';
import { hasDepth } from './plots';
import {
  blockOf,
  cachedPoints,
  cellsAt,
  type ChartContext,
  cut,
  dataOf,
  formatIn,
  numbersFor,
  readSeries,
  type Series,
} from './series';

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
 * Read a chart, or null when the app has no chart like it (a surface chart,
 * …). `exact` is false when some of what it shows was left out.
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
    !known.some(hasPicture) &&
    plots.every((own) => own.axis < 2 && own.stacked === (own.type === type ? stacked : undefined)) &&
    // Data the chart keeps for itself no longer follows the cells it came from.
    (block !== null || series.every((s) => s.isFollowed));
  const title = shownTitle(chart, all);
  const looks = looksOf(root!, plots, type, { count: data.categories.length, isTitled: !!title }, ctx);
  const isVaried = colorsCategories({ type, ...looks }, series.length);
  const spec: ChartSpec = {
    type,
    ...(block ?? (series.some(hasCells) ? { series: series.map((s) => s.cells) } : { data })),
    ...(ctx.shownOnly && series.some(hasCells) ? { shownOnly: true } : {}),
    ...arrangement(type, stacked, names),
    ...(isMix || hasPlaces(type) ? mixture(type, shown) : {}),
    ...(title ? { title: title.slice(0, MAX_CHART_TEXT) } : {}),
    ...axisTitles(names, axes, type),
    ...numbers,
    ...looks,
    ...extrasOf(known.slice(0, series.length), plots, { ...numbers, isVaried }, ctx),
  };
  Object.assign(
    spec,
    fillsOf(
      spec,
      isVaried,
      shown.slice(0, series.length),
      seriesColors(isVaried, series, data, ctx.palette),
      ctx.palette,
    ),
  );
  Object.assign(
    spec,
    legendOf(chart, isRound(type), legendCount(spec, series.length, data.categories.length)),
  );
  const lines = linesFor(
    type,
    known
      .slice(0, series.length)
      .map(({ node, plot }) => (isLined(plot.type) ? readLine(node, plot.node, ctx.isLater) : null)),
  );
  if (lines) {
    spec.lines = lines;
  }
  return chartSpecValid(spec) ? { spec, exact } : null;
}

/** What the `series` of a chart are filled with, or its categories where `isVaried`: with `colors`. */
function fillsOf(
  spec: ChartSpec,
  isVaried: boolean,
  series: ReadonlyArray<{ node: XmlNode; plot: Plot }>,
  colors: string[],
  palette: Palette,
): Partial<ChartSpec> {
  const unpainted = unpaintedIn(isVaried, spec, series, palette);
  // Areas and bubbles let what is behind them show through, as the first ones that are filled do.
  const seen = series.find(
    ({ node, plot }) =>
      usualClearness(spec, plot.type) > 0 && fillOf(child(node, 'spPr'), palette) !== 'none',
  );
  const clear = seen && clearOf(child(seen.node, 'spPr'));
  const fills = drawnFills(isVaried, series, colors.length, palette);
  return {
    ...(colors.some((color, i) => color !== chartColor(spec, i)) ? { colors } : {}),
    ...(fills.length > 0 ? { fills } : {}),
    ...(unpainted.length > 0 ? { unpainted } : {}),
    ...(seen && clear !== undefined && clear !== usualClearness(spec, seen.plot.type) ? { clear } : {}),
  };
}

/** Whether a series is filled with a picture. */
const hasPicture = ({ node }: { node: XmlNode }): boolean =>
  child(child(node, 'spPr'), 'blipFill') !== undefined;

/** How a chart with the plots `plots` and `count` categories looks, which shows a title or not. */
function looksOf(
  root: XmlNode,
  plots: readonly Plot[],
  type: ChartType,
  { count, isTitled }: { count: number; isTitled: boolean },
  { palette, isLater }: ChartContext,
): Partial<ChartSpec> {
  const chart = child(root, 'chart');
  const area = child(chart, 'plotArea')!;
  const [{ node, stacked }] = plots;
  const own = childrenOf(node, 'ser');
  const isBars = type === 'bar' || type === 'horizontalBar';
  const blanks = child(chart, 'dispBlanksAs')?.attrs.val ?? (isLater ? 'zero' : 'gap');
  const lined = plots.some((plot) => isLined(plot.type));
  const bars = plots.find((plot) => plot.type === 'bar' || plot.type === 'horizontalBar');
  const isVaried = isBars && plots.length === 1 && own.length === 1 && isSet(node, 'varyColors', isLater);
  const isDeep = plots.length === 1 && hasDepth(node.name) && (isBars || type === 'pie');
  return (
    some<Partial<ChartSpec>>({
      varied: isVaried ? true : undefined,
      blanks: lined && (blanks === 'zero' || blanks === 'span') ? blanks : undefined,
      filled: child(node, 'radarStyle')?.attrs.val === 'filled' ? true : undefined,
      depth: isDeep ? true : undefined,
      bars: readBars(bars?.node, bars?.type === type ? stacked : undefined),
      slices: isRound(type) ? readSlices(node, own[0], type, count, child(chart, 'view3D')) : undefined,
      bubbles: type === 'bubble' ? readBubbles(node) : undefined,
      card: readCard(root, area, isTitled, palette),
      ...readCardFills(root, area, palette),
      table: hasTable({ type, table: {} }) ? readTable(area, isLater) : undefined,
    }) ?? {}
  );
}

/** What the chart draws beside the values of its series, and what some of these have of their own. */
function extrasOf(
  series: ReadonlyArray<{ node: XmlNode; plot: Plot }>,
  plots: readonly Plot[],
  { dataLabels, labels, isVaried }: ChartNumbers & { isVaried: boolean },
  ctx: ChartContext,
): Partial<ChartSpec> {
  const { palette, isLater } = ctx;
  const reading: ReadingExtras = { palette, isLater, cellsIn: (node) => cellsAt(node, ctx) };
  /** What each series has some of, up to the last one that has; undefined when none has. */
  const each = <T>(read: (node: XmlNode, plot: Plot, i: number) => T[]): Array<T[] | null> | undefined => {
    const all = series.map(({ node, plot }, i) => read(node, plot, i));
    const count = all.reduce((last, own, i) => (own.length > 0 ? i + 1 : last), 0);
    return count === 0 ? undefined : all.slice(0, count).map((own) => (own.length > 0 ? own : null));
  };
  const lines = plots.filter(({ type }) => type === 'line' || type === 'area').map(({ node }) => node);
  return (
    some<Partial<ChartSpec>>({
      trends: each((node) => readTrends(node, reading)),
      errors: each((node) => readErrors(node, reading)),
      links: readLinks(lines, palette),
      points: each((node, { type }, i) =>
        readPoints(
          node,
          labelPartsOf({ type, dataLabels, labels }, i).length > 0,
          !isVaried,
          palette,
          (label) => partsOf(label, isRound(type)).length > 0,
        ),
      ),
    }) ?? {}
  );
}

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
      ...(hasPlaces(type) ? { lower: all.find((axis) => idsOf(axis).includes(idsOf(node)[0])) } : {}),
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
  const isTogether =
    isMix || plots.length === 1 || (hasPlaces(type) && plots.every((own) => own.type === type));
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

/** The axes and labels of a chart with the plots and series `shown`, and whether they say all the file does. */
function numbersOf(
  names: XmlNode | undefined,
  axes: readonly XmlNode[],
  { type, stacked }: Pick<Plot, 'type' | 'stacked'>,
  shown: ReadonlyArray<{ node: XmlNode; plot: Plot }>,
  ctx: ChartContext,
): { own: ChartNumbers; exact: boolean } {
  const reading: ReadingChart = { language: ctx.cells.displayLanguage, isLater: ctx.isLater };
  // A pie shows the first series only.
  const series = (type === 'pie' ? shown.slice(0, 1) : shown).map(({ node, plot }) => ({
    node,
    plot: plot.node,
    kind: plot.type,
    isStacked: plot.stacked !== undefined && plot.type === type,
  }));
  const labels = readLabels(series, type, reading.language);
  if (isRound(type)) {
    return { own: labels, exact: true };
  }
  const [first, second] = [0, 1].map((n) => {
    const hasShares =
      stacked === 'percent' && shown.some(({ plot }) => plot.axis === n && plot.type === type);
    const { reverse, ...axis } = readValueAxis(axes[n], n > 0, hasShares, reading);
    return reverse && type !== 'radar' ? { ...axis, reverse } : axis;
  });
  const isPlaced = hasPlaces(type);
  const { format, ...lower }: LowerAxis = isPlaced
    ? readValueAxis(names, false, false, reading)
    : readNames(names, reading);
  // The way the lower axis runs is that of the chart.
  delete lower.reverse;
  const { lines, ...others } = lower;
  // A radar chart always has lines from its middle.
  const xAxis: LowerAxis = lines && type !== 'radar' ? lower : others;
  // Without a format, the names are as they would be anyway, unless the cells have one.
  const isOwn =
    format ||
    (format === null &&
      (isPlaced || shown.some(({ node, plot }) => formatIn(numbersFor(node, plot.type), ctx))));
  const side = (axis: XmlNode | undefined, crossed: XmlNode | undefined): { opposite?: true } =>
    type !== 'radar' && axis && !isHidden(axis, ctx.isLater) && isOpposite(axis, crossed)
      ? { opposite: true }
      : {};
  const set = <T extends object>(key: keyof ChartNumbers, own: T): ChartNumbers =>
    Object.keys(own).length > 0 ? { [key]: own } : {};
  return {
    own: {
      ...labels,
      ...set('xAxis', { ...xAxis, ...(isOwn ? { format } : {}), ...side(names, axes[0]) }),
      ...set('yAxis', { ...first, ...(axes.length > 1 ? {} : side(axes[0], names)) }),
      ...(hasSides(type) ? set('y2Axis', second) : {}),
    },
    exact:
      !(type === 'radar' && axes.slice(0, 1).some(isBackwards)) &&
      !(crossesElsewhere(names) && shown.some(({ plot }) => isBar(plot.type) || plot.type === 'area')) &&
      !shown.some(({ plot }) => plot.lower && plot.lower !== names && !isHidden(plot.lower, ctx.isLater)),
  };
}

// ----- Looks -----

/** The places of the legend other than at the right, as the format calls them. */
export const LEGEND_PLACES: Readonly<Record<Exclude<ChartSpec['legend'], 'none' | undefined>, string>> = {
  left: 'l',
  top: 't',
  bottom: 'b',
};

/** The legend of a chart that has `count` names for it. */
function legendOf(
  chart: XmlNode,
  isPie: boolean,
  count: number,
): Pick<ChartSpec, 'legend' | 'legendAlways' | 'unlisted'> {
  const legend = child(chart, 'legend');
  if (!legend) {
    // The app shows none for one series anyway.
    return isPie || count > 1 ? { legend: 'none' } : {};
  }
  const position = child(legend, 'legendPos')?.attrs.val ?? 'r';
  const [own] = Object.entries(LEGEND_PLACES).find(([, place]) => place === position) ?? [];
  const unlisted = readUnlisted(legend, count);
  return {
    ...(own ? { legend: own as ChartSpec['legend'] } : {}),
    ...(count === 1 ? { legendAlways: true } : {}),
    ...(unlisted.length > 0 ? { unlisted } : {}),
  };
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

/** How often the colors of a theme go around for `count` marks, and how much darker or lighter each time makes them. */
function accents(palette: Palette, count: number): (index: number) => string {
  const cycles = Math.max(1, Math.ceil(count / 6));
  return (index) => {
    const own = `#${palette.theme[4 + (index % 6)] ?? '4472c4'}`.toLowerCase();
    // From 70% darker to 70% lighter, evenly.
    const by = ((Math.floor(index / 6) + 1) / (cycles + 1)) * 1.4 - 0.7;
    return Math.abs(by) < 1e-9 ? own : shaded(own, by);
  };
}

/** What the `count` series, or categories where `isVaried`, have in place of one color, up to the last one that has some. */
function drawnFills(
  isVaried: boolean,
  series: ReadonlyArray<{ node: XmlNode }>,
  count: number,
  palette: Palette,
): Array<DrawnFill | null> {
  const fillIn = (node: XmlNode | undefined): DrawnFill | null => readDrawnFill(child(node, 'spPr'), palette);
  const points = new Map(
    childrenOf(series[0]?.node, 'dPt')
      .filter((point) => isVaried && fillOf(child(point, 'spPr'), palette) !== null)
      .map((point) => [numAttr(child(point, 'idx')?.attrs.val), point]),
  );
  const all = Array.from({ length: count }, (_, i) =>
    fillIn(isVaried ? (points.get(i) ?? series[0]?.node) : series[i]?.node),
  );
  while (all.length > 0 && all[all.length - 1] === null) all.pop();
  return all;
}

/** The numbers of the series, or of the categories where `isVaried`, that have neither a color nor a line around them. */
function unpaintedIn(
  isVaried: boolean,
  spec: ChartSpec,
  series: ReadonlyArray<{ node: XmlNode }>,
  palette: Palette,
): number[] {
  const isNone = (node: XmlNode): boolean => {
    const props = child(node, 'spPr');
    const line = fillOf(child(props, 'ln'), palette);
    return fillOf(props, palette) === 'none' && (line === null || line === 'none');
  };
  if (!isVaried) {
    return series.flatMap(({ node }, i) => {
      const isLine = isLined(seriesType(spec, i)) && !isFilled(spec);
      return !isLine && isNone(node) ? [i] : [];
    });
  }
  const points = childrenOf(series[0]?.node, 'dPt').filter(isNone);
  return points.map((point) => numAttr(child(point, 'idx')?.attrs.val) ?? 0).sort((a, b) => a - b);
}

/** The color of each series, or of each category where `isVaried`: its own, or the theme's in order, as the format fills them in. */
function seriesColors(
  isVaried: boolean,
  series: readonly Series[],
  data: ChartData,
  palette: Palette,
): string[] {
  const own = (node: XmlNode | undefined): string | null => {
    const props = child(node, 'spPr');
    const fill = fillOf(props, palette);
    return fill !== null && fill !== 'none'
      ? fill
      : drawingColor(child(child(props, 'ln'), 'solidFill'), palette);
  };
  // A line that is not drawn has the color of its marks.
  const ofSeries = ({ node }: Series): string | null => own(node) ?? own(child(node, 'marker'));
  if (!isVaried) {
    const places = series.map((s, i) => numAttr(child(s.node, 'idx')?.attrs.val) ?? i);
    const accent = accents(palette, Math.max(0, ...places) + 1);
    return series.map((s, i) => ofSeries(s) ?? accent(places[i]));
  }
  const points = new Map(
    childrenOf(series[0]?.node, 'dPt').map((pt) => [numAttr(child(pt, 'idx')?.attrs.val), own(pt)]),
  );
  // Slices whose cells are hidden have a color all the same.
  const cells = series[0]?.valueArea ? cellCount(series[0].valueArea) : 0;
  const count = Math.max(data.categories.length, cells, ...[...points.keys()].map((at) => (at ?? -1) + 1));
  const accent = accents(palette, data.categories.length);
  const all = series[0] ? own(series[0].node) : null;
  return Array.from(
    { length: Math.min(count, MAX_CHART_SERIES) },
    (_, i) => points.get(i) ?? all ?? accent(i),
  );
}
