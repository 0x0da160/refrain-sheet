// SPDX-License-Identifier: MIT
/**
 * Changes to how the plots of a chart part are arranged: bars that stand or
 * lie, series next to or on top of each other, and categories that run the
 * other way. The plots and the axes stay the file's own.
 */
import type { ChartAxis } from '../../../workbook/chart/axes';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import { type ChartSpec, hasDates, hasPlaces, stackOf, valueAxisOf } from '../../../workbook/sheet/charts';
import type { Plot, PlotArea } from './plots';
import {
  barDirection,
  crossBetween,
  crossesAtEnd,
  directionOf,
  GRID_LINES,
  grouping,
  MINOR_LINES,
  namesFormat,
  namesPlace,
  overlapXml,
  unitXml,
  val,
  valueFormat,
} from './write';
import { attrOf, mapElements, onTag } from '../move/xml';
import type { Fitting } from '../patch/fitting';
import { onChild, pieceOf, putTogether, takeApart, withAttr, within } from '../raw-xml';

const BAR_PLOTS = ['barChart', 'bar3DChart'];
const isBars = ({ type }: Pick<ChartSpec, 'type'>): boolean => type === 'bar' || type === 'horizontalBar';

/** Whether bars that become the type of `now` do so in the plots they are in, those called `plots`. */
export const canTurn = (before: ChartSpec, now: ChartSpec, plots: readonly string[]): boolean =>
  isBars(before) && isBars(now) && plots.every((name) => BAR_PLOTS.includes(name));

export const PLOT_ORDER = [
  'radarStyle',
  ...[
    'scatterStyle',
    'barDir',
    'grouping',
    'varyColors',
    'ser',
    'dLbls',
    'gapWidth',
    'overlap',
    'serLines',
    'dropLines',
  ],
  ...['hiLowLines', 'upDownBars', 'marker', 'smooth', 'gapDepth', 'shape', 'firstSliceAng', 'holeSize'],
  ...['bubble3D', 'bubbleScale', 'showNegBubbles', 'sizeRepresents', 'axId', 'extLst'],
];
export const AXIS_ORDER = [
  ...['axId', 'scaling', 'delete', 'axPos', 'majorGridlines', 'minorGridlines', 'title', 'numFmt'],
  ...['majorTickMark', 'minorTickMark', 'tickLblPos', 'spPr', 'txPr', 'crossAx', 'crosses', 'crossesAt'],
  ...['crossBetween', 'majorUnit', 'minorUnit', 'dispUnits', 'auto', 'lblOffset', 'noMultiLvlLbl', 'extLst'],
];
const SCALING_ORDER = ['logBase', 'orientation', 'max', 'min', 'extLst'];
/** The side of an axis when what stood lies, or the other way round. */
const TURNED: Readonly<Record<string, string>> = { b: 'l', l: 'b', t: 'r', r: 't' };

/** Where the numbers of an axis are when they do not go with it, at the other end. */
const OTHER_END: Readonly<Record<string, string>> = { low: 'high', high: 'low' };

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
  language: DisplayLanguageId;
}

/**
 * Arrange the plots and axes of `area`, of a chart that is `before`, as `now`
 * says. Series of another type or axis go to their plots after that.
 */
