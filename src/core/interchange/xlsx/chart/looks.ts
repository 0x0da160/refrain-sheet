// SPDX-License-Identifier: MIT
/**
 * How a chart part looks as a whole and in its single values
 * (`src/core/workbook/chart/looks.ts`): what is behind it, how wide its bars
 * are, where its slices begin, and the colors and labels that some values have
 * of their own.
 */
import {
  type ChartBars,
  type ChartBubbles,
  type ChartCard,
  type ChartPoint,
  type ChartSlices,
  type ChartTable,
  MAX_APART,
  MAX_BAR_GAP,
  MAX_BUBBLE_SCALE,
  MAX_HOLE,
} from '../../../workbook/chart/looks';
import {
  type ChartSpec,
  type ChartType,
  MAX_CHART_CATEGORIES,
  MAX_CHART_TEXT,
} from '../../../workbook/sheet/charts';
import { drawingColor, type Palette } from '../color';
import { readDrawnFill } from '../drawn-fill';
import { child, childrenOf, descend, descendants, numAttr, type XmlNode } from '../xml';
import { isSet } from './lines';
import { readTexts } from './texts';

const limited = (n: number, low: number, high: number): number => Math.min(high, Math.max(low, n));

const numberAt = (node: XmlNode | undefined, name: string): number | null =>
  numAttr(child(node, name)?.attrs.val);

/** Only what is set in `own`; undefined when nothing is. */
export function some<T extends object>(own: T): T | undefined {
  const set = Object.entries(own).filter(([, value]) => value !== undefined);
  return set.length > 0 ? (Object.fromEntries(set) as T) : undefined;
}

// ----- The whole chart -----

/** The color that `props` fill something with: that of a pattern, and the first one where it runs into another. */
export function fillOf(props: XmlNode | undefined, palette: Palette): string | null {
  if (child(props, 'noFill')) {
    return 'none';
  }
  const gradient = childrenOf(descend(props, 'gradFill', 'gsLst'), 'gs')[0];
  return drawingColor(child(props, 'solidFill') ?? gradient ?? descend(props, 'pattFill', 'fgClr'), palette);
}

/** How much of what is behind it a thing with the looks `props` lets through, in percent. */
export function clearOf(props: XmlNode | undefined): number {
  const alpha = numberAt(child(props, 'solidFill')?.children[0], 'alpha');
  return child(props, 'noFill') ? 100 : alpha === null ? 0 : limited(Math.round(100 - alpha / 1000), 0, 100);
}

/** What is behind the marks and around the chart with the root `root`, and the looks of its texts. */
export function readCard(
  root: XmlNode,
  area: XmlNode,
  isTitled: boolean,
  palette: Palette,
): ChartCard | undefined {
  const props = child(root, 'spPr');
  const fill = fillOf(props, palette);
  const plot = fillOf(child(area, 'spPr'), palette);
  const line = fillOf(child(props, 'ln'), palette);
  return some<ChartCard>({
    fill: fill === null || fill === '#ffffff' ? undefined : fill,
    line: line ?? undefined,
    plot: plot === null || plot === 'none' || plot === (fill ?? '#ffffff') ? undefined : plot,
    ...readTexts(root, isTitled, palette),
  });
}

/** What the whole card of a chart and the part behind its marks are filled with, where that is not one color. */
export function readCardFills(
  root: XmlNode,
  area: XmlNode,
  palette: Palette,
): Pick<ChartSpec, 'cardFill' | 'plotFill'> {
  const [cardFill, plotFill] = [root, area].map((node) => readDrawnFill(child(node, 'spPr'), palette));
  return { cardFill: cardFill ?? undefined, plotFill: plotFill ?? undefined };
}

/** What a table of the values has besides these: the keys of the legend, and lines. */
export const TABLE_FLAGS: Readonly<Record<keyof ChartTable, string>> = {
  rows: 'showHorzBorder',
  columns: 'showVertBorder',
  outline: 'showOutline',
  keys: 'showKeys',
};

/** The table of the values in the plot area `area`. */
export function readTable(area: XmlNode, isLater: boolean): ChartTable | undefined {
  const table = child(area, 'dTable');
  return (
    table &&
    Object.fromEntries(
      Object.entries(TABLE_FLAGS).flatMap(([key, name]) =>
        isSet(table, name, isLater) ? [[key, true]] : [],
      ),
    )
  );
}

/** The distances that the app gives the bars it writes, which are the usual ones here too. */
export const USUAL_GAP = 60;
/** The distance of bars in the format that says none. */
const FORMAT_GAP = 150;

export function readBars(plot: XmlNode | undefined, stacked: ChartSpec['stacked']): ChartBars | undefined {
  if (!plot) {
    return undefined;
  }
  const gap = limited(numberAt(plot, 'gapWidth') ?? FORMAT_GAP, 0, MAX_BAR_GAP);
  const usual = stacked ? 100 : 0;
  // Bodies have no such setting.
  const overlap = plot.name === 'bar3DChart' ? usual : limited(numberAt(plot, 'overlap') ?? 0, -100, 100);
  return gap === USUAL_GAP && overlap === usual
    ? undefined
    : some<ChartBars>({ gap, overlap: overlap === usual ? undefined : overlap });
}

