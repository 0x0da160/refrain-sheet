// SPDX-License-Identifier: MIT
/**
 * Changes to how the plots of a chart part are arranged: bars that stand or
 * lie, series next to or on top of each other, and categories that run the
 * other way. The plots and the axes stay the file's own.
 */
import { type ChartSpec, seriesOn, stackOf } from '../../workbook/sheet-charts';
import type { Plot, PlotArea } from './chart-plots';
import {
  barDirection,
  crossBetween,
  directionOf,
  grouping,
  STACKED_OVERLAP,
  val,
  valueFormat,
} from './chart-write';
import { attrOf, mapElements, onTag } from './moved-xml';
import type { Fitting } from './object-patch';
import { onChild, pieceOf, withAttr, within } from './raw-xml';

const BAR_PLOTS = ['barChart', 'bar3DChart'];
const isBars = ({ type }: Pick<ChartSpec, 'type'>): boolean => type === 'bar' || type === 'horizontalBar';

/** Whether bars that become the type of `now` do so in the plots they are in, those called `plots`. */
export const canTurn = (before: ChartSpec, now: ChartSpec, plots: readonly string[]): boolean =>
  isBars(before) && isBars(now) && plots.every((name) => BAR_PLOTS.includes(name));

const PLOT_ORDER = [
  ...['barDir', 'grouping', 'varyColors', 'ser', 'dLbls', 'gapWidth', 'overlap', 'serLines', 'dropLines'],
  ...['hiLowLines', 'upDownBars', 'marker', 'smooth', 'gapDepth', 'shape', 'axId', 'extLst'],
];
export const AXIS_ORDER = [
  ...['axId', 'scaling', 'delete', 'axPos', 'majorGridlines', 'minorGridlines', 'title', 'numFmt'],
  ...['majorTickMark', 'minorTickMark', 'tickLblPos', 'spPr', 'txPr', 'crossAx', 'crosses', 'crossesAt'],
  ...['crossBetween', 'majorUnit', 'minorUnit', 'dispUnits', 'auto', 'lblOffset', 'noMultiLvlLbl', 'extLst'],
];
const SCALING_ORDER = ['logBase', 'orientation', 'max', 'min', 'extLst'];
/** The side of an axis when what stood lies, or the other way round. */
const TURNED: Readonly<Record<string, string>> = { b: 'l', l: 'b', t: 'r', r: 't' };

/** A chart and how many series it has. */
interface Counted {
  spec: ChartSpec;
  count: number;
}

/** What is other about how a chart is arranged. */
interface Change {
  before: Counted;
  now: Counted;
  /** Whether the bars that stood lie now, or the other way round. */
  isTurned: boolean;
  /** Whether the axis of the categories runs the other way. */
  isReversed: boolean;
  fitting: Fitting;
}

/**
 * Arrange the plots and axes of `area`, of a chart that is `before`, as `now`
 * says. Series of another type or axis go to their plots after that.
 */
export function arrange(area: PlotArea, before: Counted, now: Counted, fitting: Fitting): void {
  const change: Change = {
    before,
    now,
    isTurned: canTurn(before.spec, now.spec, []) && before.spec.type !== now.spec.type,
    isReversed: directionOf(before.spec) !== directionOf(now.spec),
    fitting,
  };
  area.changeAxes(({ name, xml }) => {
    const id = attrOf(pieceOf(xml, 'axId') ?? '', 'val') ?? '';
    return axisOf(xml, name === 'valAx' ? area.valueAxes.indexOf(id) : null, change);
  });
  for (const plot of area.plots.filter(({ isKnown }) => isKnown)) {
    area.changePlot(plot, (own) => {
      const isTurned = change.isTurned && BAR_PLOTS.includes(plot.name);
      const turned = isTurned
        ? onChild(own, PLOT_ORDER, 'barDir', () => fitting.child(barDirection(now.spec)))
        : own;
      return restacked(turned, plot, change);
    });
    if (change.isTurned && isBars(plot)) plot.type = now.spec.type;
  }
}

function restacked(plot: string, { name, type }: Plot, { before, now, isTurned, fitting }: Change): string {
  const was = stackOf(before.spec, type);
  const is = isTurned ? now.spec.stacked : stackOf(now.spec, type);
  if (was === is) {
    return plot;
  }
  const grouped = onChild(plot, PLOT_ORDER, 'grouping', () => fitting.child(grouping(type, is)));
  // Bars in a stack lie on each other. Out of it they keep the distance they have.
  const isStack = is !== undefined;
  return name !== 'barChart' || isStack === (was !== undefined)
    ? grouped
    : onChild(grouped, PLOT_ORDER, 'overlap', () => (isStack ? fitting.child(STACKED_OVERLAP) : null));
}

/** The axis `xml`; `n` is its number when it is one of the values, and null when it is not. */
function axisOf(xml: string, n: number | null, change: Change): string {
  const { before, now, fitting } = change;
  const isValues = n !== null;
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
        fitting.child(val('orientation', directionOf(now.spec))),
      ),
    }));
  }
  if (change.isReversed && isValues) {
    // It crosses the other axis at the other end now, which is where it was.
    axis = onChild(axis, AXIS_ORDER, ['crosses', 'crossesAt'], (own) =>
      fitting.child(val('crosses', own !== null && attrOf(own, 'val') === 'max' ? 'autoZero' : 'max')),
    );
  }
  if (n === null || n < 0) {
    return axis;
  }
  const of = (own: (chart: Counted) => string): string | null => (own(before) === own(now) ? null : own(now));
  const format = of(({ spec, count }) => valueFormat(spec, seriesOn(spec, count, n > 0)));
  const between = of(({ spec, count }) => crossBetween(spec, count));
  if (format) axis = onChild(axis, AXIS_ORDER, 'numFmt', () => fitting.child(format));
  return between ? onChild(axis, AXIS_ORDER, 'crossBetween', () => fitting.child(between)) : axis;
}

const unturned = (title: string): string => {
  const plain = (own: string): string =>
    onTag(own, (tag) => withAttr(withAttr(tag, 'rot', undefined), 'vert', undefined));
  return mapElements(title, new Map([['bodyPr', plain]]));
};
