// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Tables that take in what is typed, pasted or filled right below them, and what goes along. */
import { beforeEach, describe, expect, it } from 'vitest';
import type { CellStyle, NumberFormat } from '../../../src/core/workbook/cell/style';
import type { Operation } from '../../../src/core/workbook/history';
import { parsePrintArea, printAreaToText } from '../../../src/core/workbook/print-area';
import type { SheetTable } from '../../../src/core/workbook/sheet/tables';
import { openRsfSheet } from '../../support/command-sheet';
import { chartObject } from '../../support/sheet-charts';
import { place } from '../../support/xlsx-edits';

const YEN: NumberFormat = { kind: 'currency', decimals: 0, thousands: true, currencySymbol: '¥' };
const PERCENT: NumberFormat = { kind: 'percent', decimals: 0, thousands: false };

const area = (text: string) => parsePrintArea(text)!;
const table = (range: string, more: Partial<SheetTable> = {}): SheetTable => ({
  ...area(range),
  ...{ header: true, totals: false, rowBands: true, columnBands: false },
  ...{ firstColumn: false, lastColumn: false, look: null },
  ...more,
});

const VALUES = [
  ['Item', 'Price', 'Count', 'Sum', '', '=SUM(B2:B3)'],
  ['a', '100', '1', '=B2*C2', '', '=SUM($B$2:$B$3)'],
  ['b', '200', '2', '=B3*C3', '', '=COUNTA(A1:A3)'],
  ['', '', '', '', '', '=SUM(B2:B4)'],
  ['', '', '', '', '', ''],
  ['', '', '', '', '', ''],
  ['', '', '', '', '', ''],
];

function open(own: SheetTable[] = [table('A1:D3')], values = VALUES) {
  const sheet = openRsfSheet(values.map((row) => [...row]));
  const { state, commands, tab, doc } = sheet;
  const push = (...ops: Operation[]): boolean => state.pushEntry(tab, { label: 'history.setLink', ops });
  push({ type: 'tables', before: [], after: own });
  return {
    ...sheet,
    push,
    type: (cell: string, text: string) => commands.commitCellEdit(tab, ...place(cell), text),
    input: (cell: string) => doc.getValue(...place(cell)),
    shown: (cell: string) => doc.getDisplayValue(...place(cell)),
    style: (cell: string) => doc.getStyle(...place(cell)),
    look: (cell: string, after: CellStyle) => {
      const [row, col] = place(cell);
      push({ type: 'styles', changes: [{ row, col, before: doc.getStyle(row, col), after }] });
    },
    select: (from: string, to = from) => {
      const [[row, col], [toRow, toCol]] = [place(from), place(to)];
      state.setSelection(tab, { row, col }, { row: toRow, col: toCol });
    },
    tables: () => doc.activeSheet.tables.map((one) => printAreaToText(one)),
    undo: () => state.undo(tab),
  };
}

beforeEach(() => localStorage.clear());

