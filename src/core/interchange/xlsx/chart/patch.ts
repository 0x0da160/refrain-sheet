// SPDX-License-Identifier: MIT
/**
 * Changes to a chart part: the settings the user changed are written into it,
 * and everything else about the chart stays, such as its fonts, grid lines,
 * trend lines and the kinds of chart it combines. Only another type of chart
 * has its plot and axes made anew.
 */
import {
  chartColor,
  clearness,
  type ChartSource,
  type ChartSpec,
  type ChartType,
  colorsCategories,
  fillOf,
  hasLines,
  hasPlaces,
  isDeep,
  isFilled,
  isLined,
  hasSides,
  isMixed,
  isRound,
  isSource,
  labelPlaceOf,
  MAX_CHART_SERIES,
  onSecondAxis,
  paintOf,
  pointOf,
  seriesType,
  stackOf,
} from '../../../workbook/sheet/charts';
import { type LineLook, lineOf } from '../../../workbook/chart/lines';
import type { DisplayLanguageId } from '../../../workbook/display-language';
import type { Worksheet } from '../../../workbook/worksheet';
import { cellCount, isPartOnSheet, overlaps } from '../area';
import { impliedPlace } from './numbers';
import { arrange, AXIS_ORDER, canTurn, PLOT_ORDER } from './arrange';
import { withReference } from './cache';
import { linksXml } from './extras';
import { withExtras } from './extras-patch';
import { withLabels } from './label-patch';
import { merged } from './merge';
import { SIZES } from './layout';
import { colored, markerIn, withLine } from './lines';
import { hasOtherTexts, headingSize, titleSize, withTexts } from './texts';
import { hasDepth, isAxis, isPlot, numberIn, type Plot, PlotArea, type PlotKind } from './plots';
import {
  areaIn,
  isSameCells,
  isSameNames,
  nameIn,
  numbered,
  partName,
  POINT_ORDER,
  renamed,
  SERIES_ORDER,
  type SourceName,
  SOURCES,
  withSlice,
} from './series-parts';
import {
  fillXml,
  legendPlace,
  legendXml,
  rotationXml,
  spaceXml,
  tableXml,
  textsXml,
  titleXml,
  val,
} from './write';
import { solidXml as solid } from '../drawn-fill';
import { attrOf, mapElements } from '../move/xml';
import { FILLS, Fitting, SHAPE_ORDER } from '../patch/fitting';
import {
  childOf,
  onChild,
  pieceOf,
  putTogether,
  type RawChild,
  type RawElement,
  takeApart,
  withChild,
  within,
} from '../raw-xml';
import { escapeXml } from '../xml';

const CHART_ORDER = [
  ...['title', 'autoTitleDeleted', 'pivotFmts', 'view3D', 'floor', 'sideWall', 'backWall', 'plotArea'],
  ...['legend', 'plotVisOnly', 'dispBlanksAs', 'showDLblsOverMax', 'extLst'],
];
const TITLE_ORDER = ['tx', 'layout', 'overlay', 'spPr', 'txPr', 'extLst'];
const LEGEND_ORDER = ['legendPos', 'legendEntry', 'layout', 'overlay', 'spPr', 'txPr', 'extLst'];
/** What the app has a series by, for each of these. */
const CELLS_OF = { tx: 'name', cat: 'categories', val: 'values', [SIZES]: 'sizes' } as const;
/** The elements of a plot that settings of a chart are written as. */
const PLOT_PARTS: Readonly<Record<string, (spec: ChartSpec) => unknown>> = {
  gapWidth: ({ bars }) => bars?.gap,
  overlap: ({ bars }) => bars?.overlap,
  firstSliceAng: ({ slices }) => slices?.start,
  holeSize: ({ slices }) => slices?.hole,
  bubbleScale: ({ bubbles }) => bubbles?.scale,
  sizeRepresents: ({ bubbles }) => bubbles?.byWidth,
  varyColors: ({ varied }) => varied,
};
/** What a series keeps in a plot of another type. */
const KEPT_ANYWHERE = ['idx', 'order', 'trendline', 'errBars'];
/** What of a chart is about plots with depth. */
const DEPTH = ['view3D', 'floor', 'sideWall', 'backWall'];
const VIEW_ORDER = ['rotX', 'hPercent', 'rotY', 'depthPercent', 'rAngAx', 'perspective', 'extLst'];

