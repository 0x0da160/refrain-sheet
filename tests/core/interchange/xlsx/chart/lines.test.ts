// SPDX-License-Identifier: MIT
/** How the lines of a chart in an `.xlsx` file look, and the hidden cells it leaves out. */
import { describe, expect, it } from 'vitest';
import { hideLines } from '../../../../../src/app/state/hidden-lines';
import { exportWorkbook } from '../../../../../src/core/interchange/xlsx/export';
import type { ChartLine } from '../../../../../src/core/workbook/chart/lines';
import { chartData } from '../../../../../src/core/workbook/chart/data';
import { type ChartSpec, withSeriesType, without } from '../../../../../src/core/workbook/sheet/charts';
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
import { type OpenXlsx, partsOf } from '../../../../support/xlsx-edits';
import { importBothWays, opened, relsXml } from '../../../../support/xlsx-files';

const CHART = 'xl/charts/chart1.xml';
type Parts = NonNullable<Parameters<typeof drawingFile>[1]>;
const fileOf = (part: string, parts: Parts = {}): Parameters<typeof openDrawing> => [
  oneCell(chartFrame('Chart', 'rId2'), 5, 6, 300, 200),
  { [CHART]: part, ...parts },
  [['rId2', 'chart', '../charts/chart1.xml']],
];
const openChart = (part: string, parts?: Parts): Promise<OpenXlsx> => openDrawing(...fileOf(part, parts));
const chartOf = (book: OpenXlsx): ChartSpec => book.doc.sheets[0].objects[0].chart!;
const linesOf = async (part: string, parts?: Parts): Promise<ChartSpec['lines']> =>
  chartOf(await openChart(part, parts)).lines;

/** Have the chart be `chart` and give the part back as it is saved. */
async function saved(book: OpenXlsx, chart: ChartSpec): Promise<string> {
  setObjects(book, ([own]) => [{ ...own, chart }]);
  expect(await book.losses()).toEqual([]);
  const file = await book.save();
  await sameObjects(book, file);
  return file.part(CHART);
}

const LEGEND = { after: '<c:legend/>' };
const SMOOTH = (value: 0 | 1): string => `<c:smooth val="${value}"/>`;
/** A plot of lines, with marks unless their series have none. */
const lined = (own: string, after = '<c:marker val="1"/>'): string =>
  `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${own}${after}<c:axId val="1"/><c:axId val="2"/></c:lineChart>`;
/** The first series with these looks, and straight unless it is said. */
const looking = (own: string, smooth = SMOOTH(0)): string =>
  series(0, own).replace('</c:ser>', `${smooth}</c:ser>`);
const line = (attrs: string, own = ''): string => `<c:spPr><a:ln${attrs}>${own}</a:ln></c:spPr>`;
const mark = (symbol: string, own = ''): string =>
  `<c:marker><c:symbol val="${symbol}"/><c:size val="9"/>${own}</c:marker>`;
const part = (own: string): string => chartPart(lined(own) + axes(), LEGEND);
/** What makes a file one of Excel 2007. */
const OLD: Parts = {
  '_rels/.rels': relsXml([
    ['rId1', 'officeDocument', 'xl/workbook.xml'],
    ['rId2', 'extended-properties', 'docProps/app.xml'],
  ]),
  'docProps/app.xml':
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><AppVersion>12.0000</AppVersion></Properties>',
};

