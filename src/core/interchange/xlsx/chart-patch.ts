// SPDX-License-Identifier: MIT
/**
 * Changes to a chart part: the settings the user changed are written into it,
 * and everything else about the chart stays, such as its fonts, grid lines,
 * trend lines and the kinds of chart it combines. Only another type of chart
 * has its plot and axes made anew.
 */
import {
  chartColor,
  type ChartSource,
  type ChartSpec,
  hasSides,
  isMixed,
  isRound,
  isSource,
  labelPartsOf,
  MAX_CHART_SERIES,
  onSecondAxis,
  seriesType,
} from '../../workbook/sheet-charts';
import { lineOf } from '../../workbook/chart-lines';
import type { DisplayLanguageId } from '../../workbook/display-language';
import type { Worksheet } from '../../workbook/worksheet';
import { type Area, isPartOnSheet, overlaps, readArea } from './area';
import { arrange, AXIS_ORDER, canTurn } from './chart-arrange';
import { withReference } from './chart-cache';
import { innermost, POINT_PARTS } from './chart-layout';
import { colored, markerIn, withLine } from './chart-lines';
import { LABEL_FLAGS, labelFormat } from './chart-numbers';
import { hasDepth, isAxis, isPlot, numberIn, type Plot, PlotArea, type PlotKind } from './chart-plots';
import { labelsXml, legendPlace, legendXml, solid, titleXml, val } from './chart-write';
import { attrOf, innerText, mapElements, onTag, textIn } from './moved-xml';
import { FILLS, Fitting, SHAPE_ORDER } from './object-patch';
import {
  onChild,
  pieceOf,
  putTogether,
  type RawChild,
  type RawElement,
  takeApart,
  withAttr,
  withChild,
  within,
} from './raw-xml';
import { escapeXml } from './xml';

