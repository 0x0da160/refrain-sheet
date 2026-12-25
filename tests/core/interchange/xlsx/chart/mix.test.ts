// SPDX-License-Identifier: MIT
/** Charts of an `.xlsx` file with series of several types, two value axes, or cells in several places. */
import { describe, expect, it } from 'vitest';
import { chartData } from '../../../../../src/core/workbook/chart/data';
import {
  type ChartSpec,
  type MixedType,
  withSecondAxis,
  withSeriesType,
  without,
} from '../../../../../src/core/workbook/sheet/charts';
import { exportWorkbook } from '../../../../../src/core/interchange/xlsx/export';
import {
  axes,
  bars,
  bySecond,
  chartFrame,
  chartPart,
  drawingFile,
  oneCell,
  openDrawing,
  RED,
  sameObjects,
  secondAxes,
  series,
  setObjects,
} from '../../../../support/xlsx-drawings';
import type { OpenXlsx } from '../../../../support/xlsx-edits';
import { importBothWays, opened } from '../../../../support/xlsx-files';

const CHART = 'xl/charts/chart1.xml';
const fileOf = (part: string): Parameters<typeof openDrawing> => [
  oneCell(chartFrame('Chart', 'rId2'), 5, 1, 300, 200),
  { [CHART]: part },
  [['rId2', 'chart', '../charts/chart1.xml']],
];
const openChart = (part: string): Promise<OpenXlsx> => openDrawing(...fileOf(part));
const lossesOf = async (part: string): Promise<string[]> =>
  opened(await importBothWays(await drawingFile(...fileOf(part)))).losses;
const chartOf = (book: OpenXlsx): ChartSpec => book.doc.sheets[0].objects[0].chart!;

/** Have the chart be `chart` and give the part back as it is saved. */
async function saved(book: OpenXlsx, chart: ChartSpec): Promise<string> {
  setObjects(book, ([own]) => [{ ...own, chart }]);
  expect(await book.losses()).toEqual([]);
  const file = await book.save();
  await sameObjects(book, file);
  return file.part(CHART);
}

const plot = (name: string, own: string, grouping = 'standard'): string =>
  `<c:${name}><c:grouping val="${grouping}"/>${own}<c:axId val="1"/><c:axId val="2"/></c:${name}>`;
const title = (text: string): string =>
  `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>${text}</a:t></a:r></a:p></c:rich></c:tx></c:title>`;
const LEGEND = { after: '<c:legend/>' };
/** Bars, and a line by the second axis. */
const TWO = chartPart(
  bars(series(0)) +
    bySecond(plot('lineChart', series(1))) +
    axes('', title('Sales')) +
    secondAxes(title('Rate')),
  LEGEND,
);
const SOURCE = { sheetId: expect.any(String), top: 0, left: 0, bottom: 4, right: 2 };
const plotsIn = (xml: string): string[] => [...xml.matchAll(/<c:(\w+Chart)>/g)].map(([, name]) => name);
const count = (xml: string, part: string): number => xml.split(part).length - 1;

describe('series of several types in one chart of an .xlsx file', () => {
  it('have their types and axes, and nothing is left out', async () => {
    expect(await lossesOf(TWO)).toEqual([]);
    expect(chartOf(await openChart(TWO))).toEqual({
      type: 'bar',
      source: SOURCE,
      seriesTypes: [null, 'line'],
      secondAxis: [1],
      yTitle: 'Sales',
      y2Title: 'Rate',
      colors: expect.any(Array),
      // What a file means that does not say.
      lines: [null, { marker: 'square', smooth: true }],
      bars: { gap: 150 },
      blanks: 'zero',
      card: { line: 'none', text: 10 },
      shownOnly: true,
    });
  });

  it('are in the order the file numbers them in, whichever plot comes first', async () => {
    const part = chartPart(plot('areaChart', series(1)) + bars(series(0)) + axes(), LEGEND);
    const book = await openChart(part);
    expect(chartOf(book)).toMatchObject({ type: 'area', source: SOURCE, seriesTypes: ['bar'] });
    expect(chartData(book.doc, chartOf(book))!.series.map(({ name }) => name)).toEqual(['First', 'Second']);
  });

  it('have the type of the chart when they are in stacks', async () => {
    const stack = plot('lineChart', series(0)) + bars(series(1)).replace('"clustered"', '"stacked"') + axes();
    expect(chartOf(await openChart(chartPart(stack)))).toMatchObject({
      type: 'bar',
      stacked: 'sum',
      seriesTypes: ['line'],
    });
  });

  it.each([
    [
      'two stacks of different types',
      bars(series(0)).replace('"clustered"', '"stacked"') + plot('lineChart', series(1), 'stacked'),
    ],
    ['bars that lie and lines', bars(series(0)).replace('"col"', '"bar"') + plot('lineChart', series(1))],
    ['a plot it does not have', bars(series(0)) + plot('radarChart', series(1))],
  ])('says that %s look different', async (_, plots) => {
    expect(await lossesOf(chartPart(plots + axes()))).toEqual(['chartDetail: 1 at S!F2']);
  });
});

