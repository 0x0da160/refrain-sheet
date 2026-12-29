// SPDX-License-Identifier: MIT
/** The types of charts of an `.xlsx` file, how their series and axes are arranged, and changes to these. */
import { describe, expect, it } from 'vitest';
import type { ChartSpec } from '../../../../../src/core/workbook/sheet/charts';
import {
  axes,
  bars,
  chartFrame,
  chartPart,
  drawingFile,
  oneCell,
  openDrawing,
  RED,
  sameObjects,
  series,
  setObjects,
} from '../../../../support/xlsx-drawings';
import type { OpenXlsx } from '../../../../support/xlsx-edits';
import { importBothWays, opened } from '../../../../support/xlsx-files';

const CHART = 'xl/charts/chart1.xml';
const BOTH = series(0) + series(1);

const fileOf = (part: string): Parameters<typeof openDrawing> => [
  oneCell(chartFrame('Chart', 'rId2'), 5, 1, 300, 200),
  { [CHART]: part },
  [['rId2', 'chart', '../charts/chart1.xml']],
];
const openChart = (part: string): Promise<OpenXlsx> => openDrawing(...fileOf(part));
/** What the import says it left out of a chart. */
const lossesOf = async (part: string): Promise<string[]> =>
  opened(await importBothWays(await drawingFile(...fileOf(part)))).losses;

const chartOf = (book: OpenXlsx): ChartSpec => book.doc.sheets[0].objects[0].chart!;

/** Change the chart, whose keys set to undefined go, and give the part back as it is saved. */
async function saved(book: OpenXlsx, change: Partial<ChartSpec>): Promise<string> {
  setObjects(book, ([own]) => {
    const now = Object.entries({ ...own.chart!, ...change }).filter(([, value]) => value !== undefined);
    return [{ ...own, chart: Object.fromEntries(now) as unknown as ChartSpec }];
  });
  expect(await book.losses()).toEqual([]);
  const file = await book.save();
  await sameObjects(book, file);
  return file.part(CHART);
}

/** A plot of another kind than bars, with the grouping `grouping`. */
const plot = (name: string, grouping: string, own = BOTH): string =>
  `<c:${name}><c:grouping val="${grouping}"/><c:varyColors val="0"/>${own}<c:axId val="1"/><c:axId val="2"/></c:${name}>`;
const lying = (own: string): string => own.replace('barDir val="col"', 'barDir val="bar"');
const grouped = (own: string, grouping: string): string => own.replace('"clustered"', `"${grouping}"`);
/** The axes with the categories running backwards. */
const backwards = (own: string): string => own.replace('"minMax"', '"maxMin"');
/** The axes at the sides where those of bars that lie are. */
const turned = (own: string): string =>
  own.replace('axPos val="b"', 'axPos val=""').replace('"l"', '"b"').replace('axPos val=""', 'axPos val="l"');

/** The distance of bars that a file says nothing of, next to each other and in stacks. */
const BARS = { bars: { gap: 150 } } as const;
const APART = { bars: { gap: 150, overlap: 0 } } as const;
/** What a line is that its file says nothing of. */
const CURVED = { smooth: true } as const;
/** Where the values of categories that run backwards are: at the first category, which is at the far end. */
const FAR = { yAxis: { opposite: true } } as const;