/** What a chart of the file is to be made of. */
interface ChartNow {
  /** The chart written anew, or null when it has no data. */
  fresh: string | null;
  /** The worksheet that has the cells `source`. */
  sheetOf(source: ChartSource): Pick<Worksheet, 'rowCount' | 'columnCount'> | null;
  strict: boolean;
  language: DisplayLanguageId;
}

/**
 * The chart part `xml`, which the app has as `before`, as `now`. Null when
 * the change cannot be made: the chart shows a pivot table, or nothing.
 */
export function patchChart(
  xml: string,
  before: ChartSpec,
  now: ChartSpec,
  { fresh, sheetOf, strict, language }: ChartNow,
): string | null {
  const own = takeApart(xml);
  const chart = childOf(own, 'chart');
  if (fresh === null || chart === undefined) {
    return before === now ? xml : null;
  }
  const patcher = new ChartPatcher(before, now, chart, fresh, new Fitting(own.tag, strict), language);
  patcher.compare(sheetOf);
  if (before === now && !patcher.isMadeOver) {
    return xml;
  }
  if (patcher.isMadeOver && own.children.some(({ name }) => name === 'pivotSource')) {
    return null;
  }
  const patched = mapElements(xml, new Map([['chart', (known) => patcher.patch(known)]]));
  return patcher.differs('card', 'cardFill') ? patcher.card(patched) : patched;
}

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The root of a chart part. */
const SPACE_ORDER = [
  ...['date1904', 'lang', 'roundedCorners', 'AlternateContent', 'style', 'clrMapOvr', 'pivotSource'],
  ...['protection', 'chart', 'spPr', 'txPr', 'externalData', 'printSettings', 'userShapes', 'extLst'],
];
/** How many colors a theme has for series. */
const THEME_COLORS = 6;
const AREA_ORDER = ['layout', 'dTable', 'spPr', 'extLst'];

class ChartPatcher {
  /** The chart written anew. */
  private readonly fresh: RawElement;
  private readonly freshArea: PlotArea;
  /** Its series, in order. */
  private readonly series: readonly string[];
  /** The plots and series of the file. */
  private readonly own: PlotArea;
  /** How many of these series the app has. */
  private readonly count: number;
  /** Whether it is of a type that its plots cannot show. */
  private isOtherType: boolean;
  /** Whether it shows other cells or data. */
  private isReread: boolean;
  /** Whether it has the values of hidden cells now, or no longer. */
  private readonly isRestored: boolean;

  constructor(
    private readonly before: ChartSpec,
    private readonly now: ChartSpec,
    /** The chart of the file. */
    chart: string,
    fresh: string,
    private readonly fitting: Fitting,
    private readonly language: DisplayLanguageId,
  ) {
    this.fresh = takeApart(childOf(takeApart(fresh), 'chart')!);
    this.freshArea = new PlotArea(childOf(this.fresh, 'plotArea')!);
    this.series = this.freshArea.series.map(({ own }) => fitting.fit(own.xml));
    this.own = new PlotArea(childOf(takeApart(chart), 'plotArea') ?? '<plotArea/>');
    this.count = this.own.series.filter(({ own }, i) => this.hasSeries(own.xml, i)).length;
    const names = this.own.plots.flatMap(({ name, isKnown }) => (isKnown ? [name] : []));
    this.isOtherType =
      isMixed(before.type) && isMixed(now.type)
        ? // Plots with depth have no others beside them.
          names.some(hasDepth) && this.own.series.some((_, i) => this.moves(i))
        : this.differs('type') && !(canTurn(before, now, names) && this.own.valueAxes.length < 2);
    // Bodies have plots of their own, and filled series looks of their own.
    this.isOtherType ||=
      isDeep(before, this.count) !== isDeep(now, this.series.length) || isFilled(before) !== isFilled(now);
    this.isRestored = this.differs('shownOnly');
    // The first column of one range is where points are, whatever is in it.
    const shapeOf = ({ type }: ChartSpec): string => (hasPlaces(type) ? type : '');
    const isRearranged = !!now.source && shapeOf(before) !== shapeOf(now);
    this.isReread =
      this.differs('source', 'series', 'seriesInRows') ||
      isRearranged ||
      (before.series === undefined && now.series === undefined && this.differs('data'));
  }

  /** Whether the app has the series `xml` of the file, number `i`: it has a limit, and only the first of a pie. */
  private hasSeries(xml: string, i: number): boolean {
    const { type, data, series, source } = this.before;
    if (!isRound(type) || i === 0 || i >= MAX_CHART_SERIES) {
      return i < MAX_CHART_SERIES;
    }
    const cells = areaIn(xml, 'val');
    const kept = series ?? data?.series;
    return kept ? i < kept.length : !!source && !!cells && overlaps(source, cells);
  }

