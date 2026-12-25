// SPDX-License-Identifier: MIT
/** How the axes of a chart in an `.xlsx` file run and are written, and what the labels at its values say. */
import { describe, expect, it } from 'vitest';
import type { NumberFormat } from '../../../../../src/core/workbook/cell/style';
import { chartData } from '../../../../../src/core/workbook/chart/data';
import { type ChartSpec, without } from '../../../../../src/core/workbook/sheet/charts';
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
  sameObjects,
  secondAxes,
  series,
  setObjects,
} from '../../../../support/xlsx-drawings';
import { type OpenXlsx, partsOf } from '../../../../support/xlsx-edits';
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

const LEGEND = { after: '<c:legend/>' };
const YEN: NumberFormat = { kind: 'currency', decimals: 0, thousands: true, currencySymbol: '¥' };
const SCALING = '<c:scaling><c:orientation val="minMax"/></c:scaling>';
const LINKED = '<c:numFmt formatCode="General" sourceLinked="1"/>';
const [NAMES, VALUES] = axes().split(/(?=<c:valAx>)/);
/** The limits of an axis, as the format orders them. */
const scaling = (max: number, min: number, first = ''): string =>
  `<c:scaling>${first}<c:orientation val="minMax"/><c:max val="${max}"/><c:min val="${min}"/></c:scaling>`;
const own = (code: string): string => `<c:numFmt formatCode="${code}" sourceLinked="0"/>`;
const labels = (flags: string, before = ''): string =>
  `<c:dLbls>${before}${['LegendKey', 'Val', 'CatName', 'SerName', 'Percent', 'BubbleSize']
    .map((name) => `<c:show${name} val="${flags.includes(name) ? 1 : 0}"/>`)
    .join('')}</c:dLbls>`;

const LIMITS = VALUES.replace(SCALING, scaling(40, -5))
  .replace(LINKED, own('0.0%'))
  .replace('</c:valAx>', '<c:majorUnit val="7.5"/></c:valAx>');
const HIDDEN = VALUES.replace('<c:delete val="0"/>', '<c:delete val="1"/>').replace(
  '<c:majorGridlines/>',
  '',
);

describe('the axes of a chart in an .xlsx file', () => {
  it('have their limits, step and number format, and nothing is left out', async () => {
    const part = chartPart(bars() + NAMES + LIMITS, LEGEND);
    expect(await lossesOf(part)).toEqual([]);
    expect(chartOf(await openChart(part))).toMatchObject({
      yAxis: { min: -5, max: 40, step: 7.5, format: { kind: 'percent', decimals: 1 } },
    });
  });

  it('are hidden, and without lines', async () => {
    const part = chartPart(bars() + NAMES + HIDDEN, LEGEND);
    expect(await lossesOf(part)).toEqual([]);
    expect(chartOf(await openChart(part)).yAxis).toEqual({ hidden: true, noLines: true });
    const none = NAMES.replace(LINKED, `${LINKED}<c:tickLblPos val="none"/>`);
    expect(chartOf(await openChart(chartPart(bars() + none + VALUES, LEGEND))).xAxis).toEqual({
      hidden: true,
    });
  });

  it('say nothing of an axis that goes by its values', async () => {
    const chart = chartOf(await openChart(chartPart(undefined, LEGEND)));
    for (const key of ['xAxis', 'yAxis', 'y2Axis', 'labels', 'dataLabels']) {
      expect(chart).not.toHaveProperty(key);
    }
  });

  it('leave out limits that cannot be', async () => {
    const part = chartPart(bars() + NAMES + VALUES.replace(SCALING, scaling(5, 5)), LEGEND);
    expect(chartOf(await openChart(part))).not.toHaveProperty('yAxis');
  });

  it('say that values from high to low look different', async () => {
    const axis = VALUES.replace('val="minMax"', 'val="maxMin"');
    expect(await lossesOf(chartPart(bars() + NAMES + axis, LEGEND))).toEqual(['chartDetail: 1 at S!F2']);
  });

  it.each([
    ['a logarithmic scale', VALUES.replace(SCALING, scaling(100, 1, '<c:logBase val="10"/>')), { log: 10 }],
    [
      'numbers in thousands',
      VALUES.replace('</c:valAx>', '<c:dispUnits><c:builtInUnit val="thousands"/></c:dispUnits></c:valAx>'),
      { unit: 1000 },
    ],
    [
      'numbers in units of their own',
      VALUES.replace('</c:valAx>', '<c:dispUnits><c:custUnit val="12"/></c:dispUnits></c:valAx>'),
      { unit: 12 },
    ],
    [
      'lines between the others',
      VALUES.replace('<c:majorGridlines/>', '<c:majorGridlines/><c:minorGridlines/>'),
      { minorLines: true },
    ],
  ])('have %s', async (_, axis, own) => {
    const part = chartPart(bars() + NAMES + axis, LEGEND);
    expect(await lossesOf(part)).toEqual([]);
    expect(chartOf(await openChart(part)).yAxis).toMatchObject(own);
  });
});