describe('the type and the axis of a series, saved into an .xlsx file', () => {
  const TREND = '<c:trendline><c:trendlineType val="linear"/></c:trendline>';
  const look = `<c:spPr>${RED}</c:spPr>`;
  const both = (own = ''): string => bars(series(0) + series(1, look + own));

  it('gives it a plot of its own by the axes that are there', async () => {
    const book = await openChart(chartPart(both(TREND) + axes(title('Months')), LEGEND));
    const xml = await saved(book, withSeriesType(chartOf(book), 2, 1, 'line'));
    expect(plotsIn(xml)).toEqual(['barChart', 'lineChart']);
    // The bars, the axes and the trend are the file's own.
    expect(xml).toContain(bars(series(0)));
    expect(xml).toContain(axes(title('Months')));
    expect(xml).toMatch(
      /<c:lineChart>.*<c:idx val="1"\/><c:order val="1"\/>.*<c:trendline>.*<\/c:lineChart>/,
    );
    expect(xml.match(/<c:lineChart>.*<\/c:lineChart>/)![0]).toContain('FF0000');
  });

  it('puts it back, and nothing of the other plot stays', async () => {
    const book = await openChart(TWO);
    const alone = withSecondAxis(withSeriesType(chartOf(book), 2, 1, 'bar'), 2, 1, false);
    const xml = await saved(book, alone);
    expect(plotsIn(xml)).toEqual(['barChart']);
    expect(count(xml, '<c:valAx>')).toBe(1);
    expect(count(xml, '<c:catAx>')).toBe(1);
    expect(xml).toContain(axes('', title('Sales')));
  });

  it('adds a second axis, with ids that no other one has, and its title', async () => {
    const book = await openChart(
      chartPart(
        both().replace('axId val="1"', 'axId val="333333333"') +
          axes().replaceAll('val="1"/>', 'val="333333333"/>'),
        LEGEND,
      ),
    );
    const now = { ...withSecondAxis(chartOf(book), 2, 1, true), y2Title: 'Rate' };
    const xml = await saved(book, now);
    // The bars by the other axis keep the looks they had.
    expect(plotsIn(xml)).toEqual(['barChart', 'barChart']);
    expect(count(xml, '<c:gapWidth val="150"/>')).toBe(2);
    expect(xml).toContain(series(1, look));
    const ids = [...xml.matchAll(/Ax><c:axId val="(\d+)"/g)].map(([, id]) => id);
    expect(ids).toEqual(['333333333', '2', '333333334', '444444444']);
    expect(xml).toContain('<a:t>Rate</a:t>');
    expect(xml).toMatch(/<c:axId val="333333334"\/><c:axId val="444444444"\/><\/c:barChart>/);
  });

  it('changes which of two series is by the first axis', async () => {
    const book = await openChart(TWO);
    const xml = await saved(book, { ...chartOf(book), secondAxis: [0] });
    expect(plotsIn(xml)).toEqual(['lineChart', 'barChart']);
    expect(xml).toMatch(/<c:axId val="1"\/><c:axId val="2"\/><\/c:lineChart>/);
    expect(xml).toMatch(/<c:axId val="3"\/><c:axId val="4"\/><\/c:barChart>/);
    expect(xml).toContain(axes('', title('Sales')) + secondAxes(title('Rate')));
  });

  it('takes the depth away from a chart whose series become of two types', async () => {
    const depth = '<c:view3D><c:rotX val="15"/></c:view3D><c:floor/>';
    const book = await openChart(
      chartPart(bars().replaceAll('barChart', 'bar3DChart') + axes(), { before: depth, ...LEGEND }),
    );
    const xml = await saved(book, withSeriesType(chartOf(book), 2, 1, 'line'));
    expect(plotsIn(xml)).toEqual(['barChart', 'lineChart']);
    expect(xml).not.toMatch(/view3D|floor/);
  });

  it('stops at the edges only where there are areas and no bars', async () => {
    const between = (xml: string): string[] =>
      [...xml.matchAll(/<c:crossBetween val="(\w+)"/g)].map(([, own]) => own);
    const book = await openChart(chartPart(both() + axes(), LEGEND));
    const change = (type: MixedType, i: number): Promise<string> =>
      saved(book, withSeriesType(chartOf(book), 2, i, type));
    expect(between(await change('area', 0))).toEqual([]);
    expect(between(await change('line', 1))).toEqual(['midCat']);
    expect(between(await change('bar', 1))).toEqual(['between']);
  });
});

