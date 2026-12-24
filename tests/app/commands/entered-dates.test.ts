// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Dates and times entered into cells (`entered-format.ts`): the format a cell
 * gets from what is typed, pasted or filled into it, which makes the text a
 * number for formulas, and the format of a formula whose result is a date.
 */
import { describe, expect, it } from 'vitest';
import type { NumberFormat } from '../../../src/core/workbook/cell/style';
import { openRsfSheet } from '../../support/command-sheet';
import { place } from '../../support/xlsx-edits';

const blank = (rows: number, cols: number): string[][] =>
  Array.from({ length: rows }, () => Array.from({ length: cols }, () => ''));

function sheet(values: string[][] = blank(12, 6)) {
  const { state, commands, tab, doc } = openRsfSheet(values);
  return {
    ...{ state, commands, tab, doc },
    type: async (cells: Record<string, string>) => {
      for (const [cell, input] of Object.entries(cells)) {
        await commands.commitCellEdit(tab, ...place(cell), input);
      }
    },
    shown: (cell: string) => doc.getDisplayValue(...place(cell)),
    input: (cell: string) => doc.getValue(...place(cell)),
    code: (cell: string) => doc.getStyle(...place(cell))?.numberFormat?.dateFormat,
    look: (cell: string, numberFormat: NumberFormat | null) => {
      const [row, col] = place(cell);
      state.setSelection(tab, { row, col });
      const before = doc.getStyle(row, col);
      const after = numberFormat && { ...before, numberFormat };
      state.pushEntry(tab, {
        label: 'history.setNumberFormat',
        ops: [{ type: 'styles', changes: [{ row, col, before, after }] }],
      });
    },
  };
}

const dates = (dateFormat: string): NumberFormat => ({
  kind: 'number',
  decimals: 0,
  thousands: false,
  dateFormat,
});

describe('dates and times typed into cells', () => {
  it.each([
    ['2026-12-24', 'yyyy-mm-dd'],
    ['2026/12/24', 'yyyy/m/d'],
    ['2026/1/5', 'yyyy/m/d'],
    ['2026/01/05', 'yyyy/mm/dd'],
    ['2026年1月5日', 'yyyy年m月d日'],
    ['2026年01月05日', 'yyyy年mm月dd日'],
    ['令和8年12月24日', 'ggge年m月d日'],
    ['24-Dec-2026', 'd-mmm-yyyy'],
    ['Dec 24, 2026', 'mmm d, yyyy'],
    ['December 24, 2026', 'mmmm d, yyyy'],
    ['2026-12-24 10:30', 'yyyy-mm-dd h:mm'],
    ['2026/1/5 09:30:15', 'yyyy/m/d hh:mm:ss'],
    ['10:30', 'h:mm'],
    ['09:30', 'hh:mm'],
    ['0:05:09', 'h:mm:ss'],
    ['27:30', '[h]:mm'],
    ['2000:00', '[h]:mm'],
    ['3:05 PM', 'h:mm AM/PM'],
    ['3:05 pm', 'h:mm AM/PM'],
    ['10時05分', 'h時mm分'],
  ])('shows %s as it was typed, with the format %s', async (text, code) => {
    const { type, shown, input, code: codeOf, doc } = sheet();
    await type({ A1: text });
    expect(codeOf('A1')).toBe(code);
    expect(shown('A1')).toBe(text.toUpperCase().endsWith('PM') ? text.toUpperCase() : text);
    expect(input('A1')).toBe(text);
    expect(doc.evaluateCell(0, 0)).toMatchObject({ type: 'number', written: text });
  });

  it.each([
    ...[
      '2026-12',
      '12/24/26',
      '1/2/26',
      '2026/1/05',
      '2026-02-30',
      '25:61',
      '3:1',
      '1900-01-15',
      '1850-01-01',
    ],
    ...['2026-12-24T10:30:00Z', 'Version 2026-12-24', 'R8.12.24', 'abc', '令和', '2026年12月24日(木)'],
  ])('leaves %s the text it is', async (text) => {
    const { type, code, shown, doc } = sheet();
    await type({ A1: text });
    expect(code('A1')).toBeUndefined();
    expect(shown('A1')).toBe(text);
    expect(doc.evaluateCell(0, 0)).toEqual({ type: 'string', value: text });
  });

  it('counts them in sums, comparisons and lookups', async () => {
    const { type, shown } = sheet();
    await type({ A1: '2026-12-24', A2: '2026-12-31', A3: '2026-12-26', B1: '8:30', B2: '9:45', B3: '10:15' });
    await type({ C1: '=MAX(A1:A3)', C2: '=MIN(A1:A3)', C3: '=COUNT(A1:B3)', C4: '=SUM(B1:B3)' });
    await type({
      C5: '=A2-A1',
      C6: '=COUNTIF(A1:A3,">=2026-12-26")',
      C7: '=MATCH(DATE(2026,12,26),A1:A3,0)',
    });
    await type({ C8: '=AND(ISNUMBER(A1),A1<A2)', C9: '=A1*1', C10: '=B1*24' });
    expect(['C1', 'C2', 'C3', 'C4'].map(shown)).toEqual(['2026-12-31', '2026-12-24', '6', '28:30']);
    expect(['C5', 'C6', 'C7', 'C8', 'C9', 'C10'].map(shown)).toEqual(['7', '2', '3', 'TRUE', '46380', '8.5']);
  });

  it('is one step to undo, with the format', async () => {
    const { type, state, tab, code, input, shown } = sheet([['x', '=COUNT(A1)']]);
    await type({ A1: '2026-12-24' });
    expect([shown('B1'), tab.history.latest?.label]).toEqual(['1', 'history.editCell']);
    state.undo(tab);
    expect([input('A1'), code('A1'), shown('B1')]).toEqual(['x', undefined, '0']);
    state.redo(tab);
    expect([input('A1'), code('A1'), shown('B1')]).toEqual(['2026-12-24', 'yyyy-mm-dd', '1']);
  });

  it('keeps the format a cell has, except one of dates that cannot show what is typed', async () => {
    const { type, look, code, shown } = sheet();
    look('A1', dates('yyyy年m月d日'));
    look('A2', dates('yyyy-mm-dd'));
    look('A3', dates('h:mm'));
    look('A4', { kind: 'number', decimals: 2, thousands: true });
    look('A5', { kind: 'number', decimals: 0, thousands: false, code: '@' });
    await type({ A1: '2026-12-24', A2: '10:30', A3: '2026-12-24', A4: '2026-12-24', A5: '10:30' });
    expect(['A1', 'A2', 'A3', 'A4', 'A5'].map(shown)).toEqual([
      ...['2026年12月24日', '10:30', '2026-12-24', '2026-12-24', '10:30'],
    ]);
    expect(['A1', 'A2', 'A3', 'A4', 'A5'].map(code)).toEqual([
      ...['yyyy年m月d日', 'h:mm', 'yyyy-mm-dd', undefined, undefined],
    ]);
    // A number typed over a date is a date too, as it is wherever the format says so.
    await type({ A1: '46381' });
    expect(shown('A1')).toBe('2026年12月25日');
  });

  it('leaves the names of a table’s columns text', async () => {
    const { type, state, tab, code } = sheet([
      ['a', 'b'],
      ['1', '2'],
    ]);
    const table = { top: 0, left: 0, bottom: 1, right: 1, header: true, totals: false, look: null };
    const parts = { rowBands: true, columnBands: false, firstColumn: false, lastColumn: false };
    state.pushEntry(tab, {
      label: 'history.editCell',
      ops: [{ type: 'tables', before: [], after: [{ ...table, ...parts }] }],
    });
    await type({ A1: '2026-12-24', A2: '2026-12-24', B1: '=TODAY()' });
    expect(['A1', 'A2', 'B1'].map(code)).toEqual([undefined, 'yyyy-mm-dd', undefined]);
  });
});

