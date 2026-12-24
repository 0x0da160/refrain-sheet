// SPDX-License-Identifier: MIT
/** Charts changed in the app and saved back into an `.xlsx` file. */
import { describe, expect, it } from 'vitest';
import type { ChartSpec } from '../../../../../src/core/workbook/sheet/charts';
import {
  axes,
  bars,
  chartFrame,
  chartPart,
  oneCell,
  openDrawing,
  RED,
  sameObjects,
  series,
  setObjects,
} from '../../../../support/xlsx-drawings';
import { type OpenXlsx, partsOf, type SavedXlsx } from '../../../../support/xlsx-edits';

const CHART = 'xl/charts/chart1.xml';

const openChart = (part: string): Promise<OpenXlsx> =>
  openDrawing(oneCell(chartFrame('Chart', 'rId2'), 5, 1, 300, 200), { [CHART]: part }, [
    ['rId2', 'chart', '../charts/chart1.xml'],
  ]);

const chartOf = (book: OpenXlsx): ChartSpec => book.doc.sheets[0].objects[0].chart!;

/** Change the chart, whose keys set to undefined go. */
function set(book: OpenXlsx, change: Partial<ChartSpec>): void {
  setObjects(book, ([own, ...others]) => {
    const chart = Object.fromEntries(
      Object.entries({ ...own.chart!, ...change }).filter(([, value]) => value !== undefined),
    ) as unknown as ChartSpec;
    return [{ ...own, chart }, ...others];
  });
}

/** Have the chart show the cells down to `bottom` and right to `right`. */
const extend = (book: OpenXlsx, bottom: number, right: number): void =>
  set(book, { source: { ...chartOf(book).source!, bottom, right } });

/** What is written once nothing is lost by it, which comes back the same. */
async function saved(book: OpenXlsx): Promise<SavedXlsx> {
  expect(await book.losses()).toEqual([]);
  const file = await book.save();
  await sameObjects(book, file);
  return file;
}

const count = (text: string, part: string): number => text.split(part).length - 1;

const FONT = '<a:latin typeface="Georgia"/>';
const title = (text: string, look = `<a:rPr sz="1800" b="1">${FONT}</a:rPr>`): string =>
  `<c:title><c:tx><c:rich><a:bodyPr rot="0"/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1800"/></a:pPr><a:r>${look}<a:t>${text}</a:t></a:r></a:p></c:rich></c:tx>` +
  '<c:layout/><c:overlay val="0"/></c:title>';
const NO_TITLE = '<c:autoTitleDeleted val="1"/>';
const TREND = '<c:trendline><c:trendlineType val="linear"/></c:trendline>';
const line = (color: string): string =>
  `<c:spPr><a:ln w="28575" cap="rnd">${RED.replace('FF0000', color)}<a:round/></a:ln></c:spPr>`;