describe('the axes of a chart, saved into an .xlsx file', () => {
  it('get limits and a format, and the rest of the axis stays', async () => {
    const lines = '<c:majorGridlines><c:spPr><a:ln w="3175"/></c:spPr></c:majorGridlines>';
    const axis = VALUES.replace('<c:majorGridlines/>', lines);
    const book = await openChart(chartPart(bars() + NAMES + axis, LEGEND));
    const yAxis = { min: 0, max: 60, step: 15, format: YEN };
    const xml = await saved(book, { ...chartOf(book), yAxis });
    expect(xml).toContain(scaling(60, 0));
    expect(xml).toMatch(/<c:numFmt formatCode="[^"]*¥[^"]*" sourceLinked="0"\/>/);
    expect(xml).toMatch(/<c:majorUnit val="15"\/><\/c:valAx>/);
    expect(xml).toContain(lines);
    expect(xml).toContain(NAMES);
    expect(xml).toContain(bars());
  });

  it('lose them again, and are as they were', async () => {
    const book = await openChart(chartPart(bars() + NAMES + LIMITS, LEGEND));
    const xml = await saved(book, without(chartOf(book), 'yAxis'));
    expect(xml).toContain(NAMES);
    expect(xml).not.toMatch(/c:min |c:max |majorUnit/);
    expect(xml).toMatch(/<c:valAx>.*sourceLinked="1".*<\/c:valAx>/);
  });

  it('are hidden and shown, with their lines', async () => {
    const book = await openChart(chartPart(bars() + NAMES + HIDDEN, LEGEND));
    const xml = await saved(book, { ...without(chartOf(book), 'yAxis'), xAxis: { hidden: true } });
    expect(xml).toMatch(/<c:catAx>.*<c:delete val="1"\/>.*<\/c:catAx>/);
    expect(xml).toMatch(/<c:valAx>.*<c:delete val="0"\/>.*<c:majorGridlines.*<\/c:valAx>/);
  });

  it('change one at a time when there are two', async () => {
    const line = `<c:lineChart><c:grouping val="standard"/>${series(1)}<c:axId val="1"/><c:axId val="2"/></c:lineChart>`;
    const book = await openChart(chartPart(bars(series(0)) + bySecond(line) + axes() + secondAxes(), LEGEND));
    const xml = await saved(book, { ...chartOf(book), y2Axis: { max: 50 } });
    expect(xml).toContain(axes());
    expect(xml).toMatch(/<c:axId val="4"\/><c:scaling>.*?<c:max val="50"\/>/);
  });
});

describe('the labels of a chart in an .xlsx file', () => {
  const withLabels = (a: string, b = ''): string =>
    chartPart(bars(series(0, a) + series(1, b)) + axes(), LEGEND);

  it('are at some of the series, and say several parts', async () => {
    const part = withLabels(labels('ValCatName', own('#,##0.0')));
    expect(await lossesOf(part)).toEqual([]);
    expect(chartOf(await openChart(part))).toMatchObject({
      dataLabels: true,
      labels: { series: [0], parts: ['category', 'value'], format: { kind: 'number', decimals: 1 } },
    });
  });

  it('are those of the plot where a series has none of its own', async () => {
    const part = chartPart(bars().replace('<c:gapWidth', `${labels('Val')}<c:gapWidth`) + axes(), LEGEND);
    const chart = chartOf(await openChart(part));
    expect(chart).toMatchObject({ dataLabels: true });
    expect(chart).not.toHaveProperty('labels');
  });

  it('that differ from series to series look different, which it says', async () => {
    expect(await lossesOf(withLabels(labels('Val'), labels('SerName')))).toEqual(['chartDetail: 1 at S!F2']);
  });

  it('can be left out at one value, or have a text of their own', async () => {
    const gone = '<c:dLbl><c:idx val="1"/><c:delete val="1"/></c:dLbl>';
    const text =
      '<c:dLbl><c:idx val="2"/><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>Peak</a:t></a:r></a:p></c:rich></c:tx><c:showVal val="1"/></c:dLbl>';
    const part = withLabels(labels('Val', gone + text));
    expect(await lossesOf(part)).toEqual([]);
    const { points } = chartOf(await openChart(part));
    expect(points).toEqual([
      [
        { at: 1, label: false },
        { at: 2, label: 'Peak' },
      ],
    ]);
  });

  it('change in the file, and those of the other series stay away', async () => {
    const book = await openChart(withLabels(labels('Val', own('0.00'))));
    const { labels: was } = chartOf(book);
    const xml = await saved(book, {
      ...chartOf(book),
      labels: { ...was, parts: ['series', 'value'], format: YEN },
    });
    const [first, second] = xml.match(/<c:ser>.*?<\/c:ser>/g)!;
    expect(first).toMatch(/formatCode="[^"]*¥/);
    expect(first).toContain('<c:showSerName val="1"/>');
    expect(first).toContain('<c:showVal val="1"/>');
    expect(second).not.toMatch(/show\w+ val="1"/);
    const none = await saved(book, without(chartOf(book), 'dataLabels', 'labels'));
    expect(none).not.toMatch(/showVal val="1"/);
  });
});