  /** The plot that the series number `i` of `spec`, which has `count`, is in. */
  private kindOf(spec: ChartSpec, count: number, i: number): PlotKind {
    return { type: seriesType(spec, i), axis: onSecondAxis(spec, count, i) ? 1 : 0 };
  }

  /** Whether the series number `i` of the file goes to another plot. */
  private moves(i: number): boolean {
    if (!hasSides(this.now.type) || i >= this.count || i >= this.series.length) {
      return false;
    }
    const was = this.kindOf(this.before, this.count, i);
    const is = this.kindOf(this.now, this.series.length, i);
    // Bars that lay stand up in the plot they are in.
    return (was.type === 'horizontalBar' ? 'bar' : was.type) !== is.type || was.axis !== is.axis;
  }

  get isMadeOver(): boolean {
    return this.isOtherType || this.isReread;
  }

  /** See whether the chart of the file names the cells it shows in the app. */
  compare(sheetOf: ChartNow['sheetOf']): void {
    const { source, series } = this.now;
    if (this.isMadeOver || !(source ?? series)) {
      return;
    }
    const own = this.own.series.map(({ own: { xml } }) => xml).filter((xml, i) => this.hasSeries(xml, i));
    const isSame = (name: SourceName, i: number): boolean => {
      const cells = source ?? series?.[i]?.[CELLS_OF[name]];
      const sheet = isSource(cells) ? sheetOf(cells) : null;
      const at = areaIn(own[i], name);
      // What the app has no cells for stays as it is.
      if (at === null || sheet === null) return true;
      const now = this.series[i] === undefined ? null : areaIn(this.series[i], name);
      return now !== null && isPartOnSheet(now, at, sheet.rowCount, sheet.columnCount);
    };
    // One range has its values where its names are.
    const names = source ? (['val'] as const) : SOURCES;
    this.isReread =
      own.length !== this.series.length || own.some((_, i) => !names.every((name) => isSame(name, i)));
  }

  differs(...keys: ReadonlyArray<keyof ChartSpec>): boolean {
    return keys.some((key) => !isSame(this.before[key], this.now[key]));
  }

  patch(chart: string): string {
    const { now, isOtherType } = this;
    const settled = within(chart, 'plotArea', (own) => {
      let area = isOtherType ? this.otherPlots(own) : this.samePlots();
      if (this.before.card?.plot !== now.card?.plot || this.differs('plotFill')) {
        area = this.renewed(area, AREA_ORDER, ['spPr'], childOf(this.fresh, 'plotArea'));
      }
      area = this.made(area, AREA_ORDER, 'dTable', tableXml);
      if (isOtherType || this.differs('xTitle')) {
        area = this.axisTitle(area, null, now.xTitle);
      }
      if (isOtherType || this.differs('yTitle')) {
        area = this.axisTitle(area, 0, now.yTitle);
      }
      return isOtherType || this.differs('y2Title') ? this.axisTitle(area, 1, now.y2Title) : area;
    });
    const fresh = putTogether(this.fresh);
    const parts = [
      ...(this.isRestored ? ['plotVisOnly'] : []),
      ...(this.hasOtherBlanks() ? ['dispBlanksAs'] : []),
    ];
    let shown = this.renewed(settled, CHART_ORDER, parts, fresh);
    // A pie with depth is turned as a whole.
    if (!isOtherType && now.type === 'pie' && this.before.slices?.start !== now.slices?.start) {
      shown = within(shown, 'view3D', (view) =>
        onChild(view, VIEW_ORDER, 'rotY', () => this.fitting.child(rotationXml(now))),
      );
    }
    return this.legend(this.title(isOtherType ? this.renewed(shown, CHART_ORDER, DEPTH, fresh) : shown));
  }

  /** Whether lines go on another way where a value is missing, or there were none before. */
  private hasOtherBlanks(): boolean {
    const [was, is] = [hasLines(this.before, this.count), hasLines(this.now, this.series.length)];
    return is && (!was || this.differs('blanks'));
  }

  /** The chart part `xml` with what is behind the chart, and the looks of its texts, as they are now. */
  card(xml: string): string {
    const { before, now, fitting } = this;
    const laid = ['spPr', 'txPr'].reduce(
      (known, name) => this.made(known, SPACE_ORDER, name, (spec) => pieceOf(spaceXml(spec), name)),
      xml,
    );
    return withTexts(laid, before.card, now.card, fitting);
  }

