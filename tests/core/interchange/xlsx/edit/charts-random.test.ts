// SPDX-License-Identifier: MIT
/**
 * Many changes of charts in a row, picked by a fixed sequence of numbers and
 * saved into an `.xlsx` file: opened again, it has to have the same charts.
 */
import { describe, expect, it } from 'vitest';
import { hideLines, showLines } from '../../../../../src/app/state/hidden-lines';
import { cellLabel } from '../../../../../src/core/formula';
import type { NumberFormat } from '../../../../../src/core/workbook/cell/style';
import { type ChartAxis, LABEL_PARTS } from '../../../../../src/core/workbook/chart/axes';
import {
  type ChartErrors,
  type ChartLinks,
  type ChartTrend,
  TREND_KINDS,
} from '../../../../../src/core/workbook/chart/analysis';
import { type ChartPoint, LABEL_PLACES } from '../../../../../src/core/workbook/chart/looks';
import { linesFor, type LineLook } from '../../../../../src/core/workbook/chart/lines';
import { chartData } from '../../../../../src/core/workbook/chart/data';
import {
  CHART_LEGENDS,
  CHART_TYPES,
  type ChartSource,
  type ChartSpec,
  MIXED_TYPES,
  withSecondAxis,
  withSeriesType,
} from '../../../../../src/core/workbook/sheet/charts';
import {
  axes,
  bars,
  bySecond,
  chartFrame,
  chartPart,
  DRAWING_NS,
  oneCell,
  openDrawing,
  pointAxes,
  points,
  pointSeries,
  RED,
  sameObjects,
  secondAxes,
  series,
  setObjects,
} from '../../../../support/xlsx-drawings';
import { numbers, type OpenXlsx } from '../../../../support/xlsx-edits';

const FILL = `<c:spPr>${RED}</c:spPr>`;
const TITLE =
  '<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:rPr sz="1800"/><a:t>Sales</a:t></a:r></a:p></c:rich></c:tx></c:title>';
const LEGEND = '<c:legend><c:legendPos val="r"/></c:legend>';
const LABELS = '<c:dLbls><c:showVal val="1"/></c:dLbls>';
const other = (name: string, own: string): string =>
  `<c:${name}><c:grouping val="standard"/>${own}<c:axId val="1"/><c:axId val="2"/></c:${name}>`;
const slice = (i: number): string => `<c:dPt><c:idx val="${i}"/>${FILL}</c:dPt>`;
const NAME = /<c:tx>.*?<\/c:tx>/;

/** A series that has its last two values only, away from its name. */
const apart = (own: string): string =>
  own.replace(/\$2:/g, '$4:').replace(/<c:(str|num)Cache>.*?<\/c:\1Cache>/g, '');