describe('dates pasted and filled', () => {
  it('formats the dates and the formulas of a pasted block in one step', async () => {
    const { commands, state, tab, code, shown } = sheet();
    state.setSelection(tab, { row: 0, col: 0 });
    const block = [
      ['2026/12/24', '=A1+7', '=B1+7'],
      ['2026/12/25', '=A2+7', 'note'],
    ];
    expect(await commands.applyPaste(tab, block, null)).toBe(true);
    expect(['A1', 'B1', 'C1', 'A2', 'B2', 'C2'].map(shown)).toEqual([
      ...['2026/12/24', '2026/12/31', '2027/1/7', '2026/12/25', '2027/1/1', 'note'],
    ]);
    state.undo(tab);
    expect(['A1', 'B1', 'C1'].map(code)).toEqual([undefined, undefined, undefined]);
  });

  it('formats what a fill writes, by the row each formula is in', async () => {
    const { commands, type, tab, shown } = sheet();
    await type({ A1: '2026-12-24', B1: '=A1+1' });
    const range = (bottom: number, right: number) => ({ top: 0, left: 0, bottom, right });
    await commands.applyFill(tab, range(0, 1), range(2, 1));
    expect(['A3', 'B3'].map(shown)).toEqual(['2026-12-24', '2026-12-25']);
  });

  it('does not format the formulas an insertion only moves', async () => {
    const { commands, type, look, state, tab, code, input } = sheet();
    await type({ A3: '2026-12-24', B3: '=A3+1' });
    look('B3', null);
    state.setSelection(tab, { row: 0, col: 0 });
    state.insertCopiedCells(tab, { row: 0, col: 0 }, { matrix: [['2026-12-01']], origin: null }, 'down');
    expect([input('B4'), code('B4'), code('A1')]).toEqual(['=A4+1', undefined, 'yyyy-mm-dd']);
    expect(commands).toBeDefined();
  });
});