  /** The plot `xml` of `type` with what is between its lines now. */
  private linked(xml: string, type: ChartType): string {
    return Object.keys(linksXml(this.now, type)).reduce(
      (known, name) => this.made(known, PLOT_ORDER, name, (spec) => linksXml(spec, type)[name]),
      xml,
    );
  }

  /** The element `xml` with its child `name` as far other than before as `written` (nothing: none) is. */
  private made(
    xml: string,
    order: readonly string[],
    name: string,
    written: (spec: ChartSpec) => string | null,
  ): string {
    const [was, is] = [this.before, this.now].map((spec) => written(spec) || null);
    return onChild(xml, order, name, (own) => {
      const next = merged(own, was, is, this.fitting);
      return next === null ? null : { name, xml: next };
    });
  }

  /** The element `xml` with its children called `names` as `fresh` has them, which is written anew. */
  private renewed(
    xml: string,
    order: readonly string[],
    names: readonly string[],
    fresh: string | undefined,
  ): string {
    const { tag, children } = takeApart(xml);
    if (names.length === 0) {
      return xml;
    }
    const made = takeApart(fresh ?? '<none/>').children.filter(({ name }) => names.includes(name));
    const rest = children.filter(({ name }) => !names.includes(name));
    for (const { xml: own } of made) {
      const child = this.fitting.child(own);
      const place = order.indexOf(child.name);
      const after = rest.findIndex(({ name }) => order.indexOf(name) > place);
      rest.splice(after < 0 ? rest.length : after, 0, child);
    }
    return putTogether({ tag, children: rest });
  }

  // ----- Plots -----

  /** The plots with the series they have now, those that were there in their own looks. */
  private samePlots(): string {
    const { own: area, isReread, series: fresh } = this;
    const { highest } = area;
    const hasOtherLabels =
      this.differs('dataLabels', 'labels') || fresh.some((_, i) => this.hasOtherPlace(i));
    const parts = Object.keys(PLOT_PARTS).filter(
      (name) => PLOT_PARTS[name](this.before) !== PLOT_PARTS[name](this.now),
    );
    const moved: Array<{ i: number; xml: string; plot: Plot }> = [];
    arrange(
      area,
      { spec: this.before, count: this.count },
      { spec: this.now, count: fresh.length },
      this.fitting,
      this.language,
    );
    for (const plot of area.plots.filter(({ isKnown }) => isKnown)) {
      const like = this.freshArea.plotOf(plot) ?? this.freshArea.plots.find(({ type }) => type === plot.type);
      if (like && parts.length > 0) {
        area.changePlot(plot, (xml) => this.renewed(xml, PLOT_ORDER, parts, putTogether(like.element)));
      }
      if (this.differs('links')) {
        area.changePlot(plot, (xml) => this.linked(xml, plot.type));
      }
    }
    area.series.forEach((ser, i) => {
      const { plot, own } = ser;
      if (!this.hasSeries(own.xml, i)) {
        return;
      }
      if (isReread && i >= fresh.length) {
        area.remove(ser);
        return;
      }
      const isOther = isReread || (this.isRestored && i < fresh.length);
      let xml = isOther ? this.withCells(own.xml, fresh[i]) : own.xml;
      if (hasOtherLabels || this.hasOtherPoints(i, 'label')) {
        const other = { isOther: hasOtherLabels, isMoved: this.hasOtherPlace(i) };
        xml = withLabels(xml, SERIES_ORDER, i, childOf(plot.element, 'dLbls'), other, {
          before: this.before,
          now: this.now,
          count: fresh.length,
          language: this.language,
          fitting: this.fitting,
        });
      }
      xml = this.extras(this.lined(this.colors(xml, i, plot.name), i, plot), i);
      own.xml = i === 0 && this.differs('slices') ? this.slices(xml) : xml;
      if (this.moves(i)) {
        area.remove(ser);
        const isSameType = plot.type === seriesType(this.now, i);
        moved.push({
          i,
          xml: isSameType ? own.xml : this.otherSeries(own.xml, i),
          plot: isSameType ? plot : this.freshArea.series[i].plot,
        });
      }
    });
    if (hasOtherLabels) {
      for (const { isKnown, element } of area.plots) {
        if (isKnown) element.children = element.children.filter(({ name }) => name !== 'dLbls');
      }
    }
    for (const { i, xml, plot } of moved) {
      PlotArea.put(this.plotFor(i, plot), xml);
    }
    const known = area.series.length;
    fresh.slice(isReread ? known : fresh.length).forEach((xml, n) => {
      const plot = this.plotFor(known + n, this.freshArea.series[known + n].plot);
      PlotArea.put(plot, numbered(this.seriesOf(plot.name, xml, known + n), highest + 1 + n));
    });
    area.tidy();
    return area.toXml();
  }

