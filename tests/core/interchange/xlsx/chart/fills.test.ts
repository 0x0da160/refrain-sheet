// SPDX-License-Identifier: MIT
/**
 * What a chart of an `.xlsx` file has in place of one color, the table of its
 * values, labels that differ from series to series, and axes at the other
 * side or with the highest value first.
 */
import { describe, expect, it } from 'vitest';
import type { ChartSpec } from '../../../../../src/core/workbook/sheet/charts';
import {
  axes,
  bars,
  chartFrame,
  chartPart,
  drawingFile,
  looksOf,
  oneCell,
  openDrawing,
  RED,
  sameObjects,
  series,
  setObjects,
} from '../../../../support/xlsx-drawings';
import type { OpenXlsx } from '../../../../support/xlsx-edits';
import { importBothWays, opened, writtenAnew } from '../../../../support/xlsx-files';

const CHART = 'xl/charts/chart1.xml';
const fileOf = (part: string): Parameters<typeof openDrawing> => [
  oneCell(chartFrame('Chart', 'rId2'), 5, 1, 300, 200),
  { [CHART]: part },
  [['rId2', 'chart', '../charts/chart1.xml']],
];
const openChart = (part: string): Promise<OpenXlsx> => openDrawing(...fileOf(part));
const chartOf = ({ doc }: OpenXlsx): ChartSpec => doc.sheets[0].objects[0].chart!;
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
const color = (hex: string): string => `<a:srgbClr val="${hex}"/>`;
const pattern = (name: string, front: string, back: string): string =>
  `<a:pattFill prst="${name}"><a:fgClr>${color(front)}</a:fgClr><a:bgClr>${color(back)}</a:bgClr></a:pattFill>`;
const DOWN =
  `<a:gradFill><a:gsLst><a:gs pos="0">${color('FF0000')}</a:gs><a:gs pos="100000">${color('0000FF')}</a:gs>` +
  '</a:gsLst><a:lin ang="5400000" scaled="0"/></a:gradFill>';
const FADE = {
  angle: 90,
  stops: [
    { at: 0, color: '#ff0000' },
    { at: 1, color: '#0000ff' },
  ],
};
/** The cells of the first series with their names. */
const ONE = { sheetId: 's1', top: 0, left: 0, bottom: 4, right: 1 };
const STRIPES = { pattern: 'wdUpDiag', back: '#ffffff' } as const;
const seriesIn = (part: string): string[] => part.match(/<c:ser>.*?<\/c:ser>/g)!;

describe('the fills of a chart in an .xlsx file', () => {
  const PART = chartPart(
    bars(series(0, look(pattern('wdUpDiag', '2E75B6', 'FFFFFF'))) + series(1, look(DOWN))) + axes(),
  );

  it('are patterns and colors that go over into each other, beside the one color a series has', async () => {
    const chart = chartOf(await openChart(PART));
    expect(chart.fills).toEqual([STRIPES, FADE]);
    expect(chart.colors).toEqual(['#2e75b6', '#ff0000']);
    expect(await lossesOf(PART)).toEqual([]);
  });

  it('are those of the card, the part behind the marks, and values of their own', async () => {
    const point = `<c:dPt><c:idx val="2"/>${look(pattern('pct50', 'C55A11', 'FFFF00'))}</c:dPt>`;
    const part = chartPart(bars(series(0, look(RED) + point)) + axes() + look(DOWN)).replace(
      '<c:spPr><a:ln><a:noFill/></a:ln></c:spPr></c:chartSpace>',
      `${look(pattern('dotGrid', '00FF00', 'FFFFFF'))}</c:chartSpace>`,
    );
    const chart = chartOf(await openChart(part));
    expect(chart).toMatchObject({ plotFill: FADE, cardFill: { pattern: 'dotGrid', back: '#ffffff' } });
    expect(chart.points).toEqual([
      [{ at: 2, color: '#c55a11', fill: { pattern: 'pct50', back: '#ffff00' } }],
    ]);
    expect(chart).not.toHaveProperty('fills');
    expect(await lossesOf(part)).toEqual([]);
  });

  it('are those of the slices of a pie', async () => {
    const slice = (i: number, fill: string): string => `<c:dPt><c:idx val="${i}"/>${look(fill)}</c:dPt>`;
    const own = series(0, slice(0, RED) + slice(2, pattern('wave', '7030A0', 'FFFFFF')));
    const part = chartPart(`<c:pieChart><c:varyColors val="1"/>${own}</c:pieChart>`);
    const book = await openChart(part);
    expect(chartOf(book).fills).toEqual([null, null, { pattern: 'wave', back: '#ffffff' }]);
    expect(await lossesOf(part)).toEqual([]);
    const xml = await saved(book, { fills: [STRIPES] });
    expect(xml).toContain(pattern('wdUpDiag', 'FF0000', 'FFFFFF'));
    expect(xml).not.toContain('prst="wave"');
  });

  it('come to a file that had one color, and go', async () => {
    const book = await openChart(chartPart(bars() + axes()));
    const xml = await saved(book, {
      ...{ colors: ['#112233', '#445566'], fills: [null, { pattern: 'dkHorz', back: '#ffffff' }] },
      ...{ plotFill: FADE, cardFill: STRIPES, card: { fill: '#abcdef', line: 'none', plot: '#ff0000' } },
      points: [[{ at: 1, color: '#010203', fill: STRIPES }]],
    });
    const [first, second] = seriesIn(xml);
    expect(first).toContain(pattern('wdUpDiag', '010203', 'FFFFFF'));
    expect(second).toContain(pattern('dkHorz', '445566', 'FFFFFF'));
    expect(xml.slice(xml.indexOf('</c:plotArea>'))).toContain(pattern('wdUpDiag', 'ABCDEF', 'FFFFFF'));
    expect(xml).toContain('<a:lin ang="5400000"');
    const plain = await saved(book, {
      ...{ fills: undefined, plotFill: undefined, cardFill: undefined, points: undefined },
    });
    expect(plain).not.toMatch(/pattFill|gradFill/);
  });

  it('stay as the file has them when something else is changed', async () => {
    const book = await openChart(PART);
    const [, second] = seriesIn(PART);
    const xml = await saved(book, { colors: ['#00ff00', '#ff0000'] });
    expect(seriesIn(xml)[0]).toContain(pattern('wdUpDiag', '00FF00', 'FFFFFF'));
    expect(seriesIn(xml)[1]).toBe(second);
  });

  it('are not a picture, which the file is said to have', async () => {
    const part = chartPart(bars(series(0, look('<a:blipFill><a:blip/></a:blipFill>'))) + axes());
    expect(await lossesOf(part)).toEqual(['chartDetail: 1 at S!F2']);
  });
});

