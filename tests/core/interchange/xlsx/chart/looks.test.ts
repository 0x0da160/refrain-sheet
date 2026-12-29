// SPDX-License-Identifier: MIT
/**
 * What a chart of an `.xlsx` file draws beside the values of its series, and
 * how it looks: read as the app has it, and changed in the file only where
 * the user changed it.
 */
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
  pointAxes,
  points,
  pointSeries,
  RED,
  sameObjects,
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
const chartOf = ({ doc }: OpenXlsx): ChartSpec => doc.sheets[0].objects[0].chart!;
const read = async (part: string): Promise<ChartSpec> => chartOf(await openChart(part));
const lossesOf = async (part: string): Promise<string[]> =>
  opened(await importBothWays(await drawingFile(...fileOf(part)))).losses;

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

const look = (paint: string): string => `<c:spPr>${paint}</c:spPr>`;
const line = (color: string, more = ''): string =>
  look(`<a:ln w="19050"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>${more}</a:ln>`);
const lines = (own: string, after = ''): string =>
  `<c:lineChart><c:grouping val="standard"/>${own}${after}<c:axId val="1"/><c:axId val="2"/></c:lineChart>`;
const cellsOf = (area: string) => {
  const [, col, from, to] = /^([A-Z])(\d+):[A-Z](\d+)$/.exec(area)!;
  const column = col.charCodeAt(0) - 65;
  return {
    sheetId: expect.any(String) as unknown as string,
    ...{ top: Number(from) - 1, bottom: Number(to) - 1, left: column, right: column },
  };
};

describe('trend lines and errors of an .xlsx file', () => {
  const TREND =
    `<c:trendline><c:name>Way up</c:name>${line('00FF00', '<a:prstDash val="sysDash"/>')}` +
    '<c:trendlineType val="poly"/><c:order val="3"/><c:forward val="1.5"/><c:backward val="0.5"/>' +
    '<c:intercept val="2"/><c:dispRSqr val="1"/><c:dispEq val="0"/><c:trendlineLbl><c:layout/></c:trendlineLbl></c:trendline>';
  const FIXED =
    `<c:errBars><c:errBarType val="plus"/><c:errValType val="fixedVal"/><c:noEndCap val="1"/><c:val val="4"/>` +
    `${line('0000FF')}</c:errBars>`;
  const OWN =
    '<c:errBars><c:errDir val="x"/><c:errBarType val="both"/><c:errValType val="cust"/><c:noEndCap val="0"/>' +
    '<c:plus><c:numRef><c:f>S!$C$2:$C$5</c:f></c:numRef></c:plus>' +
    '<c:minus><c:numLit><c:ptCount val="1"/><c:pt idx="0"><c:v>3</c:v></c:pt></c:numLit></c:minus></c:errBars>';
  const PART = chartPart(bars(series(0, TREND + FIXED) + series(1)) + axes());

  it('are read with their kinds, reach and looks', async () => {
    const chart = await read(PART);
    expect(chart.trends).toEqual([
      [
        {
          ...{ kind: 'polynomial', order: 3, forward: 1.5, backward: 0.5, start: 2 },
          ...{ name: 'Way up', fit: true, color: '#00ff00', dash: 'dash', width: 1.5 },
        },
      ],
    ]);
    expect(chart.errors).toEqual([
      [{ kind: 'fixed', amount: 4, side: 'plus', noCaps: true, color: '#0000ff' }],
    ]);
    expect(await lossesOf(PART)).toEqual([]);
  });

  it('take how far a value may be off from cells, along either axis', async () => {
    const chart = await read(chartPart(points(pointSeries(0, OWN)) + pointAxes()));
    expect(chart.errors).toEqual([
      [{ along: 'x', kind: 'own', plus: cellsOf('C2:C5'), minus: [3], color: '#000000' }],
    ]);
  });

  it.each([
    ['linear', '<c:trendlineType val="linear"/>', { kind: 'linear' }],
    ['exponential', '<c:trendlineType val="exp"/>', { kind: 'exponential' }],
    ['logarithmic', '<c:trendlineType val="log"/>', { kind: 'logarithmic' }],
    ['of a power', '<c:trendlineType val="power"/>', { kind: 'power' }],
    ['an average', '<c:trendlineType val="movingAvg"/><c:period val="3"/>', { kind: 'average', period: 3 }],
  ])('can be %s', async (_, own, trend) => {
    const quiet = '<c:dispRSqr val="0"/><c:dispEq val="0"/>';
    const chart = await read(
      chartPart(bars(series(0, `<c:trendline>${own}${quiet}</c:trendline>`)) + axes()),
    );
    expect(chart.trends).toEqual([[{ ...trend, color: '#000000', width: 0.75 }]]);
  });

  it('come to a chart that had none, and go, with the rest of the part as it was', async () => {
    const plain = chartPart(bars() + axes());
    const book = await openChart(plain);
    const xml = await saved(book, {
      trends: [null, [{ kind: 'linear', dash: 'dot', equation: true }]],
      errors: [[{ kind: 'deviation', amount: 2, noCaps: true }]],
    });
    expect(xml.replace(/<c:trendline>.*<\/c:trendline>|<c:errBars>.*<\/c:errBars>/g, '')).toBe(plain);
    expect(xml).toContain('<c:trendlineType val="linear"/><c:dispRSqr val="0"/><c:dispEq val="1"/>');
    expect(xml).toContain('<c:errValType val="stdDev"/><c:noEndCap val="1"/><c:val val="2"/>');
    expect(await saved(book, { trends: undefined, errors: undefined })).toBe(plain);
  });

  it('stay as they are when something else is changed', async () => {
    const book = await openChart(PART);
    const xml = await saved(book, { colors: ['#123456', '#654321'] });
    expect(xml).toContain(TREND);
    expect(xml).toContain(FIXED);
  });
});