  /** The plot of the file for the series number `i` it has now; where there is none, one made like `like`. */
  private plotFor(i: number, like: Plot): Plot {
    const { own: area, now, fitting } = this;
    const known = area.plots.filter(({ isKnown }) => isKnown);
    if (!hasSides(now.type)) {
      return known[known.length - 1];
    }
    const kind = this.kindOf(now, this.series.length, i);
    return area.plotOf(kind) ?? area.addLike(like, kind.axis, this.freshArea, (xml) => fitting.fit(xml));
  }

  /** The series `xml` of the file, number `i`, for a plot of another type: with what one of any type can have. */
  private otherSeries(xml: string, i: number): string {
    const kept = takeApart(xml).children.filter(({ name }) => KEPT_ANYWHERE.includes(name));
    const { tag, children } = takeApart(this.withCells(this.series[i], xml, false));
    const others = children.filter(({ name }) => !KEPT_ANYWHERE.includes(name));
    const place = ({ name }: RawChild): number => SERIES_ORDER.indexOf(name);
    const all = [...kept, ...others].map((own, at) => ({ own, at }));
    all.sort((a, b) => place(a.own) - place(b.own) || a.at - b.at);
    return putTogether({ tag, children: all.map(({ own }) => own) });
  }

  /** The plot area `area` with plots of another type, whose series show the cells of the ones there. */
  private otherPlots(area: string): string {
    const { tag, children } = takeApart(area);
    const fresh = this.freshArea;
    fresh.series.forEach(({ own }, i) => {
      const source = this.own.series[i];
      if (source && !this.isReread && !this.isRestored)
        own.xml = this.withCells(own.xml, source.own.xml, false);
    });
    const isDrawn = (own: RawChild): boolean => isPlot(own) || isAxis(own);
    const made = takeApart(fresh.toXml())
      .children.filter(isDrawn)
      .map(({ name, xml }) => ({ name, xml: this.fitting.fit(xml) }));
    const place = children.findIndex(isDrawn);
    const others = children.filter((own) => !isDrawn(own));
    return putTogether({ tag, children: [...others.slice(0, place), ...made, ...others.slice(place)] });
  }

  /** The series `xml` written anew, number `i` of the chart, as one of the plot `plot`, which may be of another type. */
  private seriesOf(plot: string, xml: string, i: number): string {
    if (hasSides(this.now.type) || this.now.type === 'radar') {
      return xml;
    }
    const { tag, children } = takeApart(xml);
    const kept = children.filter(
      ({ name }) => name !== 'spPr' && (name !== 'invertIfNegative' || plot.startsWith('bar')),
    );
    return putTogether({ tag, children: withChild(kept, SERIES_ORDER, ['spPr'], this.filled(null, i)) });
  }

  /**
   * The series `xml` with the name, categories and values of `source`, one of
   * the file with those it has now, or a new one with those of the file.
   */
  private withCells(xml: string, source: string, isOfFile = true): string {
    return SOURCES.reduce((now, part) => {
      const name = partName(now, part);
      const known = pieceOf(source, partName(source, part));
      const piece = known && renamed(known, name);
      return onChild(now, SERIES_ORDER, name, (own) => {
        if (piece === null) {
          return name === 'tx' && own !== null && this.isTitle(own) ? { name, xml: own } : null;
        }
        if (own === null) {
          return { name, xml: piece };
        }
        const isSame = isOfFile && isSameCells(xml, source, part);
        const isKept = (isSame && !this.isRestored) || (isOfFile && isSameNames(xml, source, part));
        return { name, xml: isKept ? own : withReference(own, piece, isSame) };
      });
    }, xml);
  }

  /** Whether the name `tx` of a series is in no cell, and shows in the app as the title only. */
  private isTitle(tx: string): boolean {
    return this.series.length === 1 && childOf(takeApart(tx), 'v') !== undefined;
  }

  // ----- Looks of series -----

