// SPDX-License-Identifier: MIT
/** Scatter charts in an `.xlsx` file: points at places that go by numbers along both axes. */
import { describe, expect, it } from 'vitest';
import { exportWorkbook } from '../../../../../src/core/interchange/xlsx/export';
import { chartData } from '../../../../../src/core/workbook/chart/data';
import {
  type ChartSource,
  type ChartSpec,
  withSecondAxis,
  without,
} from '../../../../../src/core/workbook/sheet/charts';
import {
  axes,
  bars,
  bySecond,
  chartFrame,
  chartPart,
  drawingFile,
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
import { type OpenXlsx, partsOf } from '../../../../support/xlsx-edits';
import { importBothWays, opened } from '../../../../support/xlsx-files';

const CHART = 'xl/charts/chart1.xml';
const fileOf = (part: string): Parameters<typeof openDrawing> => [
  oneCell(chartFrame('Chart', 'rId2'), 5, 6, 300, 200),
  { [CHART]: part },
  [['rId2', 'chart', '../charts/chart1.xml']],
];
const openChart = (part: string): Promise<OpenXlsx> => openDrawing(...fileOf(part));
const chartOf = (book: OpenXlsx): ChartSpec => book.doc.sheets[0].objects[0].chart!;
const shown = (book: OpenXlsx): ReturnType<typeof chartData> => chartData(book.doc, chartOf(book));
const lossesOf = async (part: string): Promise<string[]> =>
  opened(await importBothWays(await drawingFile(...fileOf(part)))).losses;
/** The cells of the first worksheet from the row and column `top` and `left` on. */
const at = (top: number, left: number, bottom = top, right = left): ChartSource => ({
  sheetId: 's1',
  top,
  left,
  bottom,
  right,
});

/** Have the chart be `chart` and give the part back as it is saved. */
async function saved(book: OpenXlsx, chart: ChartSpec): Promise<string> {
  setObjects(book, ([own]) => [{ ...own, chart }]);
  expect(await book.losses()).toEqual([]);
  const file = await book.save();
  await sameObjects(book, file);
  return file.part(CHART);
}

const LEGEND = { after: '<c:legend/>' };
const part = (own = pointSeries(0), around = axes()): string =>
  chartPart(points(own) + pointAxes(around), LEGEND);
const DOT = '<c:marker><c:symbol val="circle"/></c:marker>';
const NO_LINE = '<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>';
const STRAIGHT = '<c:smooth val="0"/>';
/** The first series of points in the file with other places. */
const placed = (places: string, i = 0): string =>
  pointSeries(i, NO_LINE + DOT).replace(/<c:xVal>.*<\/c:xVal>/, places && `<c:xVal>${places}</c:xVal>`);
const texts = (list: readonly string[], kind = 'strLit'): string =>
  `<c:${kind}><c:ptCount val="${list.length}"/>${list.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:${kind}>`;
/** What is at the places of points and their values in `xml`: the cells of each series. */
const cellsIn = (xml: string): string[][] =>
  [...xml.matchAll(/<c:ser>.*?<\/c:ser>/g)].map(([own]) =>
    [...own.matchAll(/<c:(xVal|yVal|cat|val)>(?:.*?<c:f>(.*?)<\/c:f>)?/g)].map(([, name, cells]) =>
      `${name} ${cells ?? ''}`.trim(),
    ),
  );

describe('a scatter chart in an .xlsx file', () => {
  it('shows one range, whose first column says where the points are', async () => {
    const xml = part(pointSeries(0, NO_LINE + DOT, STRAIGHT));
    const book = await openChart(xml);
    expect(chartOf(book)).toMatchObject({ type: 'scatter', source: at(0, 1, 4, 2) });
    expect(chartOf(book)).not.toHaveProperty('lines');
    expect(shown(book)?.series).toEqual([{ name: 'Second', x: [10, 20, 30, 40], values: [45, 40, 35, 30] }]);
    expect(await lossesOf(xml)).toEqual([]);
  });

  it('shows cells of their own for the places of each series', async () => {
    const book = await openChart(part(pointSeries(0) + pointSeries(1)));
    expect(chartOf(book)).toMatchObject({
      type: 'scatter',
      series: [
        { name: at(0, 2), categories: at(1, 1, 4, 1), values: at(1, 2, 4, 2) },
        { name: at(0, 1), categories: at(1, 2, 4, 2), values: at(1, 1, 4, 1) },
      ],
    });
    expect(shown(book)?.series.map(({ x }) => x)).toEqual([
      [10, 20, 30, 40],
      [45, 40, 35, 30],
    ]);
  });

  it.each<[string, string, Array<number | null>]>([
    ['numbers in the chart', texts(['1.5', '-2', '7', '8'], 'numLit'), [1.5, -2, 7, 8]],
    ['text, by which they are counted', texts(['a', 'b', 'c', 'd']), [1, 2, 3, 4]],
    ['nothing, by which they are counted', '', [1, 2, 3, 4]],
  ])('has points at %s', async (_, places, x) => {
    const xml = part(placed(places));
    const book = await openChart(xml);
    expect(shown(book)?.series[0]).toMatchObject({ x, values: [45, 40, 35, 30] });
    expect(await lossesOf(xml)).toEqual([]);
    // They stay when the title changes, and when the chart is written anew.
    const out = await saved(book, { ...chartOf(book), title: 'T' });
    expect(out).toContain(placed(places));
    expect(await lossesOf(out)).toEqual([]);
  });

  it('has the lines and marks that its series say, whatever the style of the plot is', async () => {
    const line = `<c:spPr><a:ln w="28575">${RED}</a:ln></c:spPr>`;
    const all = [
      pointSeries(0, line + DOT, STRAIGHT),
      pointSeries(1, NO_LINE + DOT, STRAIGHT),
      pointSeries(2, `${line}<c:marker><c:symbol val="none"/></c:marker>`, '<c:smooth val="1"/>'),
    ];
    const lines = [
      { dash: 'solid', width: 2.25 },
      null,
      { dash: 'solid', width: 2.25, marker: 'none', smooth: true },
    ];
    for (const style of ['lineMarker', 'marker', 'smooth']) {
      const xml = part(all.join('')).replace('"lineMarker"', `"${style}"`);
      expect(chartOf(await openChart(xml)).lines).toEqual(lines);
    }
  });

  it('has limits, a step, lines and a direction for the lower axis too', async () => {
    const own = axes()
      .replace(
        '<c:scaling><c:orientation val="minMax"/></c:scaling>',
        '<c:scaling><c:orientation val="maxMin"/><c:max val="50"/><c:min val="-5"/></c:scaling>',
      )
      .replace('<c:crosses val="autoZero"/>', '$&<c:majorUnit val="11"/>');
    const book = await openChart(part(undefined, own));
    expect(chartOf(book)).toMatchObject({
      reverse: true,
      xAxis: { min: -5, max: 50, step: 11, noLines: true },
    });
  });

  it('has series by a second value axis', async () => {
    const xml = chartPart(
      points(pointSeries(0)) + bySecond(points(pointSeries(1))) + pointAxes(axes() + secondAxes()),
      LEGEND,
    );
    const book = await openChart(xml);
    expect(chartOf(book)).toMatchObject({ type: 'scatter', secondAxis: [1] });
    expect(await lossesOf(xml)).toEqual([]);
    // The app shows one lower axis.
    expect(await lossesOf(xml.replaceAll('<c:delete val="1"/>', '<c:delete val="0"/>'))).toEqual([
      'chartDetail: 1 at S!F7',
    ]);
  });

  it('has its trend lines and error bars, and leaves them as they are', async () => {
    const trend = '<c:trendline><c:trendlineType val="linear"/><c:dispRSqr val="0"/></c:trendline>';
    const errors = '<c:errBars><c:errBarType val="both"/><c:errValType val="stdErr"/></c:errBars>';
    for (const extra of [trend, errors]) {
      const xml = part(pointSeries(0, NO_LINE + DOT + extra, STRAIGHT));
      expect(await lossesOf(xml)).toEqual([]);
      const book = await openChart(xml);
      const { trends, errors: off } = chartOf(book);
      expect([trends?.[0]?.[0].kind, off?.[0]?.[0].kind]).toEqual(
        extra === trend ? ['linear', undefined] : [undefined, 'error'],
      );
      const out = await saved(book, { ...chartOf(book), lines: [{ dash: 'dot' }], colors: ['#123456'] });
      expect(out).toContain(extra);
    }
  });

  it('is not one with bars beside its points', async () => {
    const own = bars(series(0)) + points(pointSeries(1)) + axes();
    const { sheets } = (await openChart(chartPart(own, LEGEND))).doc;
    expect(sheets[0].objects[0]?.chart?.type).not.toBe('scatter');
  });
});

describe('a scatter chart saved into an .xlsx file', () => {
  const OWN = pointSeries(0, NO_LINE + DOT, STRAIGHT);

  it('changes only what is other about its lower axis', async () => {
    const xml = part(OWN);
    const book = await openChart(xml);
    const out = await saved(book, { ...chartOf(book), xAxis: { min: 5, max: 45, step: 10, noLines: true } });
    expect(out).toBe(
      xml.replace(
        /(<c:axId val="1"\/><c:scaling><c:orientation val="minMax"\/>)(.*?)(<c:crosses val="autoZero"\/>)/,
        '$1<c:max val="45"/><c:min val="5"/>$2$3<c:majorUnit val="10"/>',
      ),
    );
    const plain = without(chartOf(book), 'xAxis');
    expect(await saved(book, { ...plain, reverse: true })).toMatch(
      /<c:axId val="1"\/><c:scaling><c:orientation val="maxMin"\/><\/c:scaling>.*<c:majorGridlines>.*<c:axId val="2"\/>/,
    );
  });

  it('follows the cells that say where the points are', async () => {
    const book = await openChart(part(OWN));
    book.type({ B3: '25', B4: '' });
    const xml = (await book.save()).part(CHART);
    expect(xml).toMatch(/<c:xVal>.*<c:pt idx="0"><c:v>10<.*idx="1"><c:v>25<.*idx="3"><c:v>40<.*<\/c:xVal>/);
    expect(xml).not.toMatch(/<c:xVal>.*idx="2".*<\/c:xVal>/);
    expect(shown(book)?.series[0].x).toEqual([10, 25, null, 40]);
  });

  it('puts one series by a second value axis, and back', async () => {
    const book = await openChart(part(OWN + pointSeries(1, NO_LINE + DOT, STRAIGHT)));
    const chart = chartOf(book);
    const apart = await saved(book, { ...chart, ...withSecondAxis(chart, 2, 1, true) });
    expect(apart.match(/<c:scatterChart>/g)).toHaveLength(2);
    expect(apart.match(/<c:valAx>/g)).toHaveLength(4);
    expect(apart).toContain(OWN);
    const back = await saved(book, chart);
    expect(back.match(/<c:scatterChart>/g)).toHaveLength(1);
    expect(back.match(/<c:valAx>/g)).toHaveLength(2);
  });

  it('comes from a chart of another type, and goes back to it, with the cells and looks of its series', async () => {
    const TITLED = '<c:title><c:overlay val="0"/></c:title>';
    const xml = chartPart(bars(series(0, `<c:spPr>${RED}</c:spPr>`) + series(1)) + axes(), {
      before: TITLED,
      ...LEGEND,
    });
    const book = await openChart(xml);
    const chart = chartOf(book);
    const out = await saved(book, { ...chart, type: 'scatter' });
    expect(cellsIn(out)).toEqual([
      ["xVal 'S'!$A$2:$A$5", "yVal 'S'!$B$2:$B$5"],
      ["xVal 'S'!$A$2:$A$5", "yVal 'S'!$C$2:$C$5"],
    ]);
    expect(out).toContain('<c:scatterStyle val="lineMarker"/>');
    expect(out).toContain('FF0000');
    expect(out).not.toMatch(/<c:(cat|val|catAx|barChart)>/);
    expect(cellsIn(await saved(book, chart))[1]).toEqual(["cat 'S'!$A$2:$A$5", "val 'S'!$C$2:$C$5"]);
  });

  it('has other series when its range has numbers where the points were', async () => {
    const book = await openChart(part(OWN));
    const out = await saved(book, { ...chartOf(book), type: 'line' });
    expect(cellsIn(out)).toEqual([["val 'S'!$B$2:$B$5"], ["val 'S'!$C$2:$C$5"]]);
  });

  it('is written with the numbers, or the texts, that its places are', async () => {
    const book = await openChart(part(OWN));
    const own = (categories: ChartSource): NonNullable<ChartSpec['series']>[number] => ({
      name: at(0, 2),
      categories,
      values: at(1, 2, 4, 2),
    });
    const xml = await saved(book, {
      type: 'scatter',
      series: [own(at(1, 1, 4, 1)), own(at(1, 0, 4, 0)), own(at(1, 2, 4, 2))],
      shownOnly: true,
    });
    const places = [...xml.matchAll(/<c:xVal><c:(num|str)Ref>.*?<\/c:xVal>/g)].map(([own]) =>
      [...own.matchAll(/<c:v>(.*?)<\/c:v>/g)].map(([, v]) => v),
    );
    expect(places).toEqual([
      ['10', '20', '30', '40'],
      ['n1', 'n2', 'n3', 'n4'],
      ['45', '40', '35', '30'],
    ]);
  });

  it('has the same points in a file written anew, without cells too', async () => {
    const book = await openChart(part(OWN + pointSeries(1, NO_LINE + DOT)));
    const chart = chartOf(book);
    const data = chartData(book.doc, chart)!;
    const rest = without(chart, 'series');
    const specs: ChartSpec[] = [
      { ...chart, xAxis: { min: 5, format: null }, reverse: true },
      withSecondAxis({ ...rest, data }, 2, 0, true),
    ];
    for (const spec of specs) {
      setObjects(book, ([own]) => [{ ...own, chart: spec }]);
      const out = await exportWorkbook(book.doc, {
        font: 'Arial',
        values: false,
        look: () => ({ wrap: false, gridlines: true, font: null }),
      } as unknown as Parameters<typeof exportWorkbook>[1]);
      const again = opened(await importBothWays(out!.bytes));
      expect(again.losses).toEqual([]);
      const [{ chart: read }] = again.doc.sheets[0].objects;
      expect(chartData(again.doc, read!)).toEqual(chartData(book.doc, spec));
      expect(read!.type).toBe(spec.type);
      expect(partsOf(out!.bytes)[CHART]).not.toContain('NaN');
    }
  });
});