export function arrange(
  area: PlotArea,
  before: Counted,
  now: Counted,
  fitting: Fitting,
  language: DisplayLanguageId,
): void {
  const change: Change = {
    before,
    now,
    isTurned: canTurn(before.spec, now.spec, []) && before.spec.type !== now.spec.type,
    isReversed: directionOf(before.spec) !== directionOf(now.spec),
    fitting,
    language,
  };
  area.changeAxes(({ name, xml }) => {
    const id = attrOf(pieceOf(xml, 'axId') ?? '', 'val') ?? '';
    const isPlaces = area.placeAxes.includes(id);
    const n = name === 'valAx' && !isPlaces ? area.valueAxes.indexOf(id) : null;
    const axis = axisOf(xml, n, change);
    const isFirst = id === area.namesAxis;
    const own = isFirst ? namesOf(axis, change) : axis;
    return isPlaces ? placesOf(own, isFirst, change) : own;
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
  if (name !== 'barChart' || (is === undefined) === (was === undefined)) {
    return grouped;
  }
  const overlap = overlapXml(now.spec, isTurned ? now.spec.type : type);
  return onChild(grouped, PLOT_ORDER, 'overlap', () => (overlap === '' ? null : fitting.child(overlap)));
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
  const atEnd = [before, now].map(({ spec, count }) => crossesAtEnd(spec, count));
  if (isValues && (n === 0 ? atEnd[0] !== atEnd[1] : change.isReversed)) {
    // When the other axis runs the other way, crossing it at its other end is what leaves this one where it was.
    axis = onChild(axis, AXIS_ORDER, ['crosses', 'crossesAt'], (own) =>
      fitting.child(val('crosses', own !== null && attrOf(own, 'val') === 'max' ? 'autoZero' : 'max')),
    );
    axis = within(axis, 'tickLblPos', (own) =>
      onTag(own, (tag) => withAttr(tag, 'val', OTHER_END[attrOf(own, 'val') ?? ''] ?? attrOf(own, 'val')!)),
    );
  }
  if (n === null || n < 0) {
    return axis;
  }
  const of = (own: (chart: Counted) => string): string | null => (own(before) === own(now) ? null : own(now));
  const formatOf = ({ spec, count }: Counted): string => valueFormat(spec, count, n > 0, change.language);
  // Shares without a format of their own may be written in more than one way in the file.
  const isOther = of((chart) => `${valueAxisOf(chart.spec, n > 0).format === undefined} ${formatOf(chart)}`);
  const between = of(({ spec, count }) => crossBetween(spec, count));
  if (isOther) axis = onChild(axis, AXIS_ORDER, 'numFmt', () => fitting.child(formatOf(now)));
  if (between) axis = onChild(axis, AXIS_ORDER, 'crossBetween', () => fitting.child(between));
  const [was, is] = [before, now].map(({ spec }) => valueAxisOf(spec, n > 0));
  const numbered = limited(shown(axis, was, is, 'nextTo', fitting), was, is, fitting);
  // Lines go by the first axis.
  return n > 0 ? numbered : ruled(numbered, was, is, fitting);
}

/** The axis `xml` of the categories with its names shown, and its numbers written, as they are now. */
function namesOf(xml: string, { before, now, fitting, language }: Change): string {
  const [was, is] = [before, now].map(({ spec }) => spec.xAxis ?? {});
  const [old, format] = [before, now].map(({ spec }) => namesFormat(spec, language));
  let axis = old === format ? xml : onChild(xml, AXIS_ORDER, 'numFmt', () => fitting.child(format));
  if (!hasPlaces(now.spec.type) && was.lines !== is.lines) {
    axis = lined(axis, is.lines === true, fitting);
  }
  const [hadDates, isOfDates] = [before, now].map(({ spec }) => hasDates(spec));
  if (hadDates !== isOfDates) axis = dated(axis, isOfDates);
  return atSide(shown(axis, was, is, namesPlace(now.spec), fitting), before.spec, now.spec, fitting);
}

/** The lower axis `xml` with what is along it at the side it is now, whichever way the values run. */
function atSide(xml: string, before: ChartSpec, now: ChartSpec, fitting: Fitting): string {
  const place = namesPlace(now);
  return namesPlace(before) === place || now.xAxis?.hidden
    ? xml
    : onChild(xml, AXIS_ORDER, 'tickLblPos', () => fitting.child(val('tickLblPos', place)));
}

/** What only an axis of days has, and what only one of names. */
const [OF_DATES, OF_NAMES] = [
  ['baseTimeUnit', 'majorUnit', 'majorTimeUnit', 'minorUnit', 'minorTimeUnit'],
  ['lblAlgn', 'tickLblSkip', 'tickMarkSkip', 'noMultiLvlLbl'],
];

/** The axis `xml` as one of days, or of names. */
function dated(xml: string, isOfDates: boolean): string {
  const { tag, children } = takeApart(xml);
  const gone = isOfDates ? OF_NAMES : OF_DATES;
  const name = isOfDates ? 'dateAx' : 'catAx';
  return putTogether({
    tag: tag.replace(/^(<(?:[^\s/>:]+:)?)[^\s/>]+/, `$1${name}`),
    children: children.filter((own) => !gone.includes(own.name)),
  });
}

/** The axis `xml` of the places of points with the limits it has now, and the first one with its lines too. */
function placesOf(xml: string, isFirst: boolean, { before, now, fitting }: Change): string {
  const [was, is] = [before, now].map(({ spec: { xAxis = {} } }): ChartAxis =>
    isFirst ? xAxis : { min: xAxis.min, max: xAxis.max },
  );
  const axis = limited(xml, was, is, fitting);
  return isFirst ? atSide(ruled(axis, was, is, fitting), before.spec, now.spec, fitting) : axis;
}

/** The axis `xml` with or without what stands along it, at `place`. */
function shown(xml: string, was: ChartAxis, is: ChartAxis, place: string, fitting: Fitting): string {
  if (was.hidden === is.hidden) {
    return xml;
  }
  const axis = onChild(xml, AXIS_ORDER, 'delete', () => fitting.child(val('delete', is.hidden === true)));
  return is.hidden
    ? axis
    : onChild(axis, AXIS_ORDER, 'tickLblPos', (own) =>
        own !== null && attrOf(own, 'val') !== 'none'
          ? { name: 'tickLblPos', xml: own }
          : fitting.child(val('tickLblPos', place)),
      );
}

/** The axis `xml`, which shows numbers, with the limits and the step it has now. */
function limited(xml: string, was: ChartAxis, is: ChartAxis, fitting: Fitting): string {
  const set = (own: string, order: readonly string[], name: string, before?: number, now?: number): string =>
    before === now
      ? own
      : onChild(own, order, name, () => (now === undefined ? null : fitting.child(val(name, now))));
  let axis = xml;
  if (was.min !== is.min || was.max !== is.max) {
    axis = onChild(axis, AXIS_ORDER, 'scaling', (own) => ({
      name: 'scaling',
      xml: set(
        set(own ?? fitting.fit('<c:scaling/>'), SCALING_ORDER, 'max', was.max, is.max),
        SCALING_ORDER,
        'min',
        was.min,
        is.min,
      ),
    }));
  }
  if (was.reverse !== is.reverse) {
    axis = onChild(axis, AXIS_ORDER, 'scaling', (own) => ({
      name: 'scaling',
      xml: onChild(own ?? fitting.fit('<c:scaling/>'), SCALING_ORDER, 'orientation', () =>
        fitting.child(val('orientation', is.reverse ? 'maxMin' : 'minMax')),
      ),
    }));
  }
  axis = set(axis, AXIS_ORDER, 'majorUnit', was.step, is.step);
  if (was.log !== is.log) {
    axis = onChild(axis, AXIS_ORDER, 'scaling', (own) => ({
      name: 'scaling',
      xml: set(own ?? fitting.fit('<c:scaling/>'), SCALING_ORDER, 'logBase', was.log, is.log),
    }));
  }
  if (was.unit !== is.unit) {
    const unit = unitXml(is);
    axis = onChild(axis, AXIS_ORDER, 'dispUnits', () => (unit === '' ? null : fitting.child(unit)));
  }
  return axis;
}

/** The axis `xml`, which shows numbers, with the lines it has now. */
function ruled(xml: string, was: ChartAxis, is: ChartAxis, fitting: Fitting): string {
  const axis = was.noLines === is.noLines ? xml : lined(xml, !is.noLines, fitting);
  return was.minorLines === is.minorLines
    ? axis
    : onChild(axis, AXIS_ORDER, 'minorGridlines', () => (is.minorLines ? fitting.child(MINOR_LINES) : null));
}

/** The axis `xml` with or without the lines across the plot. */
const lined = (xml: string, hasLines: boolean, fitting: Fitting): string =>
  onChild(xml, AXIS_ORDER, 'majorGridlines', () => (hasLines ? fitting.child(GRID_LINES) : null));

const unturned = (title: string): string => {
  const plain = (own: string): string =>
    onTag(own, (tag) => withAttr(withAttr(tag, 'rot', undefined), 'vert', undefined));
  return mapElements(title, new Map([['bodyPr', plain]]));
};