describe('what is between the lines of an .xlsx file', () => {
  const LINKS =
    `<c:dropLines/><c:hiLowLines>${line('FF0000')}</c:hiLowLines><c:upDownBars><c:gapWidth val="80"/>` +
    `<c:upBars>${look(RED)}</c:upBars><c:downBars/></c:upDownBars>`;
  const PART = chartPart(lines(series(0) + series(1), LINKS) + axes());

  it('is read, and stays as it looks when another part of it goes', async () => {
    const book = await openChart(PART);
    expect(chartOf(book).links).toEqual({ highLow: true, upDown: true, drop: true, up: '#ff0000' });
    const xml = await saved(book, { links: { highLow: true, upDown: true, up: '#ff0000' } });
    expect(xml).toBe(PART.replace('<c:dropLines/>', ''));
  });

  it('comes to lines that had nothing', async () => {
    const xml = await saved(await openChart(chartPart(lines(series(0) + series(1)) + axes())), {
      links: { upDown: true, down: '#112233' },
    });
    expect(xml).toMatch(/<c:upDownBars>.*<c:downBars>.*112233.*<\/c:downBars><\/c:upDownBars>/);
  });
});

describe('the axes of a chart in an .xlsx file', () => {
  const scaled = (own: string, scaling: string): string =>
    own.replace(/(<c:valAx><c:axId val="2"\/><c:scaling>)/, `$1${scaling}`);

  it('count by powers, in units, and with finer lines', async () => {
    const own = scaled(axes(), '<c:logBase val="10"/>')
      .replace('<c:majorGridlines/>', '<c:majorGridlines/><c:minorGridlines/>')
      .replace(
        '<c:crossAx val="1"/>',
        '<c:crossAx val="1"/><c:dispUnits><c:builtInUnit val="thousands"/><c:dispUnitsLbl/></c:dispUnits>',
      );
    const part = chartPart(bars() + own);
    const book = await openChart(part);
    expect(chartOf(book).yAxis).toEqual({ log: 10, unit: 1000, minorLines: true });
    expect(await lossesOf(part)).toEqual([]);
    expect(await saved(book, { yAxis: undefined })).toBe(
      chartPart(bars() + axes().replace('sourceLinked="1"/><c:crossAx val="1"/>', '$&')),
    );
  });

  it('have days at their places in time', async () => {
    const dates = axes().replace(/(<\/?c:)catAx>/g, '$1dateAx>');
    const part = chartPart(bars() + dates);
    const book = await openChart(part);
    expect(chartOf(book).xAxis).toMatchObject({ dates: true });
    expect(await saved(book, { xAxis: undefined })).toContain('<c:catAx>');
    const again = await openChart(chartPart(bars() + axes()));
    expect(await saved(again, { xAxis: { dates: true } })).toContain('<c:dateAx>');
  });

  it('have lines between the categories', async () => {
    const book = await openChart(chartPart(bars() + axes()));
    const xml = await saved(book, { xAxis: { lines: true } });
    expect(xml).toMatch(/<c:catAx>.*<c:majorGridlines\/?>.*<\/c:catAx>/);
    expect(await saved(book, { xAxis: undefined })).toBe(chartPart(bars() + axes()));
  });
});

