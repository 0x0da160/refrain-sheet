// SPDX-License-Identifier: MIT
/**
 * `SUBTOTAL` and `AGGREGATE`, and what they count: the rows on screen, and
 * never another subtotal. The workbook has to recalculate it when rows are hidden or shown,
 * and has to know what a filter hides before the first formula asks.
 */
import { describe, expect, it } from 'vitest';
import { setFilteredRows, type SheetFilter } from '../../../../src/core/workbook/filter';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { Worksheet } from '../../../../src/core/workbook/worksheet';
import { pick, seededRandom, showValue, workbookValues } from '../../../support/workbook-values';

/** A workbook of one worksheet holding `rows`. */
function book(rows: readonly (readonly string[])[]): { doc: RsfDocument; sheet: Worksheet } {
  const doc = RsfDocument.empty('t.rsf', rows.length, Math.max(...rows.map((row) => row.length)));
  rows.forEach((row, r) => row.forEach((input, c) => doc.setCell(r, c, input)));
  return { doc, sheet: doc.sheets[0] };
}

const shows = (doc: RsfDocument, row: number, col: number, sheet = doc.sheets[0]): string =>
  showValue(doc.evaluateInSheet(sheet, row, col));

/** A filter over rows `top..bottom` below a heading that keeps the rows whose column A is one of `values`. */
const keeping = (values: string[], top: number, bottom: number, right = 1): SheetFilter => ({
  top,
  left: 0,
  bottom,
  right,
  headerRow: true,
  columns: [{ col: 0, join: 'and', conditions: [], values }],
});

const SALES = [
  ['kind', 'amount'],
  ['a', '10'],
  ['b', '20'],
  ['a', '30'],
  ['b', '40'],
  ['a', '50'],
];