describe('series of an .xlsx file that are in several places', () => {
  /** A series with the values of the last two rows only, so that no block has it. */
  const short = (i: number): string =>
    series(i)
      .replace(/\$2:/g, '$4:')
      .replace(/<c:(str|num)Cache>.*?<\/c:\1Cache>/g, '');
  const cells = (top: number, bottom: number, col: number) => ({
    ...SOURCE,
    top,
    bottom,
    left: col,
    right: col,
  });
  const APART = chartPart(bars(series(0) + short(1)) + axes(), LEGEND);

  it('follow their own cells, and nothing is left out', async () => {
    expect(await lossesOf(APART)).toEqual([]);
    const book = await openChart(APART);
    const chart = chartOf(book);
    expect(chart.series).toEqual([
      { name: cells(0, 0, 1), categories: cells(1, 4, 0), values: cells(1, 4, 1) },
      { name: cells(0, 0, 2), categories: cells(3, 4, 0), values: cells(3, 4, 2) },
    ]);
    expect(chart).not.toHaveProperty('source');
    expect(chart).not.toHaveProperty('data');
    book.type({ C5: '7' });
    expect(chartData(book.doc, chart)!.series[1].values).toEqual([35, 7, null, null]);
  });

  it('go with their cells into the file', async () => {
    const book = await openChart(APART);
    book.state.insertRows(book.tab, 2, 1);
    const file = await book.save();
    await sameObjects(book, file);
    const xml = file.part(CHART);
    expect(xml).toContain('$B$2:$B$6</c:f>');
    expect(xml).toContain('$C$5:$C$6</c:f>');
  });

  it('come to show other cells one by one', async () => {
    const book = await openChart(APART);
    const [first, second] = chartOf(book).series!;
    const values = { ...(second.values as object), top: 2 } as typeof second.values;
    const xml = await saved(book, { ...chartOf(book), series: [first, { ...second, values }] });
    expect(xml).toContain(series(0).replace(/<c:ser>/, ''));
    expect(xml).toContain('$C$3:$C$5</c:f>');
  });

  it('are read in one range again when that has them all', async () => {
    const book = await openChart(APART);
    expect(chartOf(book)).not.toHaveProperty('source');
    const source = { sheetId: book.doc.activeSheetId, top: 0, left: 0, bottom: 4, right: 2 };
    const xml = await saved(book, { ...without(chartOf(book), 'series'), source });
    const again = chartOf(await openChart(xml));
    expect(again).toHaveProperty('source', SOURCE);
    expect(again).not.toHaveProperty('series');
  });

  it('have the values of the file where the app cannot follow the cells, and it says so', async () => {
    // Two ranges for the values of one series.
    const halves = series(1)
      .replace('S!$C$2:$C$5', '(S!$C$2,S!$C$5)')
      .replace(/ptCount val="4"/g, 'ptCount val="2"');
    const part = chartPart(bars(short(0) + halves) + axes(), LEGEND);
    expect(await lossesOf(part)).toEqual(['chartDetail: 1 at S!F2']);
    const book = await openChart(part);
    expect(chartOf(book).series![1].values).toEqual([45, 40]);
    // They stay as they are in the file while the rest changes.
    expect(await saved(book, { ...chartOf(book), title: 'New' })).toContain(halves);
  });

  it('show the innermost names of categories in groups, which stay in the file', async () => {
    const names = '<c:cat><c:multiLvlStrRef><c:f>S!$A$2:$B$5</c:f></c:multiLvlStrRef></c:cat>';
    const grouped = series(1).replace(/<c:cat>.*<\/c:cat>/, names);
    const part = chartPart(bars(grouped) + axes(), LEGEND);
    expect(await lossesOf(part)).toEqual(['chartDetail: 1 at S!F2']);
    const book = await openChart(part);
    expect(chartData(book.doc, chartOf(book))!.categories).toEqual(['10', '20', '30', '40']);
    expect(await saved(book, { ...chartOf(book), title: 'New' })).toContain(names);
  });

  it('are written into a new file, each with its cells', async () => {
    const book = await openChart(APART);
    const chart: ChartSpec = {
      ...chartOf(book),
      series: [...chartOf(book).series!, { name: 'Own', values: [1, null, 3] }],
      seriesTypes: [null, 'area', 'line'],
      secondAxis: [2],
      y2Title: 'Rate',
    };
    setObjects(book, ([own]) => [{ ...own, chart }]);
    const look = { font: 'Arial', values: false, look: () => ({ wrap: false, gridlines: true, font: null }) };
    const file = await exportWorkbook(book.doc, look as unknown as Parameters<typeof exportWorkbook>[1]);
    const back = opened(await importBothWays(file!.bytes));
    expect(back.losses).toEqual([]);
    const now = back.doc.sheets[0].objects[0].chart!;
    expect(now).toMatchObject({
      type: 'area',
      seriesTypes: ['bar', null, 'line'],
      secondAxis: [2],
      y2Title: 'Rate',
    });
    expect(chartData(back.doc, now)).toEqual(chartData(book.doc, chart));
  });
});