describe('the table of the values in an .xlsx file', () => {
  const flag = (name: string, on: boolean): string => `<c:${name} val="${on ? 1 : 0}"/>`;
  const table = (rows: boolean, columns: boolean, outline: boolean, keys: boolean): string =>
    `<c:dTable>${flag('showHorzBorder', rows)}${flag('showVertBorder', columns)}` +
    `${flag('showOutline', outline)}${flag('showKeys', keys)}</c:dTable>`;

  it('is read with its lines and keys, changed, and taken out', async () => {
    const part = chartPart(bars() + axes() + table(true, false, true, true));
    const book = await openChart(part);
    expect(chartOf(book).table).toEqual({ rows: true, outline: true, keys: true });
    expect(await lossesOf(part)).toEqual([]);
    expect(await saved(book, { table: { columns: true } })).toBe(
      chartPart(bars() + axes() + table(false, true, false, false)),
    );
    expect(await saved(book, { table: undefined })).toBe(chartPart(bars() + axes()));
  });

  it('comes behind the axes of a chart that had none', async () => {
    const plain = chartPart(bars() + axes());
    const xml = await saved(await openChart(plain), { table: { rows: true, keys: true } });
    expect(xml.indexOf('<c:dTable>')).toBeGreaterThan(xml.indexOf('</c:valAx>'));
    expect(xml.replace(/<c:dTable>.*<\/c:dTable>/, '')).toBe(plain);
  });

  it('is not there for a chart around a middle, which cannot have one', async () => {
    const pie = `<c:pieChart><c:varyColors val="1"/>${series(0)}</c:pieChart>`;
    const xml = await saved(await openChart(chartPart(pie)), { table: { rows: true } });
    expect(xml).not.toContain('dTable');
  });
});

describe('labels that differ from series to series in an .xlsx file', () => {
  const flags = (on: string): string =>
    ['LegendKey', 'Val', 'CatName', 'SerName', 'Percent', 'BubbleSize']
      .map((name) => `<c:show${name} val="${on.includes(name) ? 1 : 0}"/>`)
      .join('');
  const labels = (on: string, place: string): string =>
    `<c:dLbls><c:dLblPos val="${place}"/>${flags(on)}</c:dLbls>`;
  const PART = chartPart(
    bars(series(0, labels('Val', 'outEnd')) + series(1, labels('SerName', 'ctr'))) + axes(),
  );

  it('are read as what the later ones have of their own', async () => {
    const chart = chartOf(await openChart(PART));
    expect(chart.labels).toMatchObject({ own: [null, { parts: ['series'], place: 'center' }] });
    expect(await lossesOf(PART)).toEqual([]);
  });

  it('change in one series only', async () => {
    const book = await openChart(PART);
    const { labels: was } = chartOf(book);
    const xml = await saved(book, {
      labels: { ...was, own: [null, { parts: ['category', 'value'], place: 'insideEnd' }] },
    });
    expect(seriesIn(xml)[0]).toBe(seriesIn(PART)[0]);
    expect(seriesIn(xml)[1]).toContain(labels('Val CatName', 'inEnd'));
  });

  it('come to a chart whose labels all said the same', async () => {
    const same = series(0, labels('Val', 'outEnd')) + series(1, labels('Val', 'outEnd'));
    const book = await openChart(chartPart(bars(same) + axes()));
    const { labels: was } = chartOf(book);
    expect(was?.own).toBeUndefined();
    const xml = await saved(book, { labels: { ...was, own: [null, { parts: ['series'] }] } });
    expect(seriesIn(xml)[0]).toContain(labels('Val', 'outEnd'));
    expect(seriesIn(xml)[1]).toContain('<c:showSerName val="1"/>');
    expect(seriesIn(xml)[1]).toContain('<c:showVal val="0"/>');
  });
});