describe('the titles and the legend of a chart saved into an .xlsx file', () => {
  it('writes other words into a title and keeps its font', async () => {
    const own = title('Sales');
    const part = chartPart(bars() + axes(own, own), { before: `${own}<c:autoTitleDeleted val="0"/>` });
    const book = await openChart(part);
    expect(chartOf(book)).toMatchObject({ title: 'Sales', xTitle: 'Sales', yTitle: 'Sales' });
    set(book, { title: 'A & B', yTitle: 'Yen' });
    const file = await saved(book);
    expect(file.changed()).toEqual([CHART]);
    const [first, second, third] = [title('A &amp; B'), own, title('Yen')];
    expect(file.part(CHART)).toBe(
      chartPart(bars() + axes(second, third), { before: `${first}<c:autoTitleDeleted val="0"/>` }),
    );
    set(book, { title: undefined, xTitle: undefined });
    expect((await saved(book)).part(CHART)).toBe(chartPart(bars() + axes('', third), { before: NO_TITLE }));
  });

  it('gives a chart its first titles, in their places', async () => {
    const book = await openChart(chartPart());
    set(book, { title: 'T', xTitle: 'X', yTitle: 'Y' });
    const xml = (await saved(book)).part(CHART);
    expect(xml).toMatch(/<c:chart><c:title>.*<\/c:title><c:autoTitleDeleted val="0"\/><c:plotArea>/);
    expect(xml).toMatch(/<c:axPos val="b"\/><c:title>.*?<\/c:title><c:numFmt/);
    expect(xml).toMatch(/<c:majorGridlines\/><c:title>.*?<\/c:title><c:numFmt/);
  });

  it('takes the name of the only series away from above the chart, and puts it there', async () => {
    const book = await openChart(chartPart(bars(series(0)) + axes()));
    expect(chartOf(book).title).toBe('First');
    set(book, { title: undefined });
    expect((await saved(book)).part(CHART)).toContain(`<c:chart>${NO_TITLE}<c:plotArea>`);
    set(book, { title: 'First' });
    await saved(book);
  });

  it('moves the legend, and takes it away', async () => {
    const legend = (position: string, more = ''): string =>
      `<c:legend><c:legendPos val="${position}"/>${more}<c:overlay val="0"/><c:txPr><a:bodyPr/><a:p/></c:txPr></c:legend>`;
    const book = await openChart(
      chartPart(undefined, {
        before: NO_TITLE,
        after: legend('r', '<c:layout><c:manualLayout/></c:layout>'),
      }),
    );
    set(book, { legend: 'bottom' });
    expect((await saved(book)).part(CHART)).toBe(
      chartPart(undefined, { before: NO_TITLE, after: legend('b') }),
    );
    set(book, { legend: 'none' });
    expect((await saved(book)).part(CHART)).toBe(chartPart(undefined, { before: NO_TITLE }));
    set(book, { legend: undefined });
    expect((await saved(book)).part(CHART)).toContain('</c:plotArea><c:legend><c:legendPos val="r"/>');
  });
});

describe('the looks of the series saved into an .xlsx file', () => {
  it('colors bars, and keeps what else they have', async () => {
    const look = `<c:spPr>${RED}<a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>`;
    const book = await openChart(chartPart(bars(series(0, look + TREND) + series(1)) + axes()));
    set(book, { colors: ['#00ff00', '#0000ff'] });
    const green = look.replace('FF0000', '00FF00');
    const blue = `<c:spPr>${RED.replace('FF0000', '0000FF')}</c:spPr>`;
    expect((await saved(book)).part(CHART)).toBe(
      chartPart(bars(series(0, green + TREND) + series(1, blue)) + axes()),
    );
  });

  it('colors a line and its points', async () => {
    const marker = (color = 'FF0000'): string =>
      `<c:marker><c:symbol val="circle"/><c:size val="5"/><c:spPr>${RED.replace('FF0000', color)}</c:spPr></c:marker>`;
    const lines = (own: string): string =>
      `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${own}<c:marker val="1"/><c:axId val="1"/><c:axId val="2"/></c:lineChart>${axes()}`;
    const none = '<c:marker><c:symbol val="none"/></c:marker>';
    const book = await openChart(
      chartPart(lines(series(0, line('FF0000') + marker()) + series(1, line('112233') + none))),
    );
    set(book, { colors: ['#00ff00', '#0000ff'] });
    expect((await saved(book)).part(CHART)).toBe(
      chartPart(lines(series(0, line('00FF00') + marker('00FF00')) + series(1, line('0000FF') + none))),
    );
    // Points without settings of their own are drawn in the color of the theme.
    const plain = await openChart(chartPart(lines(series(0) + series(1))));
    set(plain, { colors: ['#00ff00', '#0000ff'] });
    expect(count((await saved(plain)).part(CHART), '<c:marker><c:spPr>')).toBe(2);
  });

  it('colors the slices of a pie', async () => {
    const point = (i: number, color: string, more = ''): string =>
      `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/>${more}<c:spPr>${RED.replace('FF0000', color)}</c:spPr></c:dPt>`;
    const pie = (own: string): string =>
      `<c:pieChart><c:varyColors val="1"/>${series(0, own)}<c:firstSliceAng val="30"/></c:pieChart>`;
    const pulled = '<c:explosion val="8"/>';
    const book = await openChart(chartPart(pie(point(2, 'FF0000', pulled))));
    const { colors } = chartOf(book);
    set(book, { colors: ['#00ff00', colors![1], '#0000ff', colors![3]] });
    expect((await saved(book)).part(CHART)).toBe(
      chartPart(pie(point(0, '00FF00') + point(2, '0000FF', pulled))),
    );
  });

  it('writes the values next to the bars, and takes them away', async () => {
    // The number format of labels that were not shown is not known in the app, which writes them as the cells.
    const format = '<c:numFmt formatCode="0.0" sourceLinked="0"/>';
    const own =
      '<c:dLbls>' +
      format +
      '<c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>';
    const book = await openChart(chartPart(bars(series(0, own + TREND) + series(1, TREND)) + axes()));
    set(book, { dataLabels: true });
    const xml = (await saved(book)).part(CHART);
    expect(xml).toContain(own.replace(format, '').replace('showVal val="0"', 'showVal val="1"') + TREND);
    expect(count(xml, `<c:showBubbleSize val="0"/></c:dLbls>${TREND}`)).toBe(2);
    set(book, { dataLabels: undefined });
    expect((await saved(book)).part(CHART)).toBe(
      chartPart(bars(series(0, TREND) + series(1, TREND)) + axes()),
    );
  });
});