describe('single values of a chart in an .xlsx file', () => {
  const POINT = `<c:dPt><c:idx val="1"/><c:invertIfNegative val="0"/><c:bubble3D val="0"/>${look(RED)}</c:dPt>`;
  const label = (at: number, own: string): string => `<c:dLbl><c:idx val="${at}"/>${own}</c:dLbl>`;
  const LABELS =
    `<c:dLbls>${label(0, '<c:delete val="1"/>')}` +
    `${label(2, '<c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>Peak</a:t></a:r></a:p></c:rich></c:tx><c:showVal val="1"/>')}` +
    '<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/>' +
    '<c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>';
  const PART = chartPart(bars(series(0, POINT + LABELS)) + axes());

  it('have colors and labels of their own', async () => {
    const chart = await read(PART);
    expect(chart.points).toEqual([
      [
        { at: 0, label: false },
        { at: 1, color: '#ff0000' },
        { at: 2, label: 'Peak' },
      ],
    ]);
    expect(await lossesOf(PART)).toEqual([]);
  });

  it('get others, each in its own place in the file', async () => {
    const book = await openChart(PART);
    const xml = await saved(book, {
      points: [
        [
          { at: 1, color: '#00ff00' },
          { at: 2, label: 'Peak' },
          { at: 3, color: '#0000ff', label: 'Last' },
        ],
      ],
    });
    expect(xml).toContain(POINT.replace('FF0000', '00FF00'));
    expect(xml).not.toContain('<c:delete val="1"/><c:showLegendKey');
    expect(xml.match(/<c:dLbl>.*?<\/c:dLbl>/g)!.map((own) => /<a:t>(.*?)<\/a:t>/.exec(own)?.[1])).toEqual([
      'Peak',
      'Last',
    ]);
  });
});