describe('SUBTOTAL', () => {
  it('applies the function its number names, as that function treats a range', () => {
    const inputs = ['3', '5', 'text', '', 'TRUE', '8'];
    const { doc } = book(inputs.map((input) => [input, '', '']));
    const functions = 'AVERAGE COUNT COUNTA MAX MIN PRODUCT STDEV.S STDEV.P SUM VAR.S VAR.P'.split(' ');
    functions.forEach((name, i) => {
      for (const number of [i + 1, i + 101]) {
        doc.setCell(0, 1, `=SUBTOTAL(${number},A1:A6)`);
        doc.setCell(0, 2, `=${name}(A1:A6)`);
        expect([name, shows(doc, 0, 1)]).toEqual([name, shows(doc, 0, 2)]);
      }
    });
  });

  it.each([
    ['=SUBTOTAL(0,A1:A2)', 'error #VALUE!'],
    ['=SUBTOTAL(12,A1:A2)', 'error #VALUE!'],
    ['=SUBTOTAL(100,A1:A2)', 'error #VALUE!'],
    ['=SUBTOTAL(112,A1:A2)', 'error #VALUE!'],
    ['=SUBTOTAL(-9,A1:A2)', 'error #VALUE!'],
    ['=SUBTOTAL("x",A1:A2)', 'error #VALUE!'],
    ['=SUBTOTAL(1/0,A1:A2)', 'error #DIV/0!'],
    ['=SUBTOTAL(9,5)', 'error #VALUE!'],
    ['=SUBTOTAL(9,Gone!A1:A2)', 'error #REF!'],
    ['=SUBTOTAL(9)', 'error #ERROR!'],
    ['=SUBTOTAL(9.9,A1:A2)', 'number 3'],
    ['=SUBTOTAL(9,A1,A2,A1:A2)', 'number 6'],
    ['=SUBTOTAL(9,C:C)', 'number 0'],
    ['=SUBTOTAL(1,C1:C2)', 'error #DIV/0!'],
    ['=SUBTOTAL(9,A3)', 'number 0'],
  ])('%s is %s', (formula, shown) => {
    const { doc } = book([
      ['1', formula, ''],
      ['2', '', ''],
      ['text', '', ''],
    ]);
    expect(shows(doc, 0, 1)).toBe(shown);
  });

  it('leaves out rows a filter hides, and the rows hidden by hand only from 101 on', () => {
    const { doc, sheet } = book([...SALES, ['=SUBTOTAL(9,B2:B6)', '=SUBTOTAL(109,B2:B6)']]);
    const totals = (): string[] => [shows(doc, 6, 0), shows(doc, 6, 1)];
    expect(totals()).toEqual(['number 150', 'number 150']);
    doc.setHiddenLinesOn(sheet.id, 'row', [{ from: 1, to: 2 }]);
    expect(totals()).toEqual(['number 150', 'number 120']);
    doc.setFilterState(keeping(['a'], 0, 5));
    expect(totals()).toEqual(['number 90', 'number 80']);
    doc.setHiddenLinesOn(sheet.id, 'row', []);
    expect(totals()).toEqual(['number 90', 'number 90']);
    doc.setFilterState(null);
    expect(totals()).toEqual(['number 150', 'number 150']);
    doc.setHiddenLinesOn(sheet.id, 'col', [{ from: 1, to: 1 }]);
    expect(totals()).toEqual(['number 150', 'number 150']);
  });

  it('does not count other subtotals, wherever they are in a formula', () => {
    const { doc } = book([
      ['1'],
      ['2'],
      ['=SUBTOTAL(9,A1:A2)'],
      ['4'],
      ['=SUBTOTAL(9,A4)+100'],
      ['=SUM(A3,A5)'],
      ['=SUBTOTAL(9,A1:A6)'],
    ]);
    expect(shows(doc, 6, 0)).toBe('number 114');
  });

  it('reports an error only from a cell it counts', () => {
    const { doc, sheet } = book([['1'], ['=1/0'], ['3'], ['=SUBTOTAL(109,A1:A3)']]);
    expect(shows(doc, 3, 0)).toBe('error #DIV/0!');
    doc.setHiddenLinesOn(sheet.id, 'row', [{ from: 1, to: 1 }]);
    expect(shows(doc, 3, 0)).toBe('number 4');
  });

  it('counts by the rows of the worksheet it reads', () => {
    const { doc, sheet } = book(SALES);
    const other = doc.createWorksheet('Other', 6, 2);
    doc.insertSheetAt(1, other);
    doc.setCellOn(other.id, 0, 0, `=SUBTOTAL(9,${sheet.name}!B:B)`);
    doc.setCellOn(other.id, 0, 1, '=A1*2');
    expect(shows(doc, 0, 1, other)).toBe('number 300');
    doc.setHiddenLinesOn(other.id, 'row', [{ from: 1, to: 3 }]);
    doc.setFilterStateOn(sheet.id, keeping(['b'], 0, 5));
    expect(shows(doc, 0, 1, other)).toBe('number 120');
  });

  it('counts the rows a filter hid when it was applied, until it is applied again', () => {
    const { doc } = book([...SALES, ['', '=SUBTOTAL(9,B2:B6)']]);
    const filter = keeping(['a'], 0, 5);
    doc.setFilterState(filter);
    expect(shows(doc, 6, 1)).toBe('number 90');
    doc.setCell(2, 0, 'a');
    expect(shows(doc, 6, 1)).toBe('number 90');
    doc.setCell(1, 1, '11');
    expect(shows(doc, 6, 1)).toBe('number 91');
    setFilteredRows(filter, new Set([4]));
    doc.filterReapplied();
    expect(shows(doc, 6, 1)).toBe('number 111');
  });

  it('knows what a filter hides that reads a subtotal itself', () => {
    // The running count in column A is what the filter keeps rows by.
    const { doc } = book([['n'], ...['5', '6', '7'].map((n, i) => [`=SUBTOTAL(9,B$2:B${i + 2})`, n])]);
    doc.setFilterState(keeping(['5', '18'], 0, 3));
    expect([1, 2, 3].map((row) => shows(doc, row, 0))).toEqual(['number 5', 'number 5', 'number 12']);
  });

  it('knows what is hidden in a file just opened', () => {
    const { doc, sheet } = book([...SALES, ['=SUBTOTAL(9,B2:B6)', '=SUBTOTAL(109,B2:B6)']]);
    doc.setFilterState(keeping(['a'], 0, 5));
    doc.setHiddenLinesOn(sheet.id, 'row', [{ from: 1, to: 1 }]);
    const opened = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    if (!opened.ok) {
      throw new Error('the file cannot be opened');
    }
    expect([shows(opened.doc, 6, 0), shows(opened.doc, 6, 1)]).toEqual(['number 90', 'number 80']);
  });

  it('keeps the clock when rows are hidden', () => {
    const { doc, sheet } = book([['1', '=NOW()', '=SUBTOTAL(103,A1:A2)'], ['2']]);
    const before = shows(doc, 0, 1);
    doc.setHiddenLinesOn(sheet.id, 'row', [{ from: 1, to: 1 }]);
    expect(shows(doc, 0, 2)).toBe('number 1');
    expect(shows(doc, 0, 1)).toBe(before);
  });
});