describe('the cells a chart shows saved into an .xlsx file', () => {
  it('names more and fewer cells, and keeps the looks of the series', async () => {
    const look = `<c:spPr>${RED}</c:spPr>`;
    const book = await openChart(chartPart(bars(series(0, look + TREND) + series(1)) + axes()));
    book.type({ A6: 'n5', B6: '50', C6: '60', D1: 'Third', D2: '1', D3: '2', D4: '3', D5: '4', D6: '5' });
    extend(book, 5, 3);
    const more = (await saved(book)).part(CHART);
    expect(more).toContain("<c:f>'S'!$B$2:$B$6</c:f>");
    expect(more).toContain("<c:f>'S'!$D$1</c:f>");
    expect(count(more, '<c:ser>')).toBe(3);
    expect(count(more, look + TREND)).toBe(1);
    expect(more).toContain('<c:idx val="2"/><c:order val="2"/>');
    extend(book, 3, 1);
    set(book, { title: undefined });
    const fewer = (await saved(book)).part(CHART);
    expect(count(fewer, '<c:ser>')).toBe(1);
    expect(fewer).toContain("<c:f>'S'!$B$2:$B$4</c:f>");
    expect(fewer).toContain(look + TREND);
  });

  it('keeps the title of the app where the format shows the name of the only series', async () => {
    const book = await openChart(chartPart(bars(series(0)) + axes()));
    set(book, { source: { ...chartOf(book).source!, left: 0, right: 2 } });
    await saved(book);
    extend(book, 4, 1);
    await saved(book);
    set(book, { title: undefined });
    await saved(book);
  });

  it('turns the series by a quarter', async () => {
    const book = await openChart(chartPart());
    set(book, { seriesInRows: true });
    const xml = (await saved(book)).part(CHART);
    expect(count(xml, '<c:ser>')).toBe(4);
    expect(xml).toContain("<c:f>'S'!$B$5:$C$5</c:f>");
  });

  it('adds a series to charts of other kinds as one of theirs', async () => {
    const area = `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${series(0)}<c:axId val="1"/><c:axId val="2"/></c:areaChart>`;
    const lines = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series(1, line('FF0000'))}<c:marker val="1"/><c:axId val="1"/><c:axId val="2"/></c:lineChart>`;
    for (const plot of [area, bars(series(0)) + lines]) {
      const book = await openChart(chartPart(plot + axes()));
      book.type({ D1: 'Third', D2: '1', D3: '2', D4: '3', D5: '4' });
      extend(book, 4, 3);
      set(book, { colors: ['#111111', '#222222', '#333333'], title: undefined });
      const xml = (await saved(book)).part(CHART);
      expect(count(xml, '<c:ser>')).toBe(3);
      const own = /<c:areaChart>.*<\/c:areaChart>/s.exec(xml)?.[0] ?? '';
      expect(own).not.toMatch(/<c:marker|<c:smooth|<c:invert/);
      expect(/<c:lineChart>.*<\/c:lineChart>/s.exec(xml)?.[0] ?? '').not.toContain('invertIfNegative');
    }
  });

  it('keeps the values when their worksheet is deleted', async () => {
    const book = await openChart(chartPart());
    const { state, tab, doc } = book;
    const [first, second] = doc.sheets;
    book.select(1);
    setObjects(book, () => [
      { ...first.objects[0], id: 'c1', chart: { type: 'line', source: chartOf(book).source } },
    ]);
    await saved(book);
    state.setActiveSheet(tab, second.id);
    state.deleteSheet(tab, first.id);
    expect(doc.sheets[0].objects[0].chart?.data).toBeDefined();
    const file = await saved(book);
    const parts = Object.entries(partsOf(file.bytes)).filter(([path]) => /charts\/chart\d+\.xml$/.test(path));
    expect(parts).toHaveLength(1);
    expect(parts[0][1]).toContain('<c:numLit>');
    expect(parts[0][1]).not.toContain('<c:f>');
  });

  it('follows its cells and its worksheet when they move in the same save', async () => {
    const book = await openChart(chartPart());
    const { state, tab, doc } = book;
    state.insertRows(tab, 0, 2);
    state.renameSheet(tab, doc.activeSheetId, "It's");
    extend(book, 6, 1);
    const xml = (await saved(book)).part(CHART);
    expect(xml).toContain("<c:f>'It''s'!$B$4:$B$7</c:f>");
    expect(xml).not.toContain('S!$C');
  });
});

describe('another type of chart saved into an .xlsx file', () => {
  it('has a plot of its own, and keeps the cells of the series and what is around the plot', async () => {
    const own = title('Sales');
    const book = await openChart(
      chartPart(bars(series(0, `<c:spPr>${RED}</c:spPr>${TREND}`) + series(1)) + axes(own), {
        before: own,
        after: '<c:legend><c:legendPos val="r"/><c:txPr><a:bodyPr/></c:txPr></c:legend>',
      }),
    );
    set(book, { type: 'line' });
    const lines = (await saved(book)).part(CHART);
    expect(lines).toContain('<c:lineChart>');
    expect(lines).not.toContain('barChart');
    expect(lines).toContain('<c:f>S!$C$2:$C$5</c:f>');
    expect(lines).toContain(`<c:chart>${own}`);
    expect(lines).toContain('<c:legend><c:legendPos val="r"/><c:txPr>');
    set(book, { type: 'pie' });
    const pie = (await saved(book)).part(CHART);
    expect(pie).toContain('<c:pieChart>');
    expect(pie).not.toMatch(/catAx|valAx|lineChart/);
    set(book, { type: 'bar', dataLabels: true, xTitle: 'X' });
    await saved(book);
  });
});

describe('charts added, copied and taken away', () => {
  it('adds one, and changes it again', async () => {
    const book = await openChart(chartPart());
    const { sheetId } = chartOf(book).source!;
    const source = { sheetId, top: 0, left: 0, bottom: 4, right: 1 };
    setObjects(book, (all) => [
      ...all,
      { ...all[0], id: 'c1', name: 'Pie', row: 12, chart: { type: 'pie', source, title: 'Shares' } },
      { ...all[0], id: 'c2', name: 'Copy', row: 14 },
    ]);
    const file = await saved(book);
    expect(file.part(CHART)).toBe(chartPart());
    expect(file.changed().filter((path) => path.startsWith('xl/charts'))).toEqual([
      'xl/charts/chart2.xml',
      'xl/charts/chart3.xml',
    ]);
    setObjects(book, ([own, pie, copy]) => [
      own,
      { ...pie, chart: { ...pie.chart!, title: 'Parts', colors: ['#010203'] } },
      copy,
    ]);
    expect((await saved(book)).changed()).toEqual(['xl/charts/chart2.xml']);
    setObjects(book, ([, pie]) => [pie]);
    const left = Object.keys(partsOf((await saved(book)).bytes)).filter((path) =>
      path.startsWith('xl/charts'),
    );
    expect(left).toEqual(['xl/charts/chart2.xml']);
  });

  it('takes away what only the chart had with it', async () => {
    const rels =
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.microsoft.com/office/2011/relationships/chartStyle" Target="style1.xml"/></Relationships>';
    const book = await openDrawing(
      oneCell(chartFrame('Chart', 'rId2'), 5, 1),
      { [CHART]: chartPart(), 'xl/charts/style1.xml': '<x/>', 'xl/charts/_rels/chart1.xml.rels': rels },
      [['rId2', 'chart', '../charts/chart1.xml']],
    );
    set(book, { title: 'x' });
    expect((await saved(book)).changed()).toEqual([CHART]);
    setObjects(book, () => []);
    const file = await saved(book);
    expect(Object.keys(partsOf(file.bytes)).filter((path) => /chart|drawing/.test(path))).toEqual([]);
  });
});

describe('charts that cannot be written as they are', () => {
  it('leaves the cells of a chart of a pivot table to it, and says so', async () => {
    const pivot = chartPart().replace(
      '<c:chart>',
      '<c:pivotSource><c:name>P</c:name><c:fmtId val="0"/></c:pivotSource><c:chart>',
    );
    const book = await openChart(pivot);
    set(book, { title: 'x' });
    await saved(book);
    extend(book, 3, 2);
    expect(await book.losses()).toEqual(['object: 1 at S!F2']);
    expect((await book.save()).part(CHART)).toContain('$B$2:$B$5');
  });

  it('writes a chart without any data, and data again', async () => {
    const book = await openChart(chartPart(undefined, { before: title('T') }));
    const { source } = chartOf(book);
    set(book, { source: undefined, data: { categories: [], series: [] } });
    const file = await book.save();
    expect(count(file.part(CHART), '<c:ser>')).toBe(0);
    set(book, { source, data: undefined });
    const xml = (await saved(book)).part(CHART);
    expect(count(xml, '<c:ser>')).toBe(2);
    expect(xml).toContain('<c:varyColors val="0"/><c:ser>');
  });
});

describe('charts written another way', () => {
  it('uses the prefixes the part has, also where they are declared inside', async () => {
    // As openpyxl writes them: the chart's own namespace without a prefix, the other one where it is used.
    const own = chartPart(bars() + axes(title('X')), { before: title('Sales') })
      .replace(/<(\/?)c:/g, '<$1')
      .replace('xmlns:c=', 'xmlns=')
      .replace(/ xmlns:a="[^"]*"/, '')
      .replace(
        /<a:(bodyPr|p|ln|lstStyle)(?=[ />])/g,
        '<a:$1 xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
      );
    const book = await openChart(own);
    expect(chartOf(book)).toMatchObject({ title: 'Sales', xTitle: 'X' });
    set(book, {
      title: 'New',
      yTitle: 'Y',
      legend: 'bottom',
      colors: ['#123456', '#654321'],
      dataLabels: true,
    });
    extend(book, 3, 2);
    const file = await saved(book);
    expect(file.part(CHART)).toContain('Georgia');
    set(book, { type: 'line', xTitle: 'Z' });
    await saved(book);
    set(book, { type: 'pie' });
    await saved(book);
  });
});