describe('typing right below a table', () => {
  it('makes it longer once editing starts, in a file that opened protected', async () => {
    for (const enter of ['type', 'paste'] as const) {
      const s = open();
      const { state, commands, tab } = s;
      s.select('B4');
      let start = (): void => {};
      state.warnBlocked = (_tab, _scope, retry) => {
        start = retry;
      };
      state.setReadOnly(tab, true);
      const isDone =
        enter === 'type' ? await s.type('B4', '300') : await commands.applyPaste(tab, [['300']], null);
      expect([isDone, s.input('B4'), s.tables()]).toEqual([false, '', ['A1:D3']]);
      state.setReadOnly(tab, false);
      start();
      await Promise.resolve();
      expect([s.input('B4'), s.input('D4'), s.tables()]).toEqual(['300', '=B4*C4', ['A1:D4']]);
    }
  });

  it('makes it longer, with its formulas, and what counts all of its rows counts the new one', async () => {
    const s = open();
    await s.type('B4', '300');
    expect(s.tables()).toEqual(['A1:D4']);
    expect(s.input('D4')).toBe('=B4*C4');
    expect(['F1', 'F2', 'F3', 'F4'].map(s.input)).toEqual([
      '=SUM(B2:B4)',
      '=SUM($B$2:$B$4)',
      '=COUNTA(A1:A4)',
      '=SUM(B2:B4)',
    ]);
    expect(s.shown('F1')).toBe('600');
    await s.type('A4', 'c');
    await s.type('A5', 'd');
    expect(s.tables()).toEqual(['A1:D5']);
    expect(s.input('F1')).toBe('=SUM(B2:B5)');
  });

  it('is a step of its own to undo, which leaves the text', async () => {
    const s = open();
    await s.type('A4', 'Note');
    s.undo();
    expect([s.tables(), s.input('A4'), s.input('D4'), s.input('F1')]).toEqual([
      ['A1:D3'],
      'Note',
      '',
      '=SUM(B2:B3)',
    ]);
    s.undo();
    expect(s.input('A4')).toBe('');
    s.state.redo(s.tab);
    s.state.redo(s.tab);
    expect([s.tables(), s.input('D4')]).toEqual([['A1:D4'], '=B4*C4']);
  });

  it('gives the row the look of the last one, and reads what is typed by it', async () => {
    const s = open();
    s.look('B3', { numberFormat: YEN, bold: true });
    s.look('C3', { numberFormat: PERCENT });
    await s.type('B4', '1,500');
    expect([s.shown('B4'), s.style('B4')]).toEqual(['¥1,500', { numberFormat: YEN, bold: true }]);
    await s.type('C5', '12');
    expect([s.input('C5'), s.shown('C5')]).toEqual(['0.12', '12%']);
    await s.type('B6', '2026/12/29');
    expect(s.style('B6')).toMatchObject({ bold: true });
  });

  it.each([
    ['a formula', 'A4', '=1+1'],
    ['a row further down', 'A5', 'x'],
    ['a cell beside it', 'E4', 'x'],
  ])('leaves it as it is for %s', async (_, cell, text) => {
    const s = open();
    await s.type(cell, text);
    expect(s.tables()).toEqual(['A1:D3']);
  });

  it('leaves it as it is when the row has something, it has totals, or the worksheet is locked or sorted', async () => {
    const taken = open();
    taken.push({ type: 'cells', changes: [{ row: 3, col: 2, before: '', after: 'x' }] });
    await taken.type('A4', 'y');
    expect(taken.tables()).toEqual(['A1:D3']);
    const totals = open([table('A1:D3', { totals: true })]);
    await totals.type('A4', 'y');
    expect(totals.tables()).toEqual(['A1:D3']);
    const beside = open([table('A1:B3'), table('A4:B5', { header: false })]);
    await beside.type('A4', 'y');
    expect(beside.tables()).toEqual(['A1:B3', 'A4:B5']);
    const locked = open();
    locked.look('A4', { unlocked: true });
    locked.state.setSheetLocked(locked.tab, locked.doc.activeSheetId, true);
    await locked.type('A4', 'y');
    expect([locked.input('A4'), locked.tables()]).toEqual(['y', ['A1:D3']]);
    const sorted = open();
    const keys = [{ col: 0, ascending: true }];
    sorted.doc.activeSheet.sort = { ...area('A1:D3'), headerRow: true, keys };
    await sorted.type('A4', 'y');
    expect([sorted.input('A4'), sorted.tables()]).toEqual(['y', ['A1:D3']]);
  });

  it('keeps a running total one, and other references as they are', async () => {
    const s = open(undefined, [
      ['Item', 'Price', 'So far', 'Share', '', '=SUM(B2:B9)'],
      ['a', '100', '=SUM(B$2:B2)', '=B2/SUM(B$2:B$3)', '', '=B3'],
      ['b', '200', '=SUM(B$2:B3)', '=B3/SUM(B$2:B$3)', '', '=SUM(B3:B3)'],
      ...VALUES.slice(3, 6).map((row) => row.map(() => '')),
    ]);
    await s.type('B4', '300');
    expect(['C3', 'C4', 'D2', 'D4', 'F1', 'F2', 'F3'].map(s.input)).toEqual([
      '=SUM(B$2:B3)',
      '=SUM(B$2:B4)',
      '=B2/SUM(B$2:B$4)',
      '=B4/SUM(B$2:B$4)',
      ...['=SUM(B2:B9)', '=B3', '=SUM(B3:B3)'],
    ]);
  });

  it('takes along names, charts, rules, the filter and formulas elsewhere', async () => {
    const s = open();
    const { doc, state, tab } = s;
    const sheet = doc.activeSheet;
    const source = { sheetId: sheet.id, ...area('A1:B3') };
    const chart = chartObject({ type: 'bar', source, seriesInRows: false, header: true } as never);
    const sum = { kind: 'formula', formula: '=B2>SUM($B$2:$B$3)/2', style: { bold: true } } as const;
    s.push(
      { type: 'names', before: [], after: [{ name: 'Prices', sheetId: null, formula: '=Sheet1!$B$2:$B$3' }] },
      { type: 'filter', before: null, after: { ...area('A1:D3'), headerRow: true, columns: [] } },
      { type: 'conditionalFormats', before: [], after: [{ ...area('B2:B3'), rule: sum }] },
      {
        type: 'validations',
        before: [],
        after: [
          { ...area('C2:C3'), rule: { kind: 'number' } },
          { ...area('A2:A2'), rule: { kind: 'any' } },
        ],
      },
      { type: 'objects', before: [], after: [chart] },
    );
    const other = state.addSheet(tab, 'Other')!;
    state.editCell(tab, 0, 0, '=SUM(Sheet1!B2:B3)+SUM(B2:B3)');
    state.setActiveSheet(tab, sheet.id);
    await s.type('B4', '300');
    expect(s.tables()).toEqual(['A1:D4']);
    expect(other.getValue(0, 0)).toBe('=SUM(Sheet1!B2:B4)+SUM(B2:B3)');
    expect(doc.names.list[0].formula).toBe('=Sheet1!$B$2:$B$4');
    expect(printAreaToText(sheet.filter!)).toBe('A1:D4');
    expect(sheet.conditionalFormats.map((own) => [printAreaToText(own), own.rule])).toEqual([
      ['B2:B4', { ...sum, formula: '=B2>SUM($B$2:$B$4)/2' }],
    ]);
    expect(sheet.validations.map((own) => printAreaToText(own))).toEqual(['C2:C4', 'A2:A2']);
    expect(sheet.objects[0].chart!.source).toEqual({ ...source, bottom: 3 });
    s.undo();
    expect([other.getValue(0, 0), doc.names.list[0].formula, sheet.objects[0].chart!.source]).toEqual([
      '=SUM(Sheet1!B2:B3)+SUM(B2:B3)',
      '=Sheet1!$B$2:$B$3',
      source,
    ]);
  });
});

describe('pasting and filling below a table', () => {
  it('takes in all rows of the block, and none when it is wider than the table', async () => {
    const s = open();
    s.select('A4');
    await s.commands.applyPaste(
      s.tab,
      [
        ['c', '300', '3'],
        ['d', '400', '4'],
      ],
      null,
    );
    expect([s.tables(), s.input('D5'), s.input('F1')]).toEqual([['A1:D5'], '=B5*C5', '=SUM(B2:B5)']);
    const wide = open();
    wide.select('A4');
    await wide.commands.applyPaste(wide.tab, [['c', '300', '3', '4', '5']], null);
    expect(wide.tables()).toEqual(['A1:D3']);
  });

  it('takes in what the fill handle continues', async () => {
    const s = open();
    await s.commands.applyFill(s.tab, area('A2:D3'), area('A2:D5'));
    expect([s.tables(), s.input('D5'), s.input('F2')]).toEqual([['A1:D5'], '=B5*C5', '=SUM($B$2:$B$5)']);
  });
});
