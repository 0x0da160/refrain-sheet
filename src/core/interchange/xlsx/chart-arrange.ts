// SPDX-License-Identifier: MIT
/**
 * Changes to how the plots of a chart part are arranged: bars that stand or
 * lie, series next to or on top of each other, and categories that run the
 * other way. The plots and the axes stay the file's own.
 */
import type { ChartSpec } from '../../workbook/sheet-charts';
import { barDirection, directionOf, grouping, STACKED_OVERLAP, val, valueFormat } from './chart-write';
import { attrOf, mapElements, onTag } from './moved-xml';
import type { Fitting } from './object-patch';
import { onChild, putTogether, takeApart, withAttr, within } from './raw-xml';

const BAR_PLOTS = ['barChart', 'bar3DChart'];
const isBars = ({ type }: ChartSpec): boolean => type === 'bar' || type === 'horizontalBar';

/** Whether bars that become the type of `now` do so in the plots they are in, those called `plots`. */
export const canTurn = (before: ChartSpec, now: ChartSpec, plots: readonly string[]): boolean =>
  isBars(before) && isBars(now) && plots.every((name) => BAR_PLOTS.includes(name));

const PLOT_ORDER = [
  ...['barDir', 'grouping', 'varyColors', 'ser', 'dLbls', 'gapWidth', 'overlap', 'serLines', 'dropLines'],
  ...['hiLowLines', 'upDownBars', 'marker', 'smooth', 'gapDepth', 'shape', 'axId', 'extLst'],
];
export const AXIS_ORDER = [
  ...['axId', 'scaling', 'delete', 'axPos', 'majorGridlines', 'minorGridlines', 'title', 'numFmt'],
  ...['majorTickMark', 'minorTickMark', 'tickLblPos', 'spPr', 'txPr', 'crossAx', 'crosses'],
];
const SCALING_ORDER = ['logBase', 'orientation', 'max', 'min', 'extLst'];
/** The side of an axis when what stood lies, or the other way round. */
const TURNED: Readonly<Record<string, string>> = { b: 'l', l: 'b', t: 'r', r: 't' };

/** What is other about how a chart is arranged. */
interface Change {
  before: ChartSpec;
  now: ChartSpec;
  /** Whether the bars that stood lie now, or the other way round. */
  isTurned: boolean;
  isRestacked: boolean;
  /** Whether the axis of the categories runs the other way. */
  isReversed: boolean;
  fitting: Fitting;
}

/** The plot area `area`, of a chart that is `before`, arranged as `now` says. Its series are those of its first plot. */
export function arranged(area: string, before: ChartSpec, now: ChartSpec, fitting: Fitting): string {
  const change: Change = {
    before,
    now,
    isTurned: before.type !== now.type,
    isRestacked: before.stacked !== now.stacked,
    isReversed: directionOf(before) !== directionOf(now),
    fitting,
  };
  if (!change.isTurned && !change.isRestacked && !change.isReversed) {
    return area;
  }
  const { tag, children } = takeApart(area);
  const first = children.findIndex(({ name }) => name.endsWith('Chart'));
  const made = children.map(({ name, xml }, i) => {
    if (/^(?:cat|date|val)Ax$/.test(name)) {
      return { name, xml: axisOf(xml, name === 'valAx', change) };
    }
    const turned = change.isTurned && BAR_PLOTS.includes(name) ? turnedPlot(xml, change) : xml;
    return { name, xml: change.isRestacked && i === first ? restacked(turned, name, change) : turned };
  });
  return putTogether({ tag, children: made });
}

const turnedPlot = (plot: string, { now, fitting }: Change): string =>
  onChild(plot, PLOT_ORDER, 'barDir', () => fitting.child(barDirection(now)));

function restacked(plot: string, name: string, { before, now, fitting }: Change): string {
  const grouped = onChild(plot, PLOT_ORDER, 'grouping', () => fitting.child(grouping(now)));
  // Bars in a stack lie on each other. Out of it they keep the distance they have.
  const isStack = now.stacked !== undefined;
  return name !== 'barChart' || isStack === (before.stacked !== undefined)
    ? grouped
    : onChild(grouped, PLOT_ORDER, 'overlap', () => (isStack ? fitting.child(STACKED_OVERLAP) : null));
}

function axisOf(xml: string, isValues: boolean, change: Change): string {
  const { before, now, fitting } = change;
  let axis = xml;
  if (change.isTurned) {
    axis = within(axis, 'axPos', (own) =>
      onTag(own, (tag) => withAttr(tag, 'val', TURNED[attrOf(own, 'val') ?? ''])),
    );
    // A title turned for the side it was at is not for this one.
    axis = within(axis, 'title', unturned);
  }
  if (change.isReversed && !isValues) {
    axis = onChild(axis, AXIS_ORDER, 'scaling', (own) => ({
      name: 'scaling',
      xml: onChild(own ?? fitting.fit('<c:scaling/>'), SCALING_ORDER, 'orientation', () =>
        fitting.child(val('orientation', directionOf(now))),
      ),
    }));
  }
  if (change.isReversed && isValues) {
    // It crosses the other axis at the other end now, which is where it was.
    axis = onChild(axis, AXIS_ORDER, ['crosses', 'crossesAt'], (own) =>
      fitting.child(val('crosses', own !== null && attrOf(own, 'val') === 'max' ? 'autoZero' : 'max')),
    );
  }
  return isValues && valueFormat(before) !== valueFormat(now)
    ? onChild(axis, AXIS_ORDER, 'numFmt', () => fitting.child(valueFormat(now)))
    : axis;
}

const unturned = (title: string): string => {
  const plain = (own: string): string =>
    onTag(own, (tag) => withAttr(withAttr(tag, 'rot', undefined), 'vert', undefined));
  return mapElements(title, new Map([['bodyPr', plain]]));
};
