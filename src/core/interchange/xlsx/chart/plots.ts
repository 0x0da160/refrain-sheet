// SPDX-License-Identifier: MIT
/**
 * The plots of a chart part as its text has them, with the series in each and
 * the axes they go by, so that a series can go from one plot to another while
 * the rest stays the file's own.
 */
import { type ChartType, hasPlaces } from '../../../workbook/sheet/charts';
import { axisNumber, inOrder, namesAxis, PLOTS, readPlots, valueAxes } from './layout';
import { attrOf, onTag } from '../move/xml';
import { putTogether, type RawChild, type RawElement, takeApart, withAttr, within } from '../raw-xml';
import { numAttr } from '../xml';

export const isAxis = ({ name }: RawChild): boolean => /^(?:cat|val|date|ser)Ax$/.test(name);
export const isPlot = ({ name }: RawChild): boolean => name.endsWith('Chart');
export const hasDepth = (name: string): boolean => name.endsWith('3DChart');

/** What stands before the series of a plot. */
const BEFORE_SERIES = new Set(['radarStyle', 'scatterStyle', 'barDir', 'grouping', 'varyColors']);
/** Plots of one axis from the back to the front. */
const FROM_BACK: readonly ChartType[] = [
  ...(['area', 'bar', 'horizontalBar', 'line', 'scatter', 'bubble', 'radar'] as const),
];

/** Which plot a series is in: one for its type and the number of its value axis. */
export interface PlotKind {
  type: ChartType;
  axis: number;
}

export interface Plot extends PlotKind {
  name: string;
  element: RawElement;
  /** Whether the app reads it: it is of a type the app has. */
  isKnown: boolean;
}

/** One series: its element is replaced in its plot. */
export interface PlotSeries {
  plot: Plot;
  own: RawChild;
}

export class PlotArea {
  private readonly tag: string;
  /** What is before and after the plots. */
  private readonly before: RawChild[];
  private after: RawChild[];
  plots: Plot[];
  /** The series the app reads, in the order of the chart. */
  readonly series: readonly PlotSeries[];
  /** The ids of the axes of the values, in order. */
  readonly valueAxes: readonly string[];
  /** The id of the axis of the categories, or of the places of points. */
  readonly namesAxis: string | undefined;
  /** The ids of all axes of places of points. */
  readonly placeAxes: readonly string[];
  /** The ids of the axes of the plots of each value axis. */
  private readonly ids = new Map<number, readonly string[]>();

  constructor(xml: string) {
    const { tag, children } = takeApart(xml);
    const first = children.findIndex(isPlot);
    this.tag = tag;
    this.before = children.slice(0, Math.max(0, first)).filter((own) => !isPlot(own));
    this.after = children.slice(Math.max(0, first)).filter((own) => !isPlot(own));
    const drawn = children.filter(isPlot);
    const isRead = readPlots(drawn.map(({ name }) => name));
    const plots = drawn.map(({ name, xml: own }, i) => ({
      name,
      element: takeApart(own),
      isKnown: isRead[i],
    }));
    const known = plots.filter(({ isKnown }) => isKnown);
    const axes = known.map(({ name, element }) => ({
      name,
      ids: idsOf(element),
      count: seriesOf(element).length,
    }));
    this.valueAxes = valueAxes(
      axes,
      children.filter(({ name }) => name === 'valAx').flatMap(({ xml: own }) => idsOf(takeApart(own))),
    );
    this.namesAxis = namesAxis(axes, this.valueAxes);
    this.plots = plots.map((plot) => ({
      ...plot,
      type: typeOf(plot),
      axis: axisNumber(idsOf(plot.element), this.valueAxes),
    }));
    this.placeAxes = this.plots.flatMap(({ type, element }) =>
      hasPlaces(type) ? idsOf(element).slice(0, 1) : [],
    );
    for (const { axis, element } of this.plots) {
      if (!this.ids.has(axis)) this.ids.set(axis, idsOf(element));
    }
    this.series = inOrder(
      this.plots.flatMap((plot) =>
        plot.isKnown ? seriesOf(plot.element).map((own) => ({ plot, own })) : [],
      ),
      ({ own }) => numberIn(own.xml, 'order'),
    );
  }

  /** The highest number a series has. */
  get highest(): number {
    const all = this.plots.flatMap(({ element }) => seriesOf(element));
    return Math.max(-1, ...all.flatMap(({ xml }) => ['idx', 'order'].map((key) => numberIn(xml, key) ?? -1)));
  }

  /** Have each axis be as `change` gives it back. */
  changeAxes(change: (axis: RawChild) => string): void {
    for (const own of this.after) {
      if (isAxis(own)) own.xml = change(own);
    }
  }

  /** Have `plot` be as `change` gives it back, which leaves its series alone. */
  changePlot(plot: Plot, change: (xml: string) => string): void {
    const series = seriesOf(plot.element);
    const { tag, children } = takeApart(change(putTogether(plot.element)));
    plot.element = { tag, children: children.map((own) => (own.name === 'ser' ? series.shift()! : own)) };
  }

  remove({ plot, own }: PlotSeries): void {
    plot.element.children = plot.element.children.filter((child) => child !== own);
  }