const CHART_ORDER = [
  ...['title', 'autoTitleDeleted', 'pivotFmts', 'view3D', 'floor', 'sideWall', 'backWall', 'plotArea'],
  ...['legend', 'plotVisOnly', 'dispBlanksAs', 'showDLblsOverMax', 'extLst'],
];
const TITLE_ORDER = ['tx', 'layout', 'overlay', 'spPr', 'txPr', 'extLst'];
const LEGEND_ORDER = ['legendPos', 'legendEntry', 'layout', 'overlay', 'spPr', 'txPr', 'extLst'];
const SERIES_ORDER = [
  ...['idx', 'order', 'tx', 'spPr', 'invertIfNegative', 'pictureOptions', 'marker', 'explosion', 'dPt'],
  ...['dLbls', 'trendline', 'errBars', 'cat', 'val', 'xVal', 'yVal', 'smooth', 'shape', 'extLst'],
];
const LABELS_ORDER = [
  ...['dLbl', 'delete', 'numFmt', 'spPr', 'txPr', 'dLblPos', 'showLegendKey', 'showVal', 'showCatName'],
  ...[
    'showSerName',
    'showPercent',
    'showBubbleSize',
    'separator',
    'showLeaderLines',
    'leaderLines',
    'extLst',
  ],
];
/** What of a series says which cells it shows. */
const SOURCES = ['tx', 'cat', 'val'] as const;
type SourceName = (typeof SOURCES)[number];
/** What a series keeps in a plot of another type. */
const KEPT_ANYWHERE = ['idx', 'order', 'trendline', 'errBars'];
/** What of a chart is about plots with depth. */
const DEPTH = ['view3D', 'floor', 'sideWall', 'backWall'];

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
  return patcher.isMadeOver && own.children.some(({ name }) => name === 'pivotSource')
    ? null
    : mapElements(xml, new Map([['chart', (known) => patcher.patch(known)]]));
}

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
  private readonly isOtherType: boolean;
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
    this.isRestored = this.differs('shownOnly');
    // The first column of one range is where points are, whatever is in it.
    const isRearranged = !!now.source && (before.type === 'scatter') !== (now.type === 'scatter');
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
      const cells =
        source ?? series?.[i]?.[name === 'tx' ? 'name' : name === 'cat' ? 'categories' : 'values'];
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

  private differs(...keys: ReadonlyArray<keyof ChartSpec>): boolean {
    return keys.some((key) => JSON.stringify(this.before[key]) !== JSON.stringify(this.now[key]));
  }

  patch(chart: string): string {
    const { now, isOtherType } = this;
    const settled = within(chart, 'plotArea', (own) => {
      let area = isOtherType ? this.otherPlots(own) : this.samePlots();
      if (isOtherType || this.differs('xTitle')) {
        area = this.axisTitle(area, null, now.xTitle);
      }
      if (isOtherType || this.differs('yTitle')) {
        area = this.axisTitle(area, 0, now.yTitle);
      }
      return isOtherType || this.differs('y2Title') ? this.axisTitle(area, 1, now.y2Title) : area;
    });
    const shown = this.isRestored
      ? onChild(settled, CHART_ORDER, 'plotVisOnly', () =>
          this.fitting.child(val('plotVisOnly', now.shownOnly === true)),
        )
      : settled;
    return this.legend(this.title(isOtherType ? withoutDepth(shown) : shown));
  }

  // ----- Plots -----

  /** The plots with the series they have now, those that were there in their own looks. */
  private samePlots(): string {
    const { own: area, isReread, series: fresh } = this;
    const { highest } = area;
    const hasOtherLabels = this.differs('dataLabels', 'labels');
    const moved: Array<{ i: number; xml: string; plot: Plot }> = [];
    arrange(
      area,
      { spec: this.before, count: this.count },
      { spec: this.now, count: fresh.length },
      this.fitting,
      this.language,
    );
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
      if (hasOtherLabels) xml = this.labels(xml, i, childOf(plot.element, 'dLbls'));
      own.xml = this.lined(this.colors(xml, i, plot.name), i, plot);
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
    const others = children.filter((own) => !isDrawn(own) && own.name !== 'dTable');
    return putTogether({ tag, children: [...others.slice(0, place), ...made, ...others.slice(place)] });
  }

  /** The series `xml` written anew, number `i` of the chart, as one of the plot `plot`, which may be of another type. */
  private seriesOf(plot: string, xml: string, i: number): string {
    if (hasSides(this.now.type)) {
      return xml;
    }
    const { tag, children } = takeApart(xml);
    const kept = children.filter(
      ({ name }) => name !== 'spPr' && (name !== 'invertIfNegative' || plot.startsWith('bar')),
    );
    const color = solid(chartColor(this.now, i));
    const look = `<c:spPr>${color}</c:spPr>`;
    return putTogether({ tag, children: withChild(kept, SERIES_ORDER, ['spPr'], this.fitting.child(look)) });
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

  /** `props`, the looks of a series or a slice, filled with the color number `i`; new ones when it is null. */
  private filled(props: string | null, i: number): RawChild {
    const { fitting, now } = this;
    const own = props ?? fitting.fit('<c:spPr/>');
    return {
      name: 'spPr',
      xml: onChild(own, SHAPE_ORDER, FILLS, () => fitting.child(solid(chartColor(now, i)))),
    };
  }

  /** The series `xml`, number `i` of the chart, in its color where that is another one; a pie's slices in theirs. */
  private colors(xml: string, i: number, plot: string): string {
    const { before, now, fitting } = this;
    const isNew = (index: number): boolean => chartColor(before, index) !== chartColor(now, index);
    if (isRound(now.type)) {
      return i === 0 || now.type === 'doughnut' ? this.sliceColors(xml, isNew) : xml;
    }
    if (!isNew(i)) {
      return xml;
    }
    if (!plot.startsWith('line') && !plot.startsWith('scatter')) {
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
    return ['line', 'scatter'].includes(type) && seriesType(now, i) === type
      ? withLine(xml, [lineOf(before, i), lineOf(now, i)], solid(chartColor(now, i)), SERIES_ORDER, fitting)
      : xml;
  }

  private sliceColors(xml: string, isNew: (slice: number) => boolean): string {
    const { before, now, fitting, isReread } = this;
    const known = before.colors?.length ?? 0;
    const shown = takeApart(this.series[0] ?? '<ser/>').children.filter(({ name }) => name === 'dPt').length;
    const count = Math.max(known, now.colors?.length ?? 0, isReread ? shown : 0);
    let out = xml;
    for (let slice = 0; slice < Math.min(count, MAX_CHART_SERIES); slice++) {
      if (isNew(slice) || (isReread && slice >= known && slice < shown)) {
        const paint = (own: string): string =>
          onChild(own, POINT_ORDER, 'spPr', (props) => this.filled(props, slice));
        out = withSlice(out, slice, paint, fitting);
      }
    }
    return out;
  }

  /**
   * The series `xml`, number `i` of the chart, with the labels it has now, or
   * none. Those it has, or else the ones `ofPlot` that count for all series
   * of its plot, stay in their looks.
   */
  private labels(xml: string, i: number, ofPlot: string | undefined): string {
    const { now, language, fitting } = this;
    const parts = labelPartsOf(now, i);
    const made = parts.length === 0 ? '' : labelsXml(now, i, language);
    return onChild(xml, SERIES_ORDER, 'dLbls', (own) => {
      const known = own ?? ofPlot;
      if (made === '') {
        return null;
      }
      if (known === undefined || takeApart(known).children.some(({ name }) => name === 'delete')) {
        return fitting.child(made);
      }
      const flags = Object.values(LABEL_FLAGS).reduce(
        (all, name) => onChild(all, LABELS_ORDER, name, () => fitting.child(pieceOf(made, name)!)),
        known,
      );
      const format = pieceOf(made, 'numFmt');
      const old = labelPartsOf(this.before, i);
      // The app does not know the format of labels that were not shown.
      const isOther = old.length === 0 || labelFormat(this.before, old, language) !== (format ?? '');
      return {
        name: 'dLbls',
        xml: isOther
          ? onChild(flags, LABELS_ORDER, 'numFmt', () => (format === null ? null : fitting.child(format)))
          : flags,
      };
    });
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
      return chart;
    }
    const titled = onChild(chart, CHART_ORDER, 'title', (own) => this.titled(own, now.title, 1200));
    return onChild(titled, CHART_ORDER, 'autoTitleDeleted', () =>
      fitting.child(val('autoTitleDeleted', now.title === undefined)),
    );
  }

  /** The plot area `area` with the title `text` at its value axis number `n`, or at that of the categories. */
  private axisTitle(area: string, n: number | null, text: string | undefined): string {
    const { tag, children } = takeApart(area);
    const { valueAxes, namesAxis } = new PlotArea(area);
    const id = n === null ? namesAxis : valueAxes[n];
    const axis = children.find((own) => isAxis(own) && attrOf(pieceOf(own.xml, 'axId') ?? '', 'val') === id);
    if (axis) {
      axis.xml = onChild(axis.xml, AXIS_ORDER, 'title', (own) => this.titled(own, text, 1000));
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
    const known = pieceOf(own, 'tx', 'rich') ?? pieceOf(own, 'txPr') ?? '<c:rich/>';
    const part = (...path: string[]): string => pieceOf(known, ...path) ?? '';
    const tx =
      `<c:tx><c:rich>${part('bodyPr') || '<a:bodyPr/>'}${part('lstStyle')}<a:p>${part('p', 'pPr')}` +
      `<a:r>${part('p', 'r', 'rPr')}<a:t>${escapeXml(text)}</a:t></a:r></a:p></c:rich></c:tx>`;
    const now = withChild(children, TITLE_ORDER, ['tx'], fitting.child(tx));
    return { name: 'title', xml: putTogether({ tag, children: now.filter(({ name }) => name !== 'txPr') }) };
  }

  private legend(chart: string): string {
    if (!this.differs('legend') && !this.isMadeOver) {
      return chart;
    }
    const { legend } = this.now;
    const isShown = this.fresh.children.some(({ name }) => name === 'legend');
    return onChild(chart, CHART_ORDER, 'legend', (own) => {
      if (legend === 'none') {
        return null;
      }
      if (own === null) {
        return isShown ? this.fitting.child(legendXml(legend)) : null;
      }
      if (!this.differs('legend')) {
        return { name: 'legend', xml: own };
      }
      const placed = onChild(own, LEGEND_ORDER, 'legendPos', () =>
        this.fitting.child(val('legendPos', legendPlace(legend))),
      );
      return { name: 'legend', xml: onChild(placed, LEGEND_ORDER, 'layout', () => null) };
    });
  }
}

const POINT_ORDER = [
  'idx',
  'invertIfNegative',
  'marker',
  'bubble3D',
  'explosion',
  'spPr',
  'pictureOptions',
  'extLst',
];

const childOf = ({ children }: RawElement, name: string): string | undefined =>
  children.find((own) => own.name === name)?.xml;

/** Whether the series `xml` is one of points. Most have no such text at all, which takes less than reading them. */
const isOfPoints = (xml: string): boolean =>
  xml.includes(POINT_PARTS.val) && pieceOf(xml, POINT_PARTS.val) !== null;

/** What the part `name` is called in the series `xml`: one of points has names of its own. */
const partName = (xml: string, name: SourceName): string =>
  (isOfPoints(xml) ? POINT_PARTS[name] : undefined) ?? name;

/** The element `xml` under the name `name`. */
function renamed(xml: string, name: string): string {
  const { tag, children } = takeApart(xml);
  return putTogether({ tag: tag.replace(/^(<(?:[^\s/>:]+:)?)[^\s/>]+/, `$1${name}`), children });
}

/** The reference to the cells that the part `name` of the series `xml` is in, or an empty text. */
const formulaIn = (xml: string, name: SourceName): string =>
  ['strRef', 'numRef', 'multiLvlStrRef']
    .map((ref) => textIn(xml, partName(xml, name), ref, 'f'))
    .find((f) => f !== '') ?? '';

/** The cells that the part `name` of the series `xml` is in; null when it names none, or more than one range. */
function areaIn(xml: string, name: SourceName): Area | null {
  const own = (part: SourceName): Area | null => {
    const formula = formulaIn(xml, part);
    return readArea(formula.slice(formula.lastIndexOf('!') + 1));
  };
  const area = own(name);
  return area && name === 'cat' ? innermost(area, own('val')) : area;
}

/** Whether two series have the part `name` in the same cells, written with or without quotes. */
function isSameCells(a: string, b: string, name: SourceName): boolean {
  const [own, other] = [a, b].map((xml) => formulaIn(xml, name).replace(/['$]/g, ''));
  return own !== '' && own === other;
}

/** Whether the names of the categories of two series are in the same cells, with groups around them in `a`. */
const isSameNames = (a: string, b: string, name: SourceName): boolean =>
  name === 'cat' &&
  textIn(a, partName(a, 'cat'), 'multiLvlStrRef', 'f') !== '' &&
  JSON.stringify(areaIn(a, 'cat')) === JSON.stringify(areaIn(b, 'cat'));

/** The chart `chart` without what only plots with depth have. */
const withoutDepth = (chart: string): string => onChild(chart, CHART_ORDER, DEPTH, () => null);

/** The series `xml` as number `n` of its chart. */
const numbered = (xml: string, n: number): string =>
  ['idx', 'order'].reduce(
    (now, name) => within(now, name, (own) => onTag(own, (tag) => withAttr(tag, 'val', n))),
    xml,
  );

/** The name the series `xml` has stored, or null. */
function nameIn(xml: string): string | null {
  const tx = childOf(takeApart(xml), 'tx');
  const values: string[] = [];
  mapElements(tx ?? '', new Map([['v', (own) => (values.push(innerText(own)), own)]]));
  return values[0] ?? null;
}

/** The pie's series `xml` with its slice number `n` as `change` gives it back, in the order of the slices. */
function withSlice(xml: string, n: number, change: (slice: string) => string, fitting: Fitting): string {
  const { tag, children } = takeApart(xml);
  const numberOf = (own: RawChild): number => (own.name === 'dPt' ? (numberIn(own.xml, 'idx') ?? -1) : -1);
  const known = children.findIndex((own) => numberOf(own) === n);
  if (known >= 0) {
    children[known] = { name: 'dPt', xml: change(children[known].xml) };
    return putTogether({ tag, children });
  }
  const made = {
    name: 'dPt',
    xml: change(fitting.fit(`<c:dPt>${val('idx', n)}${val('bubble3D', false)}</c:dPt>`)),
  };
  const place = SERIES_ORDER.indexOf('dPt');
  const after = children.findIndex((own) => numberOf(own) > n || SERIES_ORDER.indexOf(own.name) > place);
  children.splice(after < 0 ? children.length : after, 0, made);
  return putTogether({ tag, children });
}