describe('the lines of a chart in an .xlsx file', () => {
  it.each<[string, string, ChartLine | null]>([
    ['a circle and the usual width', line(' w="19050"') + mark('circle'), null],
    ['a width of its own', line(' w="28575"') + mark('circle'), { width: 2.25 }],
    ['more width than the app has', line(' w="1000000"') + mark('circle'), { width: 20 }],
    ['no width at all', line(' w="0"') + mark('circle'), { width: 0.25 }],
    ['no marks', mark('none'), { marker: 'none' }],
    ['another mark', mark('star'), { marker: 'star' }],
    ['a picture for a mark', mark('picture'), null],
    ['dashes', line('', '<a:prstDash val="lgDash"/>') + mark('circle'), { dash: 'dash' }],
    ['dots', line('', '<a:prstDash val="sysDot"/>') + mark('circle'), { dash: 'dot' }],
    ['dashes and dots', line('', '<a:prstDash val="lgDashDotDot"/>') + mark('circle'), { dash: 'dashDot' }],
    ['no gaps', line('', '<a:prstDash val="solid"/>') + mark('circle'), null],
    ['no line', line('', '<a:noFill/>') + mark('x'), { marker: 'x', dash: 'none' }],
  ])('has %s, and nothing is left out', async (_, looks, own) => {
    const xml = part(looking(looks));
    expect(await linesOf(xml)).toEqual(own ? [own] : undefined);
    expect(opened(await importBothWays(await drawingFile(...fileOf(xml)))).losses).toEqual([]);
  });

  it('has a curve where the file says so', async () => {
    expect(await linesOf(part(looking(mark('circle'), SMOOTH(1))))).toEqual([{ smooth: true }]);
  });

  it('has the marks that come by themselves, one after the other', async () => {
    const all = [0, 1, 2, 5].map((i) => looking('').replace('<c:idx val="0"/>', `<c:idx val="${i}"/>`));
    expect(await linesOf(part(all.join('')))).toEqual([
      { marker: 'diamond' },
      { marker: 'square' },
      { marker: 'triangle' },
    ]);
    const without = chartPart(lined(all[0], '<c:marker val="0"/>') + axes());
    expect(await linesOf(without)).toEqual([{ marker: 'none' }]);
  });

  it('has what a file means that does not say, which is another thing in one of Excel 2007', async () => {
    const xml = chartPart(lined(series(0), '') + axes().replaceAll('<c:delete val="0"/>', '')).replace(
      '<c:plotVisOnly val="1"/>',
      '',
    );
    const later = chartOf(await openChart(xml));
    expect(later).toMatchObject({
      lines: [{ marker: 'diamond', smooth: true }],
      shownOnly: true,
      xAxis: { hidden: true },
      yAxis: { hidden: true },
    });
    const old = chartOf(await openChart(xml, OLD));
    expect(old.lines).toEqual([{ marker: 'none' }]);
    for (const key of ['shownOnly', 'xAxis', 'yAxis']) expect(old).not.toHaveProperty(key);
  });

  it('has the color of the marks when there is no line', async () => {
    const xml = part(looking(line('', '<a:noFill/>') + mark('diamond', `<c:spPr>${RED}</c:spPr>`)));
    expect(chartOf(await openChart(xml)).colors).toEqual(['#ff0000']);
  });
});

describe('the looks of a line, saved into an .xlsx file', () => {
  const EFFECT = '<a:effectLst/>';
  const OWN = `<c:spPr><a:ln w="28575" cap="rnd">${RED}<a:round/></a:ln>${EFFECT}</c:spPr>`;
  const MARK = mark('square', `<c:spPr>${RED}<a:ln w="9525">${RED}</a:ln></c:spPr>`);
  const xml = part(looking(OWN + MARK) + series(1));
  /** The first series as it is saved with `look`, the other one as it was. */
  const changed = async (look: ChartLine, more: Partial<ChartSpec> = {}): Promise<string> => {
    const book = await openChart(xml);
    const { lines = [], ...chart } = chartOf(book);
    const out = await saved(book, { ...chart, lines: [look, ...lines.slice(1)], ...more });
    expect(out).toContain(series(1));
    return /<c:ser>.*?<\/c:ser>/.exec(out)![0];
  };
  const was = { marker: 'square', width: 2.25 } as const;

  it('changes the line, and leaves its effects and its marks', async () => {
    const own = await changed({ marker: 'square', width: 4, dash: 'dot' });
    expect(own).toContain(
      `<c:spPr><a:ln w="50800" cap="rnd">${RED}<a:prstDash val="sysDot"/><a:round/></a:ln>${EFFECT}</c:spPr>`,
    );
    expect(own).toContain(MARK);
  });

  it('takes the line away, which its marks and a new color do not bring back', async () => {
    const own = await changed({ ...was, dash: 'none' }, { colors: ['#00ff00', '#ed7d31'] });
    expect(own).toContain('<a:ln w="28575" cap="rnd"><a:noFill/><a:round/></a:ln>');
    const green = RED.replace('FF0000', '00FF00');
    expect(own).toContain(mark('square', `<c:spPr>${green}<a:ln w="9525">${green}</a:ln></c:spPr>`));
  });

  it('has other marks of the same size, drawn as they need to be', async () => {
    expect(await changed({ ...was, marker: 'triangle' })).toContain(MARK.replace('square', 'triangle'));
    expect(await changed({ ...was, marker: 'x' })).toMatch(
      /<c:symbol val="x"\/><c:size val="9"\/><c:spPr><a:noFill\/><a:ln w="15875">/,
    );
    expect(await changed({ ...was, marker: 'none' })).toContain(MARK.replace('square', 'none'));
  });

  it('gets marks where it had none, and is a curve', async () => {
    const book = await openChart(part(looking(OWN + '<c:marker><c:symbol val="none"/></c:marker>')));
    const out = await saved(book, {
      ...chartOf(book),
      lines: [{ marker: 'diamond', width: 2.25, smooth: true }],
    });
    expect(out).toContain(OWN);
    expect(out).toMatch(
      /<c:symbol val="diamond"\/><c:size val="6"\/><c:spPr>.*<c:smooth val="1"\/><\/c:ser>/,
    );
  });

  it('is there when bars become lines, and gone when they are bars again', async () => {
    const book = await openChart(chartPart(bars() + axes(), LEGEND));
    const mixed = withSeriesType(chartOf(book), 2, 1, 'line');
    const look = { marker: 'star', dash: 'dashDot', width: 3 } as const;
    const out = await saved(book, { ...mixed, lines: [null, look] });
    expect(out).toMatch(
      /<a:ln w="38100" cap="rnd"><a:solidFill>.*?<\/a:solidFill><a:prstDash val="dashDot"\/>/,
    );
    expect(out).toContain('<c:symbol val="star"/>');
    expect(await saved(book, { ...chartOf(book), seriesTypes: undefined })).not.toMatch(/prstDash|symbol/);
  });
});