describe('the types of charts read from an .xlsx file', () => {
  it.each<[string, string, Partial<ChartSpec>]>([
    [
      'bars that lie, from the bottom up',
      lying(bars()) + axes(),
      { type: 'horizontalBar', reverse: true, ...BARS },
    ],
    [
      'bars that lie, from the top',
      lying(bars()) + backwards(axes()),
      { type: 'horizontalBar', ...BARS, ...FAR },
    ],
    ['bars from right to left', bars() + backwards(axes()), { type: 'bar', reverse: true, ...BARS, ...FAR }],
    ['stacked bars', grouped(bars(), 'stacked') + axes(), { type: 'bar', stacked: 'sum', ...APART }],
    [
      'shares',
      lying(grouped(bars(), 'percentStacked')) + backwards(axes()),
      { type: 'horizontalBar', stacked: 'percent', ...APART, ...FAR },
    ],
    ['areas', plot('areaChart', 'standard') + axes(), { type: 'area', clear: 0 }],
    [
      'stacked areas',
      plot('areaChart', 'percentStacked') + axes(),
      { type: 'area', stacked: 'percent', clear: 0 },
    ],
    [
      'stacked lines',
      plot('lineChart', 'stacked') + axes(),
      {
        type: 'line',
        stacked: 'sum',
        blanks: 'zero',
        lines: [
          { marker: 'diamond', ...CURVED },
          { marker: 'square', ...CURVED },
        ],
      },
    ],
    [
      'rings',
      `<c:doughnutChart>${BOTH}<c:holeSize val="50"/></c:doughnutChart>`,
      { type: 'doughnut', slices: { hole: 50 } },
    ],
    ['bodies', bars().replaceAll('barChart', 'bar3DChart') + axes(), { type: 'bar', depth: true, ...BARS }],
  ])('has %s, and nothing is left out', async (_, own, spec) => {
    const part = chartPart(own, { after: '<c:legend/>' });
    const chart = chartOf(await openChart(part));
    const source = { sheetId: expect.any(String), top: 0, left: 0, bottom: 4, right: 2 };
    expect(chart).toEqual({
      ...spec,
      source,
      shownOnly: true,
      colors: expect.any(Array),
      card: { line: 'none', text: 10 },
    });
    expect(await lossesOf(part)).toEqual([]);
  });

  it('has the legend at each side', async () => {
    const at = async (place: string) =>
      chartOf(
        await openChart(
          chartPart(undefined, { after: `<c:legend><c:legendPos val="${place}"/></c:legend>` }),
        ),
      ).legend;
    expect(await Promise.all(['r', 'tr', 'l', 't', 'b'].map(at))).toEqual([
      undefined,
      undefined,
      'left',
      'top',
      'bottom',
    ]);
  });

  it('says that lines with depth, or a chart of two types, look different', async () => {
    const two = `<c:pieChart>${series(0)}</c:pieChart>` + plot('lineChart', 'standard', series(1));
    for (const own of [plot('line3DChart', 'standard'), two]) {
      expect(await lossesOf(chartPart(own + axes()))).toEqual(['chartDetail: 1 at S!F2']);
    }
  });
});