  /** The plot for series of `kind`, or undefined. */
  plotOf({ type, axis }: PlotKind): Plot | undefined {
    const known = this.plots.filter((own) => own.isKnown && own.type === type && own.axis === axis);
    return known[known.length - 1];
  }

  /** Add an empty plot like `plot` for the value axis number `axis`. An axis this area does not have is that of `fresh`. */
  addLike(plot: Plot, axis: number, fresh: PlotArea, fit: (xml: string) => string): Plot {
    const ids = this.ids.get(axis) ?? this.addAxes(fresh.ids.get(axis) ?? [], fresh, fit);
    this.ids.set(axis, ids);
    const { tag, children } = plot.element;
    const rest = children.filter(({ name }) => !['ser', 'axId', 'extLst'].includes(name));
    const like = children.find(({ name }) => name === 'axId')!;
    const own = ids.map((id) => ({ name: 'axId', xml: withId(like.xml, id) }));
    const element = takeApart(fit(putTogether({ tag, children: [...rest, ...own] })));
    const made = { ...plot, axis, element };
    this.plots.push(made);
    return made;
  }

  /** Add the axes `ids` of `from`, under ids that no other one has; gives these. */
  private addAxes(ids: readonly string[], from: PlotArea, fit: (xml: string) => string): string[] {
    const all = this.after.filter(isAxis);
    const taken = new Set(all.flatMap(({ xml }) => idsOf(takeApart(xml))));
    const free = ids.map((id) => {
      let now = Number(id);
      while (taken.has(String(now))) now += 1;
      taken.add(String(now));
      return String(now);
    });
    const renamed = (xml: string): string =>
      ['axId', 'crossAx'].reduce(
        (now, name) => within(now, name, (own) => withId(own, free[ids.indexOf(attrOf(own, 'val') ?? '')])),
        xml,
      );
    const made = from.after
      .filter((own) => isAxis(own) && idsOf(takeApart(own.xml)).some((id) => ids.includes(id)))
      .map(({ name, xml }) => ({ name, xml: fit(renamed(xml)) }));
    const last = this.after.reduce((found, own, i) => (isAxis(own) ? i + 1 : found), 0);
    this.after.splice(last, 0, ...made);
    return free;
  }

  /** Put the series `xml` into `plot`, after those the chart has before it. */
  static put(plot: Plot, xml: string): void {
    const { children } = plot.element;
    const order = numberIn(xml, 'order') ?? 0;
    const next = children.findIndex((own) => own.name === 'ser' && (numberIn(own.xml, 'order') ?? 0) > order);
    const after = children.reduce(
      (to, { name }, i) => (name === 'ser' || BEFORE_SERIES.has(name) ? i + 1 : to),
      0,
    );
    children.splice(next < 0 ? after : next, 0, { name: 'ser', xml });
  }

  /**
   * Take away the plots whose series went to others, and the axes only they
   * had, and put the plots of the second axis after those of the first.
   */
  tidy(): void {
    const used = (plots: readonly Plot[]): Set<string> =>
      new Set(plots.flatMap(({ element }) => idsOf(element)));
    const all = this.plots;
    const shown = all.filter((plot) => !plot.isKnown || seriesOf(plot.element).length > 0);
    if (!shown.some(({ isKnown }) => isKnown)) {
      return;
    }
    const [was, is] = [used(all), used(shown)];
    const isGone = (own: RawChild): boolean =>
      isAxis(own) && idsOf(takeApart(own.xml)).some((id) => was.has(id) && !is.has(id));
    this.after = this.after.filter((own) => !isGone(own));
    const place = ({ axis, type }: Plot): number => axis * FROM_BACK.length + FROM_BACK.indexOf(type);
    this.plots = shown
      .map((plot) => ({ plot, at: place(plot) }))
      .sort((a, b) => a.at - b.at)
      .map(({ plot }) => plot);
  }

  toXml(): string {
    const plots = this.plots.map(({ name, element }) => ({ name, xml: putTogether(element) }));
    return putTogether({ tag: this.tag, children: [...this.before, ...plots, ...this.after] });
  }
}

const seriesOf = ({ children }: RawElement): RawChild[] => children.filter(({ name }) => name === 'ser');

const idsOf = ({ children }: RawElement): string[] =>
  children.filter(({ name }) => name === 'axId').map(({ xml }) => attrOf(xml, 'val') ?? '');

const withId = (xml: string, id: string): string => onTag(xml, (tag) => withAttr(tag, 'val', id));

function typeOf({ name, element }: Pick<Plot, 'name' | 'element'>): ChartType {
  const [type] = PLOTS[name] ?? ['bar'];
  const direction = element.children.find((own) => own.name === 'barDir');
  return type === 'bar' && direction && attrOf(direction.xml, 'val') === 'bar' ? 'horizontalBar' : type;
}

/** The number the child `name` of `xml` gives, or null. */
export function numberIn(xml: string, name: string): number | null {
  const own = takeApart(xml).children.find((child) => child.name === name);
  return own === undefined ? null : numAttr(attrOf(own.xml, 'val'));
}