/** How wide the hole of a doughnut is that the app writes, and that of one in the format that says nothing. */
export const USUAL_HOLE = 55;
const FORMAT_HOLE = 10;

/** Where the slices of `plot` begin and how far they are moved out; `count` is that of them. */
export function readSlices(
  plot: XmlNode,
  series: XmlNode | undefined,
  type: ChartType,
  count: number,
  view: XmlNode | undefined,
): ChartSlices | undefined {
  // A pie with depth is turned as a whole.
  const start = numberAt(plot, 'firstSliceAng') ?? numberAt(view, 'rotY') ?? 0;
  const hole = type === 'doughnut' ? limited(numberAt(plot, 'holeSize') ?? FORMAT_HOLE, 1, MAX_HOLE) : null;
  const all = numberAt(series, 'explosion') ?? 0;
  const own = new Map(
    childrenOf(series, 'dPt').map((point) => [numberAt(point, 'idx'), numberAt(point, 'explosion')]),
  );
  const apart = Array.from({ length: Math.min(count, MAX_CHART_CATEGORIES) }, (_, i) =>
    limited(own.get(i) ?? all, 0, MAX_APART),
  );
  while (apart.length > 0 && apart[apart.length - 1] === 0) apart.pop();
  return some<ChartSlices>({
    start: start % 360 === 0 ? undefined : ((start % 360) + 360) % 360,
    hole: hole === null || hole === USUAL_HOLE ? undefined : hole,
    apart: apart.length > 0 ? apart : undefined,
  });
}

export function readBubbles(plot: XmlNode): ChartBubbles | undefined {
  const scale = numberAt(plot, 'bubbleScale') ?? 100;
  return some<ChartBubbles>({
    scale: scale === 100 ? undefined : limited(scale, 1, MAX_BUBBLE_SCALE),
    byWidth: child(plot, 'sizeRepresents')?.attrs.val === 'w' ? true : undefined,
  });
}

/** The numbers of the names that the legend leaves out, of those there are. */
export const readUnlisted = (legend: XmlNode | undefined, count: number): number[] => [
  ...new Set(
    childrenOf(legend, 'legendEntry')
      .filter((entry) => isSet(entry, 'delete', false))
      .map((entry) => numberAt(entry, 'idx') ?? -1)
      .filter((at) => at >= 0 && at < count)
      .sort((a, b) => a - b),
  ),
];

// ----- Single values -----

/** The text of the label `node`, where one of the fields for cells beside the values says what `cells` have. */
function labelText(node: XmlNode, cells: ReadonlyMap<number | null, string>, at: number): string {
  return childrenOf(child(child(node, 'tx'), 'rich'), 'p')
    .map((paragraph) =>
      paragraph.children
        .map((run) => {
          const text = child(run, 't')?.text ?? (run.name === 'br' ? ' ' : '');
          return run.name === 'fld' && run.attrs.type === 'CELLRANGE' ? (cells.get(at) ?? '') : text;
        })
        .join(''),
    )
    .join(' ')
    .trim()
    .slice(0, MAX_CHART_TEXT);
}

/**
 * What the values of the series `node` have of their own. Whether a value has
 * a label counts only where that is not what the series has, `isLabelled`.
 */
export function readPoints(
  node: XmlNode,
  isLabelled: boolean,
  hasColors: boolean,
  palette: Palette,
  isShown: (label: XmlNode) => boolean,
): ChartPoint[] {
  const points = new Map<number, ChartPoint>();
  const add = (at: number | null, own: Omit<ChartPoint, 'at'>): void => {
    if (at !== null && Number.isInteger(at) && at >= 0 && at < MAX_CHART_CATEGORIES) {
      points.set(at, { at, ...points.get(at), ...own });
    }
  };
  for (const point of hasColors ? childrenOf(node, 'dPt') : []) {
    const props = child(point, 'spPr');
    const line = child(props, 'ln');
    const marker = child(child(point, 'marker'), 'spPr');
    // Marks that are lines have the color of these.
    const paints = [props, marker, child(marker, 'ln'), line].map((own) => fillOf(own, palette));
    const color = paints.find((own) => own !== null && own !== 'none');
    const fill = color === paints[0] ? readDrawnFill(props, palette) : null;
    if (color) add(numberAt(point, 'idx'), { color, ...(fill ? { fill } : {}) });
  }
  const labels = childrenOf(child(node, 'dLbls'), 'dLbl');
  const stored = labels.length > 0 ? descendants(child(node, 'extLst'), 'dlblRangeCache')[0] : undefined;
  const cells = new Map(
    childrenOf(stored, 'pt').map((pt) => [numAttr(pt.attrs.idx), child(pt, 'v')?.text ?? '']),
  );
  for (const label of labels) {
    const at = numberAt(label, 'idx');
    const text = at === null ? '' : labelText(label, cells, at);
    const own = isSet(label, 'delete', false) ? false : text !== '' ? text : isShown(label);
    if (own !== isLabelled) add(at, { label: own });
  }
  return [...points.values()].sort((a, b) => a.at - b.at);
}