describe('how a chart is arranged, saved into an .xlsx file', () => {
  const TREND = '<c:trendline><c:trendlineType val="linear"/></c:trendline>';
  const title = (rot = ''): string =>
    `<c:title><c:tx><c:rich><a:bodyPr${rot} anchor="ctr"/><a:p><a:r><a:t>Sales</a:t></a:r></a:p></c:rich></c:tx></c:title>`;

  it('lays bars down in their own plot, and turns their axes with them', async () => {
    const own = bars(series(0, `<c:spPr>${RED}</c:spPr>${TREND}`) + series(1));
    const before = own + axes(title(), title(' rot="-5400000" vert="horz"'));
    const book = await openChart(chartPart(before));
    /** The axes at the sides of bars that lie, with the values crossing the categories at `end`. */
    const crossing = (own: string, end: string): string =>
      turned(own).replace('<c:crossAx val="1"/>', `<c:crossAx val="1"/><c:crosses val="${end}"/>`);
    const plain = axes(title(), title());
    expect(await saved(book, { type: 'horizontalBar' })).toBe(
      chartPart(lying(own) + crossing(backwards(plain), 'max')),
    );
    // From the bottom up the axes run as they did.
    const upwards = chartPart(lying(own) + crossing(plain, 'autoZero'));
    expect(await saved(book, { reverse: true })).toBe(upwards);
    const again = await openChart(upwards);
    expect(await saved(again, { type: 'bar', reverse: undefined })).toBe(
      chartPart(own + turned(crossing(plain, 'autoZero'))),
    );
  });

  it('runs the categories backwards, with the values at the side they were', async () => {
    const book = await openChart(chartPart(bars() + axes()));
    const xml = await saved(book, { reverse: true });
    expect(xml).toContain('<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="maxMin"/></c:scaling>');
    expect(xml).toContain('<c:crossAx val="1"/><c:crosses val="max"/></c:valAx>');
    const again = await openChart(xml);
    expect(await saved(again, { reverse: undefined })).toContain('<c:crosses val="autoZero"/></c:valAx>');
  });

  it('stacks bars on each other, and shows them as shares', async () => {
    const book = await openChart(chartPart(bars() + axes()));
    const stacked = await saved(book, { stacked: 'sum' });
    const gap = '<c:gapWidth val="150"/>';
    const own = grouped(bars(), 'stacked').replace(gap, `${gap}<c:overlap val="100"/>`);
    expect(stacked).toBe(chartPart(own + axes()));
    const shares = await saved(book, { stacked: 'percent' });
    expect(shares).toContain('<c:grouping val="percentStacked"/>');
    expect(shares).toMatch(/<c:valAx>.*<c:numFmt formatCode="0%" sourceLinked="0"\/>.*<\/c:valAx>/);
    const again = await openChart(shares);
    expect(await saved(again, { stacked: undefined })).toBe(chartPart(bars() + axes()));
  });

  it('stacks lines and areas, and only the first plot of a chart with two', async () => {
    const lines = plot('lineChart', 'standard');
    expect(await saved(await openChart(chartPart(lines + axes())), { stacked: 'sum' })).toBe(
      chartPart(plot('lineChart', 'stacked') + axes()),
    );
    const two = grouped(bars(series(0)), 'stacked') + plot('lineChart', 'standard', series(1)) + axes();
    expect(await saved(await openChart(chartPart(two)), { stacked: undefined })).toBe(
      chartPart(bars(series(0)) + plot('lineChart', 'standard', series(1)) + axes()),
    );
  });

  it('gives bars next to lines a plot of their own when they lie down', async () => {
    const two = bars(series(0)) + plot('lineChart', 'standard', series(1)) + axes();
    const xml = await saved(await openChart(chartPart(two)), { type: 'horizontalBar' });
    expect(xml).not.toContain('lineChart');
    expect(xml.match(/<c:ser>/g)).toHaveLength(2);
    expect(xml).toContain('<c:barDir val="bar"/>');
  });

  it('moves the legend to the left and to the top', async () => {
    const legend = (place: string): string => `<c:legend><c:legendPos val="${place}"/></c:legend>`;
    const book = await openChart(chartPart(undefined, { after: legend('r') }));
    expect(await saved(book, { legend: 'left' })).toBe(chartPart(undefined, { after: legend('l') }));
    expect(await saved(book, { legend: 'top' })).toBe(chartPart(undefined, { after: legend('t') }));
  });

  it('colors the slices of every ring', async () => {
    const book = await openChart(chartPart(`<c:doughnutChart>${BOTH}</c:doughnutChart>`));
    const xml = await saved(book, { colors: ['#112233'] });
    expect(xml.match(/<c:dPt><c:idx val="0"\/>.*?112233.*?<\/c:dPt>/g)).toHaveLength(2);
  });
});

describe('a chart that becomes one of each type', () => {
  it.each<Partial<ChartSpec>>([
    { type: 'horizontalBar', stacked: 'sum', reverse: true },
    { type: 'horizontalBar', stacked: 'percent' },
    { type: 'area' },
    { type: 'area', stacked: 'sum', reverse: true, xTitle: 'X' },
    { type: 'line', stacked: 'percent', legend: 'top' },
    { type: 'doughnut', dataLabels: true, legend: 'left' },
    { type: 'bar', stacked: 'percent', yTitle: 'Y' },
  ])('comes back the same (%o)', async (spec) => {
    await saved(await openChart(chartPart(`<c:pieChart>${BOTH}</c:pieChart>`)), spec);
  });
});