describe('the looks of a chart in an .xlsx file', () => {
  it('are a card, inks and sizes of texts', async () => {
    const text = (size: number, ink = ''): string =>
      `<c:txPr><a:bodyPr/><a:p><a:pPr><a:defRPr sz="${size}">${ink}</a:defRPr></a:pPr></a:p></c:txPr>`;
    const part = chartPart(bars() + axes() + look(RED))
      .replace('<c:spPr><a:ln><a:noFill/></a:ln></c:spPr></c:chartSpace>', '')
      .concat(
        `${look('<a:noFill/><a:ln><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill></a:ln>')}` +
          `${text(1200, '<a:solidFill><a:srgbClr val="0000FF"/></a:solidFill>')}</c:chartSpace>`,
      );
    const book = await openChart(part);
    expect(chartOf(book).card).toEqual({
      ...{ fill: 'none', line: '#00ff00', plot: '#ff0000', ink: '#0000ff', text: 12 },
    });
    const xml = await saved(book, { card: { fill: '#ffeedd', line: '#00ff00', plot: '#ff0000', text: 16 } });
    expect(xml).toContain('<a:solidFill><a:srgbClr val="FFEEDD"/></a:solidFill><a:ln><a:solidFill>');
    expect(xml).toContain('sz="1600"');
  });

  it('have a font, unless it is the one of the theme', async () => {
    const text = (fonts: string): string =>
      `<c:txPr><a:bodyPr/><a:p><a:pPr><a:defRPr sz="900">${fonts}</a:defRPr></a:pPr></a:p></c:txPr></c:chartSpace>`;
    const part = (fonts: string): string =>
      chartPart(bars() + axes()).replace('</c:chartSpace>', text(fonts));
    expect(
      chartOf(await openChart(part('<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/>'))).card,
    ).toEqual({
      line: 'none',
    });
    const book = await openChart(part('<a:latin typeface="Meiryo UI"/><a:ea typeface="Meiryo UI"/>'));
    expect(chartOf(book).card).toEqual({ line: 'none', font: 'Meiryo UI' });
    const xml = await saved(book, { card: { line: 'none', font: 'Yu Gothic' } });
    expect(xml).toContain('<a:latin typeface="Yu Gothic"/><a:ea typeface="Yu Gothic"/>');
    expect(xml).not.toContain('Meiryo');
    expect(await saved(book, { card: { line: 'none' } })).not.toContain('Yu Gothic');
  });

  it('size a title by itself, which without a size is larger than the other texts', async () => {
    const title = (look = ''): string =>
      `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r>${look}<a:t>Sales</a:t></a:r></a:p></c:rich></c:tx></c:title>`;
    const of = async (look: string): Promise<number | undefined> =>
      (await read(chartPart(bars() + axes(), { before: title(look) }))).card?.heading;
    expect(await of('')).toBe(18);
    expect(await of('<a:rPr sz="2200"/>')).toBe(22);
    // The usual size is not said.
    expect(await of('<a:rPr sz="1400"/>')).toBeUndefined();
    const book = await openChart(chartPart(bars() + axes(), { before: title() }));
    const xml = await saved(book, { card: { line: 'none', text: 10, heading: 24 } });
    expect(xml).toContain('<a:rPr sz="2400"/><a:t>Sales</a:t>');
  });

  it('are the widths of bars, and slices that are turned and moved out', async () => {
    const wide = bars().replace('<c:gapWidth val="150"/>', '<c:gapWidth val="30"/><c:overlap val="-20"/>');
    const book = await openChart(chartPart(wide + axes()));
    expect(chartOf(book).bars).toEqual({ gap: 30, overlap: -20 });
    expect(await saved(book, { bars: { gap: 60, overlap: -20 } })).toBe(
      chartPart(wide.replace('"30"', '"60"') + axes()),
    );

    const apart = '<c:dPt><c:idx val="2"/><c:bubble3D val="0"/><c:explosion val="15"/></c:dPt>';
    const pie = `<c:pieChart><c:varyColors val="1"/>${series(0, apart)}<c:firstSliceAng val="90"/></c:pieChart>`;
    const slices = await openChart(chartPart(pie));
    expect(chartOf(slices).slices).toEqual({ start: 90, apart: [0, 0, 15] });
    const moved = await saved(slices, { slices: { start: 45, apart: [10] } });
    expect(moved).toContain('<c:firstSliceAng val="45"/>');
    expect(moved.match(/<c:explosion val="\d+"\/>/g)).toEqual(['<c:explosion val="10"/>']);
  });

  it('keep the place of what is not filled', async () => {
    const steps = bars(series(0, look('<a:noFill/>')) + series(1)).replace('"clustered"', '"stacked"');
    const book = await openChart(chartPart(steps + axes()));
    expect(chartOf(book).unpainted).toEqual([0]);
    const xml = await saved(book, { unpainted: [1], colors: ['#112233', '#445566'] });
    expect(xml).toContain('<a:solidFill><a:srgbClr val="112233"/></a:solidFill>');
    expect(xml.match(/<c:ser>.*?<\/c:ser>/g)![1]).toContain(
      '<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>',
    );
  });
});

describe('the newer types of charts of an .xlsx file', () => {
  const RADAR = `<c:radarChart><c:radarStyle val="filled"/>${series(0)}<c:axId val="1"/><c:axId val="2"/></c:radarChart>`;
  const BUBBLES =
    `<c:bubbleChart>${pointSeries(0, '', '<c:bubbleSize><c:numRef><c:f>S!$C$2:$C$5</c:f></c:numRef></c:bubbleSize>')}` +
    '<c:bubbleScale val="50"/><c:sizeRepresents val="w"/><c:axId val="1"/><c:axId val="2"/></c:bubbleChart>';

  it('are radar charts, filled or not', async () => {
    const book = await openChart(chartPart(RADAR + axes()));
    expect(chartOf(book)).toMatchObject({ type: 'radar', filled: true });
    expect(await saved(book, { filled: undefined })).toMatch(/<c:radarStyle val="(marker|standard)"\/>/);
  });

  it('are bubbles, with sizes of their own', async () => {
    const book = await openChart(chartPart(BUBBLES + pointAxes()));
    const chart = chartOf(book);
    expect(chart).toMatchObject({ type: 'bubble', bubbles: { scale: 50, byWidth: true } });
    expect(await saved(book, { bubbles: { scale: 80 } })).toContain('<c:bubbleScale val="80"/>');
  });

  it.each<Partial<ChartSpec>>([
    { type: 'radar', filled: true },
    { type: 'bubble', bubbles: { scale: 120 } },
    { type: 'bar', depth: true, bars: { gap: 80 } },
    { type: 'pie', depth: true, slices: { start: 30, apart: [0, 12] } },
  ])('come out of bars, and back the same (%o)', async (spec) => {
    await saved(await openChart(chartPart(bars() + axes())), spec);
  });
});