describe('the axes, labels and formats of a chart', () => {
  /** The chart of `book`, now `chart`, in a new file: its part, and what the app reads from it. */
  async function exported(book: OpenXlsx, chart: ChartSpec) {
    setObjects(book, ([own]) => [{ ...own, chart }]);
    const look = { font: 'Arial', values: false, look: () => ({ wrap: false, gridlines: true, font: null }) };
    const file = await exportWorkbook(book.doc, look as unknown as Parameters<typeof exportWorkbook>[1]);
    const back = opened(await importBothWays(file!.bytes));
    expect(back.losses).toEqual([]);
    return { xml: partsOf(file!.bytes)[CHART], doc: back.doc, now: back.doc.sheets[0].objects[0].chart! };
  }

  it('are written into a new file and read from it', async () => {
    const book = await openChart(chartPart(undefined, LEGEND));
    [1, 2, 3, 4].forEach((row) => book.doc.sheets[0].setStyle(row, 1, { numberFormat: YEN }));
    const { doc, now } = await exported(book, {
      ...chartOf(book),
      dataLabels: true,
      labels: { series: [1], parts: ['series', 'value'], format: null },
      xAxis: { hidden: true },
      yAxis: { min: 5, max: 50, step: 9, format: YEN, noLines: true },
    });
    expect(now).toMatchObject({
      labels: { series: [1], parts: ['series', 'value'], format: null },
      xAxis: { hidden: true },
      yAxis: { min: 5, max: 50, step: 9, noLines: true, format: { kind: 'currency' } },
    });
    expect(chartData(doc, now)!.series[0].format).toMatchObject({ kind: 'currency' });
  });

  it('have dates as numbers with their format, by which an app names the categories', async () => {
    const DAY: NumberFormat = {
      ...{ kind: 'number', decimals: 0, thousands: false },
      dateFormat: 'yyyy-mm-dd',
    };
    const book = await openChart(chartPart(undefined, LEGEND));
    [46023, 46054, 46082, 46113].forEach((day, i) => {
      book.doc.sheets[0].setCell(1 + i, 0, String(day));
      book.doc.sheets[0].setStyle(1 + i, 0, { numberFormat: DAY });
    });
    const chart = chartOf(book);
    const { xml, doc, now } = await exported(book, chart);
    expect(xml).toMatch(
      /<c:cat><c:numRef><c:f>[^<]*<\/c:f><c:numCache><c:formatCode>yyyy-mm-dd<\/c:formatCode><c:ptCount val="4"\/><c:pt idx="0"><c:v>46023</,
    );
    expect(xml).toMatch(/<c:catAx>.*<c:numFmt formatCode="yyyy-mm-dd" sourceLinked="1"\/>.*<\/c:catAx>/);
    expect(now).not.toHaveProperty('xAxis');
    expect(chartData(doc, now)!.categories).toEqual(['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01']);
    // Written plainly, or in a format of their own.
    const plain = await exported(book, { ...chart, xAxis: { format: null } });
    expect(plain.now.xAxis).toEqual({ format: null });
    expect(chartData(plain.doc, plain.now)!.categories[0]).toBe('46023');
    const month = await exported(book, { ...chart, xAxis: { format: { ...DAY, dateFormat: 'yyyy/mm' } } });
    expect(chartData(month.doc, month.now)!.categories[0]).toBe('2026/01');
  });
});