  /** Whether the labels of the series number `i` are somewhere else now. */
  private hasOtherPlace(i: number): boolean {
    // A place that goes without saying is another one where the values are stacked.
    const placeOf = (spec: ChartSpec): string => {
      const type = seriesType(spec, i);
      return `${labelPlaceOf(spec, i)} ${impliedPlace(type, stackOf(spec, type) !== undefined)}`;
    };
    return i < this.count && placeOf(this.before) !== placeOf(this.now);
  }

  /** Whether the bars had the colors of the categories, and whether they have now. */
  private get varied(): [was: boolean, is: boolean] {
    return [colorsCategories(this.before, this.count), colorsCategories(this.now, this.series.length)];
  }

  /** `props`, the looks of a series or a slice, filled with the color number `i`; new ones when it is null. */
  private filled(props: string | null, i: number): RawChild {
    const { fitting, now } = this;
    const own = props ?? fitting.fit('<c:spPr/>');
    const paint = paintOf(now, this.series.length, i);
    const filled = onChild(own, SHAPE_ORDER, FILLS, () =>
      fitting.child(fillXml(now, i, paint, fillOf(now, i))),
    );
    const none = '<a:ln><a:noFill/></a:ln>';
    return {
      name: 'spPr',
      xml: paint === 'none' ? onChild(filled, SHAPE_ORDER, 'ln', () => fitting.child(none)) : filled,
    };
  }

  /** The series `xml`, number `i` of the chart, in its color where that is another one; a pie's slices in theirs. */
  private colors(xml: string, i: number, plot: string): string {
    const { before, now, fitting } = this;
    const isNew = (index: number): boolean =>
      paintOf(before, this.count, index) !== paintOf(now, this.series.length, index) ||
      !isSame(fillOf(before, index), fillOf(now, index));
    const [wasVaried, isVaried] = this.varied;
    if (wasVaried !== isVaried) {
      const renewed = this.renewed(xml, SERIES_ORDER, ['dPt'], this.series[i]);
      return isVaried ? renewed : onChild(renewed, SERIES_ORDER, 'spPr', (own) => this.filled(own, i));
    }
    if (isVaried) {
      return i === 0 || now.type === 'doughnut' ? this.sliceColors(xml, isNew) : xml;
    }
    // Without a fill of its own, a series is not clear.
    const isOther =
      isNew(i) || clearness(before, seriesType(before, i)) !== clearness(now, seriesType(now, i));
    if (!isOther) {
      return xml;
    }
    if (!['line', 'scatter', 'stock', 'radar'].some((name) => plot.startsWith(name)) || isFilled(now)) {
      return onChild(xml, SERIES_ORDER, 'spPr', (own) => this.filled(own, i));
    }
    const color = solid(chartColor(now, i));
    const lined = onChild(xml, SERIES_ORDER, 'spPr', (own) => {
      const props = own ?? fitting.fit('<c:spPr/>');
      const isFilled = takeApart(props).children.some(({ name }) => FILLS.includes(name));
      return {
        name: 'spPr',
        xml: onChild(isFilled ? this.filled(props, i).xml : props, SHAPE_ORDER, 'ln', (line) =>
          colored(line, color, fitting),
        ),
      };
    });
    // Points that are drawn do not take the color of the line.
    return lineOf(before, i).marker === 'none'
      ? lined
      : onChild(lined, SERIES_ORDER, 'marker', (own) => markerIn(own, color, fitting));
  }

  /** The series `xml` of `plot`, number `i` of the chart, with the line it has now, when it is one. */
  private lined(xml: string, i: number, { type }: Plot): string {
    const { before, now, fitting } = this;
    if (!isLined(type) || isFilled(now) || seriesType(now, i) !== type) {
      return xml;
    }
    const lookOf = (spec: ChartSpec): LineLook => {
      const { smooth, ...look } = lineOf(spec, i);
      return smooth && type !== 'radar' ? { ...look, smooth } : look;
    };
    return withLine(xml, [lookOf(before), lookOf(now)], solid(chartColor(now, i)), SERIES_ORDER, fitting);
  }

  /** Whether the values of the series number `i` have other colors, or labels, of their own now. */
  private hasOtherPoints(i: number, key: 'color' | 'label'): boolean {
    const said = ({ points }: ChartSpec): unknown[] =>
      (points?.[i] ?? []).flatMap(({ at, fill, [key]: own }) =>
        own === undefined ? [] : [[at, own, key === 'color' && fill]],
      );
    return !isSame(said(this.before), said(this.now));
  }