const PARTS = [
  chartPart(bars(series(0, FILL) + series(1)) + axes(TITLE), { before: TITLE, after: LEGEND }),
  chartPart(bars(series(0)) + axes()),
  chartPart(bars(series(0, LABELS)) + other('lineChart', series(1, FILL)) + axes('', TITLE), {
    after: LEGEND,
  }),
  chartPart(other('areaChart', series(0) + series(1, FILL)) + axes()),
  chartPart(`<c:pieChart>${series(0, slice(1) + slice(3))}</c:pieChart>`, { after: LEGEND }),
  chartPart(`<c:doughnutChart>${series(0)}${series(1)}<c:holeSize val="50"/></c:doughnutChart>`),
  // Bars that lie in stacks, from the bottom up, with their axes where they are then.
  chartPart(
    bars(series(0, FILL) + series(1))
      .replace('"col"', '"bar"')
      .replace('"clustered"', '"percentStacked"')
      .replace('<c:axId', '<c:overlap val="100"/>$&') +
      axes(TITLE, TITLE).replace('"b"', '"L"').replace('"l"', '"b"').replace('"L"', '"l"'),
    { after: LEGEND.replace('"r"', '"t"') },
  ),
  // The names of charts without a prefix.
  chartPart(bars(series(0, FILL + LABELS)) + axes(TITLE), { before: TITLE })
    .replace(/<(\/?)c:/g, '<$1')
    .replace('xmlns:c=', 'xmlns='),
  // Each name with the namespace it is of.
  chartPart(bars(series(0, FILL + LABELS) + series(1)) + axes(TITLE), { before: TITLE, after: LEGEND })
    .replace(/ xmlns:a="[^"]*"/, '')
    .replace(/<a:\w+/g, `$& xmlns:a="${DRAWING_NS}/main"`),
  // A name that is in no cell.
  chartPart(`<c:pieChart>${series(0, slice(0)).replace(NAME, '<c:tx><c:v>Own</c:v></c:tx>')}</c:pieChart>`),
  chartPart(bars(series(0, FILL).replace(NAME, '<c:tx><c:v>Own</c:v></c:tx>')) + axes(), { after: LEGEND }),
  // Lines by an axis of their own, before the bars in the chart.
  chartPart(
    bars(series(1, FILL)) +
      bySecond(other('lineChart', series(0, LABELS))) +
      axes(TITLE, TITLE) +
      secondAxes(TITLE),
    { after: LEGEND },
  ),
  // Points, those of one series and of two by two axes.
  chartPart(points(pointSeries(0, FILL)) + pointAxes(axes(TITLE, TITLE)), { after: LEGEND }),
  chartPart(
    points(pointSeries(0, LABELS)) +
      bySecond(points(pointSeries(1, FILL))) +
      pointAxes(axes(TITLE) + secondAxes(TITLE)),
    { after: LEGEND },
  ),
  // The axis of the categories is that of both plots, and the cells of the series are not in one range.
  chartPart(
    other('areaChart', apart(series(0, FILL))) +
      other('barChart', apart(series(1)))
        .replace('<c:grouping val="standard"/>', '<c:barDir val="col"/><c:grouping val="clustered"/>')
        .replace('axId val="2"', 'axId val="4"') +
      axes() +
      secondAxes()
        .replace(/<c:catAx>.*?<\/c:catAx>/, '')
        .replace('crossAx val="3"', 'crossAx val="1"'),
    { after: LEGEND },
  ),
];

const TEXTS = [undefined, 'One', 'A & B', 'First'];
const COLORS = ['#4472c4', '#ff0000', '#123456', '#00ff00'];

