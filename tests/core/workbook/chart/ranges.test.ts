// SPDX-License-Identifier: MIT
/** The ranges of a chart as one line of text, and the series that several ranges make up. */
import { describe, expect, it } from 'vitest';
import { chartOfRanges, chartRangesText, readChartRanges } from '../../../../src/core/workbook/chart/ranges';
import { chartData } from '../../../../src/core/workbook/chart/data';
import { type ChartSource, type ChartSpec, chartSpecValid } from '../../../../src/core/workbook/sheet/charts';
import { RsfDocument } from '../../../../src/core/rsf/document';

const CELLS = [
  ['Month', 'East', 'Note', 'West'],
  ['Jan', '10', 'x', '30'],
  ['Feb', '20', 'y', '40'],
];

const book = (): RsfDocument =>
  RsfDocument.fromSheetValues(
    'chart.rsf',
    ['Data', "It's, too"].map((name) => ({ name, rows: CELLS, columnCount: 4 })),
  );

const at = (top: number, left: number, bottom: number, right: number, sheetId = 's1'): ChartSource => ({
  sheetId,
  top,
  left,
  bottom,
  right,
});

/** The chart that the ranges in `text` make up. */
function chartOf(doc: RsfDocument, text: string): ChartSpec | null {
  const ranges = readChartRanges(text, doc.sheets, 's1');
  const own = ranges && chartOfRanges(doc, ranges, 'bar');
  return own && { type: 'bar', ...own };
}

describe('ranges typed for a chart', () => {
  it('are of the worksheet it shows, or of the one they name', () => {
    const { sheets } = book();
    expect(readChartRanges('$a$1:b3', sheets, 's1')).toEqual([at(0, 0, 2, 1)]);
    expect(readChartRanges("A1:A3, 'it''s, too'!C1:C3、Data!D2", sheets, 's2')).toEqual([
      at(0, 0, 2, 0, 's2'),
      at(0, 2, 2, 2, 's2'),
      at(1, 3, 1, 3),
    ]);
  });

  it.each(['', 'A1', 'A1:', 'A1:A3,', 'A1:A3,No!B1:B3', 'A1:A11', 'A1:G2', "'Data!A1:A3"])(
    'are none in %j',
    (text) => {
      expect(readChartRanges(text, book().sheets, 's1')).toBeNull();
    },
  );
});

describe('a chart of several ranges', () => {
  it('has a series for each column after that of the names', () => {
    const doc = book();
    const chart = chartOf(doc, 'A1:A3,D1:D3')!;
    expect(chart.series).toEqual([
      { name: at(0, 3, 0, 3), categories: at(1, 0, 2, 0), values: at(1, 3, 2, 3) },
    ]);
    expect(chartSpecValid(chart)).toBe(true);
    expect(chartData(doc, chart)).toEqual({
      categories: ['Jan', 'Feb'],
      series: [{ name: 'West', values: [30, 40] }],
    });
    expect(chartRangesText(chart, doc.sheets)).toBe('A1:A3,D1:D3');
  });

  it('shows cells of several worksheets', () => {
    const doc = book();
    const text = "A1:B3,'It''s, too'!D1:D3";
    const chart = chartOf(doc, text)!;
    expect(chartData(doc, chart)!.series.map(({ name }) => name)).toEqual(['East', 'West']);
    expect(chartRangesText(chart, doc.sheets)).toBe(text);
  });

  it('has a series for each row where the ranges are only as wide as each other', () => {
    const doc = book();
    const chart = chartOf(doc, 'A1:B1,A3:B3')!;
    expect(chart.series).toEqual([
      { categories: at(0, 1, 0, 1), name: at(2, 0, 2, 0), values: at(2, 1, 2, 1) },
    ]);
    const numbers = chartOf(doc, 'B2:B3,D2:D3')!;
    expect(chartData(doc, numbers)).toEqual({
      categories: ['1', '2'],
      series: [
        { name: null, values: [10, 20] },
        { name: null, values: [30, 40] },
      ],
    });
    expect(chartRangesText(numbers, doc.sheets)).toBe('B2:B3,D2:D3');
  });

  it('is one of a single range when there is only one', () => {
    expect(chartOf(book(), 'A1:B3')).toEqual({ type: 'bar', source: at(0, 0, 2, 1) });
  });

  it('is none when the ranges are of two shapes', () => {
    expect(chartOf(book(), 'A1:A3,B1:C2')).toBeNull();
  });

  it('says nothing of series that are not beside each other', () => {
    const { sheets } = book();
    const text = (series: ChartSpec['series']): string | null =>
      chartRangesText({ type: 'bar', series }, sheets);
    expect(text([{ name: at(0, 3, 0, 3), values: at(1, 1, 2, 1) }])).toBeNull();
    expect(text([{ name: 'Own', values: at(1, 1, 2, 1) }])).toBeNull();
    expect(text([{ values: at(1, 1, 2, 1) }, { values: at(0, 1, 2, 1) }])).toBeNull();
    expect(text([{ values: [1, 2] }])).toBeNull();
    expect(text([])).toBeNull();
  });
});