describe('AGGREGATE', () => {
  it.each([
    ['=AGGREGATE(9,6,A1:A5)', 'number 13'],
    ['=AGGREGATE(9,2,A1:A5)', 'number 6'],
    ['=AGGREGATE(9,4,A1:A5)', 'error #DIV/0!'],
    ['=AGGREGATE(9,0,A1:A5)', 'error #DIV/0!'],
    ['=AGGREGATE(9,,A1,A3)', 'number 4'],
    ['=AGGREGATE(4,6,A1:A5)', 'number 7'],
    ['=AGGREGATE(12,2,A1:A5)', 'number 2'],
    ['=AGGREGATE(13,2,A1,A1,A5)', 'number 1'],
    ['=AGGREGATE(14,2,A1:A5,1)', 'number 3'],
    ['=AGGREGATE(15,6,A1:A5,2)', 'number 2'],
    ['=AGGREGATE(16,2,A1:A5,0.5)', 'number 2'],
    ['=AGGREGATE(17,2,A1:A5,1)', 'number 1.5'],
    ['=AGGREGATE(18,2,A1:A5,0.5)', 'number 2'],
    ['=AGGREGATE(19,2,A1:A5,2)', 'number 2'],
    ['=AGGREGATE(14,6,SEQUENCE(9),2)', 'number 8'],
    ['=AGGREGATE(14,6,A1:A5)', 'error #VALUE!'],
    ['=AGGREGATE(9,6,SEQUENCE(9))', 'error #VALUE!'],
    ['=AGGREGATE(9,8,A1:A5)', 'error #VALUE!'],
    ['=AGGREGATE(20,6,A1:A5,1)', 'error #VALUE!'],
    ['=AGGREGATE(0,6,A1:A5)', 'error #VALUE!'],
  ])('%s is %s', (formula, shown) => {
    const { doc } = book([['1', formula], ['=1/0'], ['3'], ['=SUBTOTAL(9,A1,A3)+3'], ['2']]);
    expect(shows(doc, 0, 1)).toBe(shown);
  });

  it('leaves out hidden rows only when told to', () => {
    const { doc, sheet } = book([...SALES, ['=AGGREGATE(9,5,B2:B6)', '=AGGREGATE(9,4,B2:B6)']]);
    const totals = (): string[] => [shows(doc, 6, 0), shows(doc, 6, 1)];
    expect(totals()).toEqual(['number 150', 'number 150']);
    doc.setHiddenLinesOn(sheet.id, 'row', [{ from: 1, to: 2 }]);
    expect(totals()).toEqual(['number 120', 'number 150']);
    doc.setFilterState(keeping(['a'], 0, 5));
    expect(totals()).toEqual(['number 80', 'number 150']);
  });

  it('is not counted by a subtotal, nor counts one', () => {
    const { doc } = book([['1'], ['=AGGREGATE(9,0,A1)'], ['=SUBTOTAL(9,A1:A2)'], ['=AGGREGATE(9,0,A1:A3)']]);
    expect([2, 3].map((row) => shows(doc, row, 0))).toEqual(['number 1', 'number 1']);
  });
});

describe('a workbook with subtotals, changed step by step', () => {
  it.each([1, 2, 3])('shows what recalculating everything shows (seed %i)', (seed) => {
    const rand = seededRandom(seed);
    const ROWS = 40;
    const doc = RsfDocument.empty('t.rsf', ROWS, 4);
    const sheet = doc.sheets[0];
    const total = doc.createWorksheet('Total', 6, 3);
    doc.insertSheetAt(1, total);
    const row = (): number => Math.floor(rand() * ROWS);
    const number = (): number => pick(rand, [1, 2, 3, 9, 101, 103, 109]);
    const range = (col: string): string => `${col}${row() + 1}:${col}${row() + 1}`;
    for (let r = 0; r < ROWS; r++) {
      doc.setCell(r, 0, pick(rand, ['a', 'b', 'c']));
      doc.setCell(r, 1, String(row()));
      doc.setCell(r, 2, `=SUBTOTAL(103,A$1:A${r + 1})`);
      doc.setCell(r, 3, r % 7 === 0 ? `=AGGREGATE(9,${r % 8},B$1:B${r + 1})` : `=B${r + 1}*2`);
    }
    const steps: Array<() => void> = [
      () => doc.setCell(row(), 1, pick(rand, ['1', '2.5', 'x', '', `=SUBTOTAL(${number()},${range('D')})`])),
      () => doc.setCell(row(), 0, pick(rand, ['a', 'b', 'c', ''])),
      () =>
        doc.setCellOn(
          total.id,
          Math.floor(rand() * 6),
          Math.floor(rand() * 3),
          `=SUBTOTAL(${number()},${sheet.name}!${range(pick(rand, ['B', 'C', 'D']))})`,
        ),
      () => {
        const from = row();
        doc.setHiddenLinesOn(sheet.id, 'row', rand() < 0.3 ? [] : [{ from, to: from + 3 }]);
      },
      () =>
        doc.setFilterStateOn(
          sheet.id,
          rand() < 0.3 ? null : keeping([pick(rand, ['a', 'b', 'c'])], row(), ROWS - 1, 3),
        ),
    ];
    for (let i = 0; i < 120; i++) {
      pick(rand, steps)();
      const kept = workbookValues(doc);
      doc.recalculate();
      expect(kept).toEqual(workbookValues(doc));
    }
  });
});