describe('axes at the other side, or with the highest value first, in an .xlsx file', () => {
  const [NAMES, VALUES] = axes().split(/(?=<c:valAx>)/);
  const down = (axis: string): string => axis.replace('"minMax"', '"maxMin"');
  const crossing = (axis: string, at: string): string =>
    axis.replace(/(<c:crossAx val="\d"\/>)(<c:crosses val="autoZero"\/>)?/, `$1<c:crosses val="${at}"/>`);
  const placed = (axis: string, at: string): string =>
    axis.replace('<c:crossAx', `<c:tickLblPos val="${at}"/><c:crossAx`);

  it.each<[string, string, string, Partial<ChartSpec>]>([
    [
      'values from the top down, with the names on top',
      NAMES,
      down(VALUES),
      {
        ...{ yAxis: { reverse: true }, xAxis: { opposite: true } },
      },
    ],
    [
      'values from the top down, with the names below',
      crossing(NAMES, 'max'),
      down(VALUES),
      {
        yAxis: { reverse: true },
      },
    ],
    ['names on top', placed(NAMES, 'high'), VALUES, { xAxis: { opposite: true } }],
    ['values at the right', NAMES, crossing(VALUES, 'max'), { yAxis: { opposite: true } }],
    [
      'values at the right by their place alone',
      NAMES,
      placed(VALUES, 'high'),
      { yAxis: { opposite: true } },
    ],
    [
      'names from right to left, with the values at the left',
      down(NAMES),
      crossing(VALUES, 'max'),
      {
        reverse: true,
      },
    ],
  ])('have %s', async (_, names, values, own) => {
    const part = chartPart(bars() + names + values);
    const { xAxis, yAxis, reverse } = chartOf(await openChart(part));
    const known = Object.entries({ xAxis, yAxis, reverse }).filter(([, value]) => value !== undefined);
    expect(Object.fromEntries(known)).toEqual(own);
  });

  it('move in the file, whichever way the other axis runs', async () => {
    const book = await openChart(chartPart(bars() + axes()));
    const right = await saved(book, { yAxis: { opposite: true } });
    expect(right).toBe(chartPart(bars() + NAMES + crossing(VALUES, 'max')));
    // The values stay at the right when the names run from there.
    const turned = await saved(book, { reverse: true });
    expect(turned).toBe(chartPart(bars() + down(NAMES) + crossing(VALUES, 'autoZero')));
    expect(await saved(book, { yAxis: undefined, reverse: undefined })).toBe(
      chartPart(bars() + NAMES + crossing(VALUES, 'autoZero')),
    );
  });

  it('have the highest value first in the file, with the names still below', async () => {
    const book = await openChart(chartPart(bars() + axes()));
    const xml = await saved(book, { yAxis: { reverse: true } });
    expect(xml).toContain('<c:orientation val="maxMin"/>');
    expect(xml).toMatch(/<c:catAx>.*<c:tickLblPos val="high"\/>.*<\/c:catAx>/);
  });
});

describe('the looks of a chart in a new .xlsx file', () => {
  it.each<Partial<ChartSpec>>([
    { colors: ['#112233', '#ff0000'], fills: [STRIPES, FADE] },
    { plotFill: FADE, cardFill: STRIPES, card: { fill: '#abcdef', plot: '#ff0000' } },
    { points: [[{ at: 1, color: '#010203', fill: STRIPES }]] },
    { type: 'pie', source: ONE, colors: ['#112233', '#445566'], fills: [null, STRIPES] },
    { table: { rows: true, columns: true, outline: true, keys: true } },
    { type: 'horizontalBar', table: { rows: true } },
    { dataLabels: true, labels: { parts: ['value'], own: [null, { parts: ['series'], place: 'center' }] } },
    { xAxis: { opposite: true } },
    { yAxis: { opposite: true } },
    { yAxis: { reverse: true } },
    { yAxis: { reverse: true, opposite: true }, xAxis: { opposite: true }, reverse: true },
    { type: 'horizontalBar', yAxis: { opposite: true } },
    { type: 'horizontalBar', reverse: true, xAxis: { opposite: true } },
    { type: 'line', secondAxis: [1], yAxis: { reverse: true }, y2Axis: { reverse: true } },
    { type: 'scatter', reverse: true, xAxis: { opposite: true }, yAxis: { opposite: true } },
  ])('are read from it as they were written (%o)', async (spec) => {
    const book = await openChart(chartPart(bars() + axes()));
    const chart: ChartSpec = { ...chartOf(book), ...spec };
    setObjects(book, ([own]) => [{ ...own, chart }]);
    const made = await writtenAnew(book.doc);
    const { doc, losses } = opened(await importBothWays(made.bytes));
    expect([...made.losses, ...losses]).toEqual([]);
    expect(looksOf(doc.sheets[0], doc)).toEqual(looksOf(book.doc.sheets[0], book.doc));
  });
});