  /** The series `xml`, number `i` of the chart, with the trend lines, errors and points of other colors it has now. */
  private extras(xml: string, i: number): string {
    const { before, now, series, fitting } = this;
    const charts = [
      { spec: before, count: this.count },
      { spec: now, count: series.length },
    ] as const;
    const renewed = withExtras(xml, SERIES_ORDER, i, series[i] ?? '<ser/>', charts, fitting);
    if (this.varied.some(Boolean) || !this.hasOtherPoints(i, 'color')) {
      return renewed;
    }
    const colorAt = (spec: ChartSpec, at: number): string => {
      const { color, fill } = pointOf(spec, i, at) ?? {};
      return JSON.stringify([color, fill]);
    };
    const all = [before, now].flatMap(({ points }) => (points?.[i] ?? []).map(({ at }) => at));
    const others = new Set(all.filter((at) => colorAt(before, at) !== colorAt(now, at)));
    const { tag, children } = takeApart(renewed);
    const isPoint = ({ name, xml: own }: RawChild): boolean =>
      name === 'dPt' && others.has(numberIn(own, 'idx') ?? -1);
    const made = takeApart(series[i] ?? '<ser/>').children.filter(isPoint);
    const rest = children.filter((own) => !isPoint(own));
    const place = SERIES_ORDER.indexOf('dPt');
    for (const { xml: own } of made) {
      const at = numberIn(own, 'idx') ?? 0;
      const after = rest.findIndex(({ name, xml: next }) =>
        name === 'dPt' ? (numberIn(next, 'idx') ?? 0) > at : SERIES_ORDER.indexOf(name) > place,
      );
      rest.splice(after < 0 ? rest.length : after, 0, this.fitting.child(own));
    }
    return putTogether({ tag, children: rest });
  }

  /** The series `xml` of a round chart with its slices moved out as far as they are now. */
  private slices(xml: string): string {
    const [was = [], is = []] = [this.before.slices?.apart, this.now.slices?.apart];
    if (JSON.stringify(was) === JSON.stringify(is)) {
      return xml;
    }
    // What all slices have is said for each of them.
    let out = onChild(xml, SERIES_ORDER, 'explosion', () => null);
    for (let n = 0; n < Math.max(was.length, is.length); n++) {
      const apart = is[n] ?? 0;
      out = withSlice(
        out,
        n,
        (slice) =>
          onChild(slice, POINT_ORDER, 'explosion', () =>
            apart > 0 ? this.fitting.child(val('explosion', Math.round(apart))) : null,
          ),
        this.fitting,
      );
    }
    return out;
  }

  private sliceColors(xml: string, isNew: (slice: number) => boolean): string {
    const { before, now, fitting, isReread } = this;
    const known = before.colors?.length ?? 0;
    // Slices whose cells are hidden have a color all the same.
    const fresh = this.series[0] ?? '<ser/>';
    const cells = areaIn(fresh, 'val');
    const slices = takeApart(fresh).children.filter(({ name }) => name === 'dPt').length;
    const shown = Math.max(slices, cells ? cellCount(cells) : 0);
    const unpainted = [before, now].flatMap((spec) => (spec.unpainted ?? []).map((slice) => slice + 1));
    const count = Math.max(known, now.colors?.length ?? 0, isReread ? shown : 0, ...unpainted);
    const isGrown = sliceCount(before) !== sliceCount(now);
    let out = xml;
    for (let slice = 0; slice < Math.min(count, MAX_CHART_SERIES); slice++) {
      // With more slices than the theme has colors, those that say none have other ones than with less.
      const isOther = slice < shown && ((isReread && slice >= known) || (isGrown && shown > THEME_COLORS));
      if (isNew(slice) || isOther) {
        const isKept = (props: string): boolean =>
          !isNew(slice) && takeApart(props).children.some(({ name }) => FILLS.includes(name));
        const paint = (own: string): string =>
          onChild(own, POINT_ORDER, 'spPr', (props) =>
            props !== null && isKept(props) ? { name: 'spPr', xml: props } : this.filled(props, slice),
          );
        out = withSlice(out, slice, paint, fitting);
      }
    }
    return out;
  }

  // ----- Titles and legend -----