function change(book: OpenXlsx, next: (below: number) => number, step: number): void {
  const { state, tab, doc } = book;
  const all = doc.objects;
  const at = next(Math.max(1, all.length));
  const { chart } = all[at] ?? {};
  const count = chart ? (chartData(doc, chart)?.series.length ?? 0) : 0;
  const replace = (now: ChartSpec): void =>
    setObjects(book, (list) => list.map((object, i) => (i === at ? { ...object, chart: now } : object)));
  const set = (own: Partial<ChartSpec>): void =>
    replace(
      Object.fromEntries(
        Object.entries({ ...chart, ...own }).filter(([, value]) => value !== undefined),
      ) as unknown as ChartSpec,
    );
  const cells = (): ChartSource => {
    const [top, left] = [1 + next(3), 1 + next(2)];
    return { sheetId: doc.activeSheetId, top, left, bottom: top + 1 + next(2), right: left };
  };
  const from = (): { top: number; left: number } => ({ top: next(2), left: next(2) });
  const format = (): { format?: NumberFormat | null } =>
    [{}, { format: null }, { format: { kind: 'percent' as const, decimals: next(3), thousands: false } }][
      next(3)
    ];
  const typed = (): void => {
    const [row, col] = [next(6), 1 + next(2)];
    // A name stays or goes: the title a chart takes from its only series follows the name in the file only.
    const isNumber = /^\d+$/.test(doc.getValue(row, col));
    book.type({ [cellLabel(row, col)]: isNumber && next(3) === 0 ? 'text' : String(next(100)) });
  };
  /** One of `all` under the name `key`, or nothing for undefined. */
  const pickOf = <K extends string, T>(
    key: K,
    all: readonly T[],
  ): { [name in K]?: Exclude<T, undefined> } => {
    const value = all[next(all.length)];
    return (value === undefined ? {} : { [key]: value }) as { [name in K]?: Exclude<T, undefined> };
  };
  // An object is at the top of a hidden row in the file, wherever it is in one in the app.
  const freeRow = (): number => {
    const row = next(9);
    return doc.isLineHidden(doc.activeSheet, 'row', row) ? 8 : row;
  };
  const changes: Array<() => unknown> = [
    () => set({ title: TEXTS[next(4)] }),
    () => set({ xTitle: TEXTS[next(4)] }),
    () => set({ yTitle: TEXTS[next(4)] }),
    () => {
      const legend = CHART_LEGENDS[next(CHART_LEGENDS.length)];
      set({ legend: legend === 'right' ? undefined : legend });
    },
    () => set({ dataLabels: next(2) === 0 ? undefined : true }),
    () => {
      const parts = LABEL_PARTS.filter(() => next(2) === 0);
      const some = Array.from({ length: count }, (_, i) => i).filter(() => next(2) === 0);
      const labels = {
        ...(parts.length > 0 ? { parts } : {}),
        ...(some.length > 0 ? { series: some } : {}),
        ...format(),
      };
      set({ dataLabels: true, labels });
    },
    () => set({ xAxis: { ...(next(2) ? { hidden: true } : {}) } }),
    () => {
      const [min, step] = [next(20) - 10, 1 + next(5)];
      const axis: ChartAxis = {
        ...(next(2) ? { min } : {}),
        ...(next(2) ? { max: min + step * 4.5 } : {}),
        ...(next(2) ? { step } : {}),
        ...(next(2) ? { hidden: true } : {}),
        ...(next(2) ? { noLines: true } : {}),
        ...format(),
      };
      set({ [(['xAxis', 'yAxis', 'yAxis', 'y2Axis'] as const)[next(4)]]: axis });
    },
    () => set({ type: CHART_TYPES[next(CHART_TYPES.length)] }),
    () => set({ stacked: ([undefined, 'sum', 'percent'] as const)[next(3)] }),
    () => set({ reverse: next(2) === 0 ? undefined : true }),
    () => count > 0 && chart && replace(withSeriesType(chart, count, next(count), MIXED_TYPES[next(3)])),
    () => count > 0 && chart && replace(withSecondAxis(chart, count, next(count), next(3) > 0)),
    () => set({ y2Title: TEXTS[next(4)] }),
    () => chart?.series && set({ series: chart.series.map((own) => ({ ...own, values: cells() })) }),
    // Points at places of their own.
    () =>
      chart?.series &&
      chart.type === 'scatter' &&
      set({ series: chart.series.map((own) => ({ ...own, categories: cells() })) }),
    () =>
      chart?.series &&
      set({
        series:
          next(2) || chart.series.length < 2 ? [...chart.series, { values: cells() }] : chart.series.slice(1),
      }),
    () => set({ colors: Array.from({ length: next(5) }, () => COLORS[next(4)]) }),
    () =>
      chart?.source &&
      set({ source: { ...chart.source, ...from(), bottom: 3 + next(3), right: 2 + next(2) } }),
    () => chart?.source && set({ seriesInRows: next(2) === 0 ? undefined : true }),
    () => {
      const look = (): LineLook => ({
        ...pickOf('marker', [undefined, 'none', 'square', 'x', 'star', 'dot'] as const),
        ...pickOf('dash', [undefined, 'none', 'dash', 'dot', 'dashDot'] as const),
        ...pickOf('width', [undefined, 0.25, 2.25, 6]),
        ...pickOf('smooth', [undefined, true]),
      });
      set({
        lines: linesFor(
          chart?.type ?? 'bar',
          Array.from({ length: next(4) }, () => (next(3) ? look() : null)),
        ),
      });
    },
    () => set({ shownOnly: next(3) === 0 ? undefined : true }),
    () => set({ varied: next(2) ? true : undefined }),
    () => set({ blanks: ([undefined, 'zero', 'span'] as const)[next(3)] }),
    () => set({ filled: next(2) ? true : undefined }),
    () => set({ depth: next(2) ? true : undefined }),
    () =>
      set({
        bars: ([undefined, { gap: 20 }, { gap: 100, overlap: -30 }, { overlap: 40 }] as const)[next(4)],
      }),
    () => {
      const [start, hole, far] = [next(4) * 45, 10 + next(8) * 10, next(3) * 10];
      const slices = {
        ...(start > 0 ? { start } : {}),
        ...(hole !== 50 ? { hole } : {}),
        ...(far > 0 ? { apart: next(2) ? [far] : [0, far] } : {}),
      };
      set({ slices: Object.keys(slices).length > 0 ? slices : undefined });
    },
    () => set({ bubbles: next(2) ? { scale: 50, byWidth: true } : undefined }),
    () => {
      const card = {
        ...pickOf('fill', [undefined, 'none', '#fff2cc']),
        ...pickOf('line', [undefined, 'none', '#7f7f7f']),
        ...pickOf('plot', [undefined, '#eeeeee']),
        ...pickOf('ink', [undefined, '#123456']),
        ...pickOf('text', [undefined, 10, 12.5]),
        ...pickOf('heading', [undefined, 18]),
      };
      set({ card: Object.keys(card).length > 0 ? card : undefined });
    },
    () => {
      const links: ChartLinks = {
        ...pickOf('highLow', [undefined, true] as const),
        ...pickOf('upDown', [undefined, true] as const),
        ...pickOf('drop', [undefined, true] as const),
      };
      set({ links: Object.keys(links).length > 0 ? links : undefined });
    },
    () => {
      const trend = (): ChartTrend => ({
        kind: TREND_KINDS[next(3)],
        ...pickOf('forward', [undefined, 1.5]),
        ...pickOf('equation', [undefined, true]),
        color: COLORS[next(4)],
        width: 1.5,
      });
      set({ trends: Array.from({ length: 1 + next(2) }, () => (next(3) ? [trend()] : null)) });
    },
    () => {
      const own = (): ChartErrors => ({
        ...pickOf('side', [undefined, 'plus', 'minus'] as const),
        ...pickOf('noCaps', [undefined, true]),
        kind: next(2) ? 'error' : 'own',
        color: '#000000',
      });
      const errors = (one = own()): ChartErrors =>
        one.kind === 'own' ? { ...one, plus: next(2) ? cells() : [next(5)], minus: [1, 2] } : one;
      set({ errors: Array.from({ length: 1 + next(2) }, () => (next(3) ? [errors()] : null)) });
    },
    () => {
      const point = (at: number): ChartPoint => ({
        at,
        ...pickOf('label', [undefined, true, false, 'Own']),
        color: COLORS[next(4)],
      });
      set({
        points: Array.from({ length: 1 + next(2) }, () => (next(3) ? [point(next(2)), point(2)] : null)),
      });
    },
    () => {
      const place = LABEL_PLACES[next(LABEL_PLACES.length)];
      set({ dataLabels: true, labels: { ...chart?.labels, place } });
    },
    () => {
      const axis: ChartAxis = {
        ...pickOf('log', [undefined, 10, 2]),
        ...pickOf('minorLines', [undefined, true]),
        ...pickOf('unit', [undefined, 1000]),
      };
      set({ [(['xAxis', 'yAxis', 'y2Axis'] as const)[next(3)]]: axis });
    },
    () => set({ xAxis: { ...pickOf('lines', [undefined, true]), ...pickOf('dates', [undefined, true]) } }),
    () => set({ unlisted: next(2) ? [next(2)] : undefined }),
    () => set({ unpainted: next(2) ? [next(3)] : undefined }),
    () => set({ clear: ([undefined, 0, 40] as const)[next(3)] }),
    () => set({ legendAlways: next(2) ? true : undefined }),
    () => {
      const [axis, size] = next(2) ? (['row', 6] as const) : (['col', 3] as const);
      const line = next(size);
      const span = [{ from: line, to: line }];
      const isFree = !all.some((object) => object[axis] === line);
      if (next(3) === 0) showLines(state, tab, axis, span);
      else if (isFree) hideLines(state, tab, axis, span);
    },
    typed,
    () => state.insertRows(tab, next(4), 1),
    () => state.renameSheet(tab, doc.activeSheetId, `Name ${step}`),
    () => chart && setObjects(book, (list) => [...list, { ...list[at], id: `n${step}`, row: freeRow() }]),
    () => setObjects(book, (list) => list.filter((_, i) => i !== at)),
    () => state.undo(tab),
  ];
  changes[next(changes.length)]();
}

describe('changes of charts in any order saved into an .xlsx file', () => {
  it.each(Array.from({ length: 60 }, (_, i) => i))('shows the same again (%i)', async (seed) => {
    const next = numbers(seed);
    const book = await openDrawing(
      oneCell(chartFrame('Chart', 'rId2'), 5, 1, 300, 200),
      { 'xl/charts/chart1.xml': PARTS[seed % PARTS.length] },
      [['rId2', 'chart', '../charts/chart1.xml']],
    );
    // Cells that are never empty: opened again, a worksheet ends with the last one that has something in it.
    book.type({ D1: 'Third', D2: '5', D3: '6', D4: '7', D5: '8', A6: 'n5', D6: '9', A7: 'n6', D7: '1' });
    for (let save = 0; save < 3; save++) {
      for (let step = 1; step <= 5; step++) {
        change(book, next, save * 10 + step);
      }
      expect(await book.losses()).toEqual([]);
      await sameObjects(book, await book.save());
    }
  });
});
