// SPDX-License-Identifier: MIT
/**
 * Changes to a chart part: the settings the user changed are written into it,
 * and everything else about the chart stays, such as its fonts, grid lines,
 * trend lines and the kinds of chart it combines. Only another type of chart
 * has its plot and axes made anew.
 */
import { chartColor, type ChartSpec, isRound, MAX_CHART_SERIES } from '../../workbook/sheet-charts';
import type { Worksheet } from '../../workbook/worksheet';
import { type Area, isPartOnSheet, overlaps, readArea } from './area';
import { arranged, AXIS_ORDER, canTurn } from './chart-arrange';
import { withReference } from './chart-cache';
import { PLOTS } from './chart-read';
import { legendPlace, legendXml, solid, titleXml, val } from './chart-write';
import { attrOf, innerText, mapElements, onTag, textIn } from './moved-xml';
import { FILLS, Fitting, LINE_ORDER, SHAPE_ORDER } from './object-patch';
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
import { escapeXml, numAttr } from './xml';

const CHART_ORDER = [
  ...['title', 'autoTitleDeleted', 'pivotFmts', 'view3D', 'floor', 'sideWall', 'backWall', 'plotArea'],
  ...['legend', 'plotVisOnly', 'dispBlanksAs', 'showDLblsOverMax', 'extLst'],
];
const TITLE_ORDER = ['tx', 'layout', 'overlay', 'spPr', 'txPr', 'extLst'];
const LEGEND_ORDER = ['legendPos', 'legendEntry', 'layout', 'overlay', 'spPr', 'txPr', 'extLst'];
const SERIES_ORDER = [
  ...['idx', 'order', 'tx', 'spPr', 'invertIfNegative', 'pictureOptions', 'marker', 'explosion', 'dPt'],
  ...['dLbls', 'trendline', 'errBars', 'cat', 'val', 'smooth', 'shape', 'extLst'],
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
const SOURCES = ['tx', 'cat', 'val'];

const isAxis = (name: string): boolean => /^(?:cat|val|date|ser)Ax$/.test(name);
const isPlot = (name: string): boolean => name.endsWith('Chart');

/** Whether the app reads the series of a plot: not of an axis, or a plot it does not have. */
const isKnown = (name: string): boolean => PLOTS[name] !== undefined;

/** What a chart of the file is to be made of. */
interface ChartNow {
  /** The chart written anew, or null when it has no data. */
  fresh: string | null;
  /** The worksheet whose cells it shows. */
  sheet: Pick<Worksheet, 'rowCount' | 'columnCount'> | null;
  strict: boolean;
}

/**
 * The chart part `xml`, which the app has as `before`, as `now`. Null when
 * the change cannot be made: the chart shows a pivot table, or nothing.
 */
export function patchChart(
  xml: string,
  before: ChartSpec,
  now: ChartSpec,
  { fresh, sheet, strict }: ChartNow,
): string | null {
  const own = takeApart(xml);
  const chart = childOf(own, 'chart');
  if (fresh === null || chart === undefined) {
    return before === now ? xml : null;
  }
  const patcher = new ChartPatcher(before, now, chart, fresh, new Fitting(own.tag, strict));
  patcher.compare(sheet);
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
  private readonly plotArea: RawElement;
  /** The plots of the file that the app reads. */
  private readonly plots: readonly RawChild[];
  /** Whether it is of a type that its plots cannot show. */
  private readonly isOtherType: boolean;
  /** Whether it shows other cells or data. */
  private isReread: boolean;
  private made: readonly string[] | null = null;

  constructor(
    private readonly before: ChartSpec,
    private readonly now: ChartSpec,
    /** The chart of the file. */
    chart: string,
    fresh: string,
    private readonly fitting: Fitting,
  ) {
    this.fresh = takeApart(childOf(takeApart(fresh), 'chart')!);
    this.plotArea = takeApart(childOf(this.fresh, 'plotArea')!);
    const area = childOf(takeApart(chart), 'plotArea');
    this.plots = area === undefined ? [] : takeApart(area).children.filter(({ name }) => isKnown(name));
    const names = this.plots.map(({ name }) => name);
    this.isOtherType = this.differs('type') && !canTurn(before, now, names);
    this.isReread = this.differs('source', 'data', 'seriesInRows');
  }

  /** Whether the app has the series `xml` of the file, number `i`: it has a limit, and may have only the first of a round chart. */
  private hasSeries(xml: string, i: number): boolean {
    const { type, data, source } = this.before;
    if (!isRound(type) || i === 0 || i >= MAX_CHART_SERIES) {
      return i < MAX_CHART_SERIES;
    }
    const cells = valuesOf(xml);
    return data ? i < data.series.length : !!source && !!cells && overlaps(source, cells);
  }

  get isMadeOver(): boolean {
    return this.isOtherType || this.isReread;
  }

  /** See whether the chart of the file names the cells it shows in the app, those of `sheet`. */
  compare(sheet: ChartNow['sheet']): void {
    if (this.isMadeOver || !this.now.source || !sheet) {
      return;
    }
    const known = this.plots.flatMap(({ xml }) =>
      takeApart(xml).children.filter(({ name }) => name === 'ser'),
    );
    const own = known.filter(({ xml }, i) => this.hasSeries(xml, i)).map(({ xml }) => valuesOf(xml));
    const fresh = this.series.map(valuesOf);
    const isSame = (at: Area | null, i: number): boolean =>
      at === null || (fresh[i] ? isPartOnSheet(fresh[i], at, sheet.rowCount, sheet.columnCount) : false);
    this.isReread = own.length !== fresh.length || !own.every(isSame);
  }

  private differs(...keys: ReadonlyArray<keyof ChartSpec>): boolean {
    return keys.some((key) => JSON.stringify(this.before[key]) !== JSON.stringify(this.now[key]));
  }

  patch(chart: string): string {
    const { now, isOtherType } = this;
    const settled = within(chart, 'plotArea', (own) => {
      let area = isOtherType
        ? this.otherPlot(own)
        : arranged(this.samePlots(own), this.before, now, this.fitting);
      if (isOtherType || this.differs('xTitle')) {
        area = this.axisTitle(area, ['catAx', 'dateAx'], now.xTitle);
      }
      return isOtherType || this.differs('yTitle') ? this.axisTitle(area, ['valAx'], now.yTitle) : area;
    });
    return this.legend(this.title(settled));
  }

  // ----- Plots -----

  /** The plots with the series they have now, those that were there in their own looks. */
  private samePlots(area: string): string {
    const { isReread } = this;
    const { tag, children } = takeApart(area);
    const plots = children.map((own) => (isKnown(own.name) ? takeApart(own.xml) : null));
    const fresh = this.series;
    let at = 0;
    let highest = -1;
    plots.forEach((plot, p) => {
      if (!plot) {
        return;
      }
      const { name } = children[p];
      const hasMarkers = plot.children.some(({ name: own, xml }) => own === 'marker' && isOn(xml));
      plot.children = plot.children.flatMap((own) => {
        if (own.name !== 'ser') {
          return own.name === 'dLbls' && this.differs('dataLabels') ? [] : [own];
        }
        const i = at++;
        let { xml } = own;
        highest = Math.max(highest, ...['idx', 'order'].map((key) => numberIn(xml, key)));
        if (!this.hasSeries(xml, i)) {
          return [own];
        }
        if (isReread && i >= fresh.length) {
          return [];
        }
        if (isReread) xml = this.withCells(xml, fresh[i]);
        if (this.differs('dataLabels')) xml = this.labels(xml, fresh[i] ?? fresh[0]);
        return [{ name: 'ser', xml: this.colors(xml, i, name, hasMarkers) }];
      });
    });
    const last = plots.reduce((found, plot, p) => (plot ? p : found), -1);
    if (isReread && last >= 0 && at < fresh.length) {
      const own = plots[last]!;
      const added = fresh.slice(at).map((ser, i) => ({
        name: 'ser',
        xml: numbered(this.seriesOf(children[last].name, ser, at + i), highest + 1 + i),
      }));
      const after = own.children.reduce((to, { name }, i) => (BEFORE_SERIES.has(name) ? i + 1 : to), 0);
      const known = own.children.map(({ name }) => name).lastIndexOf('ser') + 1;
      own.children.splice(Math.max(known, after), 0, ...added);
    }
    const made = children.map((own, p) => (plots[p] ? { ...own, xml: putTogether(plots[p]) } : own));
    return putTogether({ tag, children: made });
  }

  /** The plot area with a plot of another type, whose series show the cells of the ones there. */
  private otherPlot(area: string): string {
    const { tag, children } = takeApart(area);
    const known = children.flatMap(({ name, xml }) =>
      isKnown(name) ? takeApart(xml).children.filter((own) => own.name === 'ser') : [],
    );
    const isDrawn = ({ name }: RawChild): boolean => isPlot(name) || isAxis(name);
    let at = 0;
    const made = this.plotArea.children.filter(isDrawn).map(({ name, xml }) => {
      const plot = takeApart(xml);
      plot.children = plot.children.map((own) => {
        const source = own.name === 'ser' ? known[at++] : undefined;
        return source && !this.isReread ? { name: 'ser', xml: this.withCells(own.xml, source.xml) } : own;
      });
      return { name, xml: this.fitting.fit(putTogether(plot)) };
    });
    const place = children.findIndex(isDrawn);
    const others = children.filter((own) => !isDrawn(own) && own.name !== 'dTable');
    return putTogether({ tag, children: [...others.slice(0, place), ...made, ...others.slice(place)] });
  }

  /** The series of the chart written anew. */
  private get series(): readonly string[] {
    const plot = this.plotArea.children.find(({ name }) => isPlot(name));
    return (this.made ??= takeApart(plot!.xml).children.flatMap(({ name, xml }) =>
      name === 'ser' ? [this.fitting.fit(xml)] : [],
    ));
  }

  /** The series `xml` written anew, number `i` of the chart, as one of the plot `plot`, which may be of another type. */
  private seriesOf(plot: string, xml: string, i: number): string {
    const { tag, children } = takeApart(xml);
    const isLine = plot.startsWith('line');
    const kept = children.filter(
      ({ name }) =>
        name !== 'spPr' &&
        ((name !== 'marker' && name !== 'smooth') || isLine) &&
        (name !== 'invertIfNegative' || plot.startsWith('bar')),
    );
    const color = solid(chartColor(this.now, i));
    const look = `<c:spPr>${isLine ? `<a:ln w="19050" cap="rnd">${color}<a:round/></a:ln>` : color}</c:spPr>`;
    return putTogether({ tag, children: withChild(kept, SERIES_ORDER, ['spPr'], this.fitting.child(look)) });
  }

  /** The series `xml` with the name, categories and values of `source`. */
  private withCells(xml: string, source: string): string {
    return SOURCES.reduce((now, name) => {
      const piece = pieceOf(source, name);
      return onChild(now, SERIES_ORDER, name, (own) => {
        if (piece === null) {
          return name === 'tx' && own !== null && this.isTitle(own) ? { name, xml: own } : null;
        }
        return { name, xml: own === null ? piece : withReference(own, piece) };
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
  private colors(xml: string, i: number, plot: string, hasMarkers: boolean): string {
    const { before, now, fitting } = this;
    const isNew = (index: number): boolean => chartColor(before, index) !== chartColor(now, index);
    if (isRound(now.type)) {
      return i === 0 || now.type === 'doughnut' ? this.sliceColors(xml, isNew) : xml;
    }
    if (!isNew(i)) {
      return xml;
    }
    if (!plot.startsWith('line')) {
      return onChild(xml, SERIES_ORDER, 'spPr', (own) => this.filled(own, i));
    }
    const lined = onChild(xml, SERIES_ORDER, 'spPr', (own) => {
      const props = own ?? fitting.fit('<c:spPr/>');
      const isFilled = takeApart(props).children.some(({ name }) => FILLS.includes(name));
      const line = (known: string | null): RawChild => ({
        name: 'ln',
        xml: onChild(known ?? fitting.fit('<a:ln/>'), LINE_ORDER, FILLS, () =>
          fitting.child(solid(chartColor(now, i))),
        ),
      });
      return {
        name: 'spPr',
        xml: onChild(isFilled ? this.filled(props, i).xml : props, SHAPE_ORDER, 'ln', line),
      };
    });
    // Points that are drawn do not take the color of the line.
    return onChild(lined, SERIES_ORDER, 'marker', (own) => {
      const symbol = childOf(takeApart(own ?? '<marker/>'), 'symbol');
      if (own === null ? !hasMarkers : symbol !== undefined && attrOf(symbol, 'val') === 'none') {
        return own === null ? null : { name: 'marker', xml: own };
      }
      const marker = own ?? fitting.fit('<c:marker/>');
      return { name: 'marker', xml: onChild(marker, MARKER_ORDER, 'spPr', (props) => this.filled(props, i)) };
    });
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

  /** The series `xml` with or without the values next to it; `like` is one that has them as they are to be. */
  private labels(xml: string, like: string | undefined): string {
    if (!this.now.dataLabels) {
      return onChild(xml, SERIES_ORDER, 'dLbls', () => null);
    }
    const made = pieceOf(like ?? '<c:ser/>', 'dLbls');
    return onChild(xml, SERIES_ORDER, 'dLbls', (own) =>
      own === null || takeApart(own).children.some(({ name }) => name === 'delete')
        ? made === null
          ? null
          : { name: 'dLbls', xml: made }
        : {
            name: 'dLbls',
            xml: onChild(own, LABELS_ORDER, 'showVal', () => this.fitting.child(val('showVal', true))),
          },
    );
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

  private axisTitle(area: string, names: readonly string[], text: string | undefined): string {
    const { tag, children } = takeApart(area);
    const [axis] = names.flatMap((name) => children.find((own) => own.name === name) ?? []);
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

/** What stands before the series of a plot. */
const BEFORE_SERIES = new Set(['barDir', 'grouping', 'varyColors']);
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

const MARKER_ORDER = ['symbol', 'size', 'spPr', 'extLst'];

/** Whether the element `xml` says yes, which it does without a value too. */
const isOn = (xml: string): boolean => !/^(?:0|false)$/.test(attrOf(xml, 'val') ?? '1');

const childOf = ({ children }: RawElement, name: string): string | undefined =>
  children.find((own) => own.name === name)?.xml;

/** The cells the values of the series `xml` are in; null when it names none, or more than one range. */
const valuesOf = (xml: string): Area | null => {
  const formula = textIn(xml, 'val', 'numRef', 'f');
  return readArea(formula.slice(formula.lastIndexOf('!') + 1));
};

/** The number the child `name` of `xml` gives, -1 for none. */
const numberIn = (xml: string, name: string): number => {
  const own = childOf(takeApart(xml), name);
  return (own === undefined ? null : numAttr(attrOf(own, 'val'))) ?? -1;
};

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
  const numberOf = (own: RawChild): number => (own.name === 'dPt' ? numberIn(own.xml, 'idx') : -1);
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