describe('formulas whose result is a date or a time', () => {
  it.each([
    ['=TODAY()', 'yyyy-mm-dd'],
    ['=NOW()', 'yyyy-mm-dd hh:mm'],
    ['=DATE(2026,12,24)', 'yyyy-mm-dd'],
    ['=TIME(10,30,0)', 'h:mm'],
    ['=TIME(10,30,15)', 'h:mm:ss'],
    ['=EDATE(A1,1)', 'yyyy/m/d'],
    ['=EOMONTH(TODAY(),0)', 'yyyy-mm-dd'],
    ['=WORKDAY(A4,5)', 'yyyy-mm-dd'],
    ['=A1', 'yyyy/m/d'],
    ['=$A$1+7', 'yyyy/m/d'],
    ['=7+A1', 'yyyy/m/d'],
    ['=A1-1', 'yyyy/m/d'],
    ['=A1+B1', 'yyyy/m/d h:mm'],
    ['=B2-B1', 'h:mm'],
    ['=SUM(B1:B2)', '[h]:mm'],
    ['=SUBTOTAL(9,B1:B2)', '[h]:mm'],
    ['=SUBTOTAL(104,A1:A2)', 'yyyy/m/d'],
    ['=MAX(A1:A3)', 'yyyy/m/d'],
    ['=MAX(A:A)', 'yyyy/m/d'],
    ['=MAX(C1,A1)', 'yyyy/m/d'],
    ['=SMALL(A1:A2,1)', 'yyyy/m/d'],
    ['=AVERAGE(B1:B2)', 'h:mm'],
    ['=IF(C1="","",A1+7)', 'yyyy/m/d'],
    ['=IFERROR(A1,TODAY())', 'yyyy/m/d'],
    ['=CHOOSE(1,A1,A2)', 'yyyy/m/d'],
  ])('gives %s the format %s', async (formula, expected) => {
    const { type, code } = sheet();
    await type({ A1: '2026/12/24', A2: '2026/12/25', A4: '2026-12-24 10:30', B1: '10:30', B2: '11:15' });
    await type({ D8: formula });
    expect(code('D8')).toBe(expected);
  });

  it.each([
    ...[
      '=A2-A1',
      '=A1*1',
      '=B1*24',
      '=-A1',
      '=YEAR(A1)',
      '=TEXT(A1,"yyyy")',
      '=A1&""',
      '=SUM(A1:A2)',
      '=A1>A2',
    ],
    ...['=COUNT(A1:A2)', '=IF(C1="",0,A1)', '=IF(A1>A2,"a","b")', '=C1', '=C1+1', '=SUM(C1:C5)', '=A1:A2'],
    ...['=SORT(A1:A2)', '=A1:A2+7', '=NOSUCH(A1)', '=1+', '="2026-12-24"'],
  ])('gives %s none', async (formula) => {
    const { type, doc } = sheet();
    await type({ A1: '2026/12/24', A2: '2026/12/25', B1: '10:30' });
    await type({ D8: formula });
    expect(doc.getStyle(7, 3)?.numberFormat).toBeUndefined();
  });

  it('shows dates it only passes on as they were typed, where no format says otherwise', async () => {
    const { type, shown, doc } = sheet();
    await type({ A1: '2026/12/25', A2: '2026/12/24', B1: '=SORT(A1:A2)', C1: '=INDEX(A1:A2,2)' });
    expect(['B1', 'B2', 'C1'].map(shown)).toEqual(['2026/12/24', '2026/12/25', '2026/12/24']);
    expect(doc.evaluateCell(1, 1)).toMatchObject({ type: 'number', value: 46381 });
  });
});

describe('formats of dates put on cells and taken off', () => {
  it('makes text a date, and what reads it follows', async () => {
    const { look, shown, doc } = sheet([['2026-12-24 10:30', '=COUNT(A1)', '=A1&""', '=MAX(A1)']]);
    expect(['A1', 'B1', 'C1', 'D1'].map(shown)).toEqual(['2026-12-24 10:30', '0', '2026-12-24 10:30', '0']);
    look('A1', dates('yyyy/mm/dd'));
    expect(['A1', 'B1', 'C1', 'D1'].map(shown)).toEqual(['2026/12/24', '1', '46380.4375', '46380.4375']);
    look('A1', null);
    expect(['A1', 'B1', 'C1', 'D1'].map(shown)).toEqual(['2026-12-24 10:30', '0', '2026-12-24 10:30', '0']);
    expect(doc.getValue(0, 0)).toBe('2026-12-24 10:30');
  });

  it('exports and copies the text that was typed', async () => {
    const { type, doc } = sheet([['', '']]);
    await type({ A1: '2026-12-24', B1: '=A1' });
    expect(doc.exportSheetCsv(doc.activeSheetId)).toBe('2026-12-24,2026-12-24\n');
  });
});