  private title(chart: string): string {
    const { now, fitting } = this;
    // A chart of one series is titled by its name when it has no title of its own.
    const [first, ...others] = this.series;
    const only = others.length === 0 && first ? nameIn(first) : null;
    const own = childOf(takeApart(chart), 'title');
    const isAutomatic = own === undefined || childOf(takeApart(own), 'tx') === undefined;
    const isOther = this.isMadeOver && isAutomatic && (now.title ?? null) !== only;
    if (!this.differs('title') && !isOther) {
      // The name of the only series stays one, but needs a look for the texts of the card.
      return isAutomatic && now.title && hasOtherTexts(this.before.card, now.card)
        ? this.withTitleLook(chart)
        : chart;
    }
    const titled = onChild(chart, CHART_ORDER, 'title', (own) =>
      this.titled(own, now.title, headingSize(now)),
    );
    return onChild(titled, CHART_ORDER, 'autoTitleDeleted', () =>
      fitting.child(val('autoTitleDeleted', now.title === undefined)),
    );
  }

  /** The chart `chart` with a title that has a look of its own, whatever it says. */
  private withTitleLook(chart: string): string {
    const { fitting, now } = this;
    return onChild(chart, CHART_ORDER, 'title', (own) => {
      const title = own ?? fitting.fit(`<c:title>${val('overlay', false)}</c:title>`);
      const look = childOf(takeApart(title), 'txPr') ?? fitting.fit(textsXml(headingSize(now)));
      return { name: 'title', xml: onChild(title, TITLE_ORDER, 'txPr', () => ({ name: 'txPr', xml: look })) };
    });
  }

  /** The plot area `area` with the title `text` at its value axis number `n`, or at that of the categories. */
  private axisTitle(area: string, n: number | null, text: string | undefined): string {
    const { tag, children } = takeApart(area);
    const { valueAxes, namesAxis } = new PlotArea(area);
    const id = n === null ? namesAxis : valueAxes[n];
    const axis = children.find((own) => isAxis(own) && attrOf(pieceOf(own.xml, 'axId') ?? '', 'val') === id);
    if (axis) {
      axis.xml = onChild(axis.xml, AXIS_ORDER, 'title', (own) => this.titled(own, text, titleSize(this.now)));
    }
    return putTogether({ tag, children });
  }

  /** The title `own` with another text in its own font; a new one in `size` when there is none. */
  private titled(own: string | null, text: string | undefined, size: number): RawChild | null {
    const { fitting } = this;
    if (text === undefined || text === '') {
      return null;
    }
    if (own === null) {
      return fitting.child(titleXml(text, size));
    }
    const { tag, children } = takeApart(own);
    const known =
      pieceOf(own, 'tx', 'rich') ?? pieceOf(own, 'txPr') ?? pieceOf(titleXml('', size), 'tx', 'rich')!;
    const part = (...path: string[]): string => pieceOf(known, ...path) ?? '';
    const tx =
      `<c:tx><c:rich>${part('bodyPr') || '<a:bodyPr/>'}${part('lstStyle')}<a:p>${part('p', 'pPr')}` +
      `<a:r>${part('p', 'r', 'rPr')}<a:t>${escapeXml(text)}</a:t></a:r></a:p></c:rich></c:tx>`;
    const now = withChild(children, TITLE_ORDER, ['tx'], fitting.child(tx));
    return { name: 'title', xml: putTogether({ tag, children: now.filter(({ name }) => name !== 'txPr') }) };
  }

  private legend(chart: string): string {
    const { legend } = this.now;
    const place = legend === 'none' ? undefined : legend;
    const has = (own: RawElement): boolean => childOf(own, 'legend') !== undefined;
    const isShown = has(this.fresh);
    // One that comes and goes with the number of its names, which are none without data.
    const isOther = this.series.length > 0 && isShown !== has(takeApart(chart));
    if (!this.differs('legend', 'unlisted') && !isOther) {
      return chart;
    }
    return onChild(chart, CHART_ORDER, 'legend', (own) => {
      if (!isShown) {
        return null;
      }
      if (own === null) {
        return this.fitting.child(legendXml(this.now));
      }
      const listed = this.differs('unlisted')
        ? this.renewed(own, LEGEND_ORDER, ['legendEntry'], legendXml(this.now))
        : own;
      if (!this.differs('legend')) {
        return { name: 'legend', xml: listed };
      }
      const placed = onChild(listed, LEGEND_ORDER, 'legendPos', () =>
        this.fitting.child(val('legendPos', legendPlace(place))),
      );
      return { name: 'legend', xml: onChild(placed, LEGEND_ORDER, 'layout', () => null) };
    });
  }
}

/** How many cells have the slices of the pie `spec`, or as many rows and columns. */
function sliceCount({ source, series }: ChartSpec): number | undefined {
  const cells = source ?? series?.[0]?.values;
  return isSource(cells) ? cellCount(cells) : undefined;
}