describe('a chart without the cells in hidden rows and columns', () => {
  const shows = ({ doc }: OpenXlsx) => {
    const { categories, series: all } = chartData(doc, doc.objects[0].chart!)!;
    return { categories, values: all.map(({ values, isHidden }) => (isHidden ? null : values)) };
  };

  it('leaves out points, and series whose cells are all hidden', async () => {
    const book = await openChart(chartPart(undefined, LEGEND));
    hideLines(book.state, book.tab, 'row', [{ from: 1, to: 1 }]);
    hideLines(book.state, book.tab, 'col', [{ from: 1, to: 1 }]);
    expect(shows(book)).toEqual({ categories: ['n2', 'n3', 'n4'], values: [null, [40, 35, 30]] });
    const file = await book.save();
    await sameObjects(book, file);
    // The names in a hidden column stay.
    hideLines(book.state, book.tab, 'col', [{ from: 0, to: 0 }]);
    expect(shows(book).categories).toEqual(['n2', 'n3', 'n4']);
    await sameObjects(book, await book.save());
  });

  it('shows them all when that is set, there as in the app', async () => {
    const book = await openChart(chartPart(undefined, LEGEND));
    hideLines(book.state, book.tab, 'row', [{ from: 1, to: 3 }]);
    expect(shows(book).categories).toEqual(['n4']);
    const xml = await saved(book, without(chartOf(book), 'shownOnly'));
    expect(shows(book).categories).toEqual(['n1', 'n2', 'n3', 'n4']);
    expect(xml).toContain('<c:plotVisOnly val="0"/>');
    expect(await saved(book, { ...chartOf(book), shownOnly: true })).toContain('<c:plotVisOnly val="1"/>');
  });

  it('is written into a new file with the cells it shows, and its lines', async () => {
    const book = await openChart(
      part(looking(line(' w="28575"') + mark('x')) + looking('').replaceAll('$B', '$C')),
    );
    hideLines(book.state, book.tab, 'row', [{ from: 2, to: 2 }]);
    const look = { font: 'Arial', values: false, look: () => ({ wrap: false, gridlines: true, font: null }) };
    const file = await exportWorkbook(book.doc, look as unknown as Parameters<typeof exportWorkbook>[1]);
    const xml = partsOf(file!.bytes)[CHART];
    expect(xml).toContain('<c:plotVisOnly val="1"/>');
    expect(xml.match(/<c:ptCount val="3"\/>/g)).toHaveLength(4);
    const { doc } = opened(await importBothWays(file!.bytes));
    expect(doc.sheets[0].objects[0].chart).toMatchObject({
      shownOnly: true,
      lines: [{ marker: 'x', width: 2.25 }, { marker: 'diamond' }],
    });
  });
});
