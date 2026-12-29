// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Text that is a number, a short date or a truth value when it is typed or
 * pasted into a spreadsheet (`core/workbook/entered-input.ts`), and the
 * number formats that go along when cells are copied, filled or moved.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { CellStyle, NumberFormat } from '../../../src/core/workbook/cell/style';
import { setLocale } from '../../../src/app/i18n';
import { textToEdit } from '../../../src/app/state/entered';
import { openRsfSheet } from '../../support/command-sheet';
import { place } from '../../support/xlsx-edits';

const YEAR = new Date().getFullYear();
const blank = (rows: number, cols: number): string[][] =>
  Array.from({ length: rows }, () => Array.from({ length: cols }, () => ''));

const PERCENT: NumberFormat = { kind: 'percent', decimals: 0, thousands: false };
const PLAIN: NumberFormat = { kind: 'number', decimals: 2, thousands: false };
const YEN: NumberFormat = { kind: 'currency', decimals: 0, thousands: true, currencySymbol: '¥' };
const DATE: NumberFormat = { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy-mm-dd' };
const TEXT: NumberFormat = { kind: 'number', decimals: 0, thousands: false, code: '@' };

function sheet(values: string[][] = blank(10, 6)) {
  const { state, commands, tab, doc } = openRsfSheet(values);
  return {
    ...{ state, commands, tab, doc },
    type: (cell: string, text: string) => commands.commitCellEdit(tab, ...place(cell), text),
    shown: (cell: string) => doc.getDisplayValue(...place(cell)),
    input: (cell: string) => doc.getValue(...place(cell)),
    format: (cell: string) => doc.getStyle(...place(cell))?.numberFormat,
    edited: (cell: string) => textToEdit(doc, ...place(cell)),
    look: (cell: string, after: CellStyle) => {
      const [row, col] = place(cell);
      const changes = [{ row, col, before: doc.getStyle(row, col), after }];
      state.pushEntry(tab, { label: 'history.setNumberFormat', ops: [{ type: 'styles', changes }] });
    },
    select: (from: string, to = from) => {
      const [[row, col], [toRow, toCol]] = [place(from), place(to)];
      state.setSelection(tab, { row, col }, { row: toRow, col: toCol });
    },
  };
}

describe('numbers as people write them', () => {
  it.each([
    ['1,234', '1234'],
    ['-1,234,567.50', '-1234567.5'],
    ['12%', '0.12'],
    ['12.3%', '0.123'],
    ['-0.5%', '-0.005'],
    ['1,200%', '12'],
    ['¥1,000', '1000'],
    ['-¥1,000', '-1000'],
    ['$5', '5'],
    ['$1234.50', '1234.5'],
    ['€0.99', '0.99'],
    ['¥0', '0'],
  ])('%s is a number that looks as typed', async (text, input) => {
    const s = sheet();
    await s.type('A1', text);
    expect([s.input('A1'), s.shown('A1')]).toEqual([input, text]);
    await s.type('B1', '=SUM(A1:A1)');
    expect(s.shown('B1')).toBe(input);
  });

  it.each([
    ['１２３', '123', '123'],
    ['１，２３４', '1234', '1,234'],
    ['￥１，０００', '1000', '¥1,000'],
    ['５％', '0.05', '5%'],
    ['(1,234)', '-1234', '-1,234'],
    ['$-5', '-5', '-$5'],
    [' 1,234 ', '1234', '1,234'],
    ['¥ 1,234', '1234', '¥1,234'],
    ['- $ 5', '-5', '-$5'],
    ['€ 0.5', '0.5', '€0.5'],
  ])('%s is shown in the usual way', async (text, input, shown) => {
    const s = sheet();
    await s.type('A1', text);
    expect([s.input('A1'), s.shown('A1')]).toEqual([input, shown]);
  });

  it.each([
    ...['1,23', '12,345,6', '1,234円', '%', '¥', '$', '1.2.3', '5%%', '¥5%', '1 234', '+-5', '(1)', '(5%)'],
    ...['1-2', '3-4-5', '１－２', '03-1234-5678', '1,000-2,000', 'A1,234', 'x', 'true story'],
  ])('%s stays text', async (text) => {
    const s = sheet();
    await s.type('A1', text);
    expect([s.input('A1'), s.shown('A1'), s.format('A1')]).toEqual([text, text, undefined]);
  });

  it('keeps every digit of a long number', async () => {
    const s = sheet();
    await s.type('A1', '¥9,007,199,254,740,991');
    expect(s.input('A1')).toBe('9007199254740991');
    await s.type('A2', '0.123456789%');
    expect(s.input('A2')).toBe('0.00123456789');
  });

  it('is one step to undo', async () => {
    const s = sheet();
    await s.type('A1', '12%');
    s.state.undo(s.tab);
    expect([s.input('A1'), s.format('A1')]).toEqual(['', undefined]);
    s.state.redo(s.tab);
    expect(s.shown('A1')).toBe('12%');
  });

  it('goes by the number format a cell has', async () => {
    const s = sheet();
    for (const [cell, numberFormat, text, shown] of [
      ['A1', YEN, '1,234', '¥1,234'],
      ['A2', PLAIN, '1,234', '1234.00'],
      ['A3', PLAIN, '¥1,234', '¥1,234'],
      ['A4', PLAIN, '12%', '12%'],
      ['A5', PERCENT, '12.4%', '12%'],
      ['A6', YEN, '$5', '¥5'],
    ] as const) {
      s.look(cell, { numberFormat });
      await s.type(cell, text);
      expect([cell, s.shown(cell)]).toEqual([cell, shown]);
    }
  });

  it('keeps the rest of the look of a cell', async () => {
    const s = sheet();
    s.look('A1', { bold: true, backgroundColor: '#ffff00' });
    await s.type('A1', '12%');
    expect(s.doc.getStyle(0, 0)).toEqual({ bold: true, backgroundColor: '#ffff00', numberFormat: PERCENT });
  });
});

describe('a cell of percentages', () => {
  it.each([
    ['12', '0.12', '12%'],
    ['-5', '-0.05', '-5%'],
    ['0.12', '0.12', '12%'],
    ['12%', '0.12', '12%'],
    ['1', '0.01', '1%'],
    ['0', '0', '0%'],
  ])('takes %s as %s', async (text, input, shown) => {
    const s = sheet();
    s.look('A1', { numberFormat: PERCENT });
    await s.type('A1', text);
    expect([s.input('A1'), s.shown('A1')]).toEqual([input, shown]);
  });

  it('is edited as the percentage it shows', async () => {
    const s = sheet();
    await s.type('A1', '150%');
    expect(s.edited('A1')).toBe('150%');
    await s.type('A1', '7.5%');
    expect([s.edited('A1'), s.input('A1')]).toEqual(['7.5%', '0.075']);
    s.look('A2', { numberFormat: PERCENT });
    expect(s.edited('A2')).toBe('');
    await s.type('A2', '=1/2');
    expect(s.edited('A2')).toBe('=1/2');
    await s.type('A3', '0.5');
    expect(s.edited('A3')).toBe('0.5');
  });

  it('does not change when its editor is closed as it was opened', async () => {
    const s = sheet([['0.12', '1,234', '12/24', 'true']]);
    s.look('A1', { numberFormat: PERCENT });
    for (const cell of ['A1', 'B1', 'C1', 'D1']) {
      expect(await s.type(cell, s.edited(cell))).toBe(false);
    }
    expect(['A1', 'B1', 'C1', 'D1'].map(s.input)).toEqual(['0.12', '1,234', '12/24', 'true']);
  });
});

describe('a day without its year', () => {
  it.each([
    ['12/24', `${YEAR}/12/24`, '12/24'],
    ['1/5', `${YEAR}/1/5`, '1/5'],
    ['01/05', `${YEAR}/01/05`, '01/05'],
    ['12月24日', `${YEAR}/12/24`, '12月24日'],
    ['１２／２４', `${YEAR}/12/24`, '12/24'],
    ['12/24 10:30', `${YEAR}/12/24 10:30`, '12/24 10:30'],
  ])('%s is a day of this year', async (text, input, shown) => {
    const s = sheet();
    await s.type('A1', text);
    expect([s.input('A1'), s.shown('A1')]).toEqual([input, shown]);
    await s.type('B1', '=YEAR(A1)');
    await s.type('C1', '=MAX(A1:A1)=A1');
    expect([s.shown('B1'), s.shown('C1')]).toEqual([String(YEAR), 'TRUE']);
  });

  it.each(['13/1', '2/30', '24/12', '0/5', '26/12/24', '12/', '13月1日', '12/24 25:99', '31-Feb', 'Dec 4.5'])(
    '%s is no day, and stays text',
    async (text) => {
      const s = sheet();
      await s.type('A1', text);
      expect([s.input('A1'), s.shown('A1'), s.format('A1')]).toEqual([text, text, undefined]);
    },
  );

  it.each([
    ['4-Dec', '4-Dec', `4-Dec-${YEAR + 1}`],
    ['4-december', '4-December', `4-December-${YEAR + 1}`],
    ['4 Dec', '4 Dec', `4 Dec ${YEAR + 1}`],
    ['Dec 4', 'Dec 4', `Dec 4, ${YEAR + 1}`],
    ['DECEMBER 4', 'December 4', `December 4, ${YEAR + 1}`],
  ])('%s has the name of its month', async (text, shown, inNextYear) => {
    const s = sheet();
    await s.type('A1', text);
    expect([s.input('A1'), s.shown('A1')]).toEqual([`${YEAR}/12/4`, shown]);
    await s.commands.commitCellEdit(s.tab, 1, 0, text, null, YEAR + 1);
    expect([s.input('A2'), s.shown('A2')]).toEqual([`${YEAR + 1}/12/4`, inNextYear]);
  });

  it('takes the format of a cell of dates, and leaves a cell of numbers alone', async () => {
    const s = sheet();
    s.look('A1', { numberFormat: DATE });
    await s.type('A1', '12/24');
    expect(s.shown('A1')).toBe(`${YEAR}-12-24`);
    s.look('A2', { numberFormat: PLAIN });
    await s.type('A2', '12/24');
    expect([s.input('A2'), s.shown('A2')]).toEqual(['12/24', '12/24']);
  });

  it('counts a month of a year as its first day', async () => {
    const s = sheet();
    await s.type('A1', '2026/12');
    await s.type('A2', '2026年12月');
    await s.type('B1', '=MAX(A1:A2)=DATE(2026,12,1)');
    expect([s.shown('A1'), s.shown('A2'), s.shown('B1')]).toEqual(['2026/12', '2026年12月', 'TRUE']);
    await s.type('A3', '2026-12');
    expect(s.format('A3')).toBeUndefined();
  });
});

describe('a day of numbers with its year', () => {
  afterEach(() => setLocale('en'));

  it.each([
    ['26/12/29', '2026/12/29', '2026/12/29'],
    ['26/1/5', '2026/1/5', '2026/1/5'],
    ['49/01/05', '2049/01/05', '2049/1/5'],
    ['50/1/5', '1950/1/5', '1950/1/5'],
    ['２６／１２／２９', '2026/12/29', '2026/12/29'],
    ['26/12/29 10:30', '2026/12/29 10:30', '2026/12/29 10:30'],
  ])('%s has the year first in Japanese', async (text, input, shown) => {
    setLocale('ja');
    const s = sheet();
    await s.type('A1', text);
    expect([s.input('A1'), s.shown('A1')]).toEqual([input, shown]);
    await s.type('B1', '=YEAR(A1)');
    expect(s.shown('B1')).toBe(input.slice(0, 4));
  });

  it.each(['12/29/26', '26/13/1', '26/2/30', '6/12/29', '26-12-29', '26/12/29 25:99', '12/29/2026'])(
    '%s is no day in Japanese',
    async (text) => {
      setLocale('ja');
      const s = sheet();
      await s.type('A1', text);
      expect([s.input('A1'), s.format('A1')]).toEqual([text, undefined]);
    },
  );

  it.each([
    ['12/29/26', '2026/12/29', '12/29/2026'],
    ['1/5/2026', '2026/1/5', '1/5/2026'],
    ['01/05/2026', '2026/01/05', '01/05/2026'],
    ['12/29/26 3:15 PM', '2026/12/29 3:15 PM', '12/29/2026 3:15 PM'],
  ])('%s has the month first in English', async (text, input, shown) => {
    const s = sheet();
    await s.type('A1', text);
    expect([s.input('A1'), s.shown('A1')]).toEqual([input, shown]);
  });
});

describe('fractions', () => {
  it.each([
    ['1 1/2', '1.5', '1 1/2'],
    ['0 3/16', '0.1875', '3/16'],
    ['-2 1/4', '-2.25', '-2 1/4'],
    ['0 1/125', '0.008', '1/125'],
    ['１　１／２', '1.5', '1 1/2'],
  ])('%s is a number that looks as typed', async (text, input, shown) => {
    const s = sheet();
    await s.type('A1', text);
    expect([s.input('A1'), s.shown('A1').trim()]).toEqual([input, shown]);
  });

  it('stay in the format of their cell, and text without a whole number or with none to divide by', async () => {
    const s = sheet();
    s.look('A1', { numberFormat: PLAIN });
    await s.type('A1', '1 1/2');
    expect(s.shown('A1')).toBe('1.50');
    await s.type('A2', '1 1/0');
    await s.type('A3', 'x 1/2');
    expect(['A2', 'A3'].map(s.input)).toEqual(['1 1/0', 'x 1/2']);
    await s.type('B1', '=VALUE("2 3/4")+"1 1/4"');
    expect(s.shown('B1')).toBe('4');
  });
});

describe('error values', () => {
  it('are taken as such, and shown so in the editor', async () => {
    const s = sheet();
    await s.type('A1', '#N/A');
    await s.type('A2', '#div/0!');
    await s.type('A3', '#1');
    await s.type('B1', '=ISNA(A1)');
    await s.type('B2', '=IFERROR(A2,"none")');
    expect(['A1', 'A2', 'A3'].map(s.input)).toEqual(['=#N/A', '=#DIV/0!', '#1']);
    expect(['A1', 'A2', 'B1', 'B2'].map(s.shown)).toEqual(['#N/A', '#DIV/0!', 'TRUE', 'none']);
    expect(['A1', 'A2'].map(s.edited)).toEqual(['#N/A', '#DIV/0!']);
    expect(await s.type('A1', s.edited('A1'))).toBe(false);
  });
});

describe('truth values and text on purpose', () => {
  it('takes true and false as such', async () => {
    const s = sheet();
    await s.type('A1', 'true');
    await s.type('A2', 'False');
    await s.type('B1', '=AND(A1:A2)');
    expect([s.input('A1'), s.input('A2'), s.shown('B1')]).toEqual(['=TRUE', '=FALSE', 'FALSE']);
  });

  it.each([
    ["'00123", '="00123"', '00123'],
    ["'1,234", '="1,234"', '1,234'],
    ["'12/24", '="12/24"', '12/24'],
    ["'2026-12-24", '="2026-12-24"', '2026-12-24'],
    ["'true", '="true"', 'true'],
    ["'=A1", '="=A1"', '=A1'],
    ["'abc", 'abc', 'abc'],
    ["''s", "'s", "'s"],
    ["'", "'", "'"],
  ])('an apostrophe makes text of %s', async (text, input, shown) => {
    const s = sheet();
    await s.type('A1', text);
    expect([s.input('A1'), s.shown('A1')]).toEqual([input, shown]);
  });

  it('keeps the digits typed into a cell of text', async () => {
    const s = sheet();
    s.look('A1', { numberFormat: TEXT });
    for (const [text, input] of [
      ['00123', '="00123"'],
      ['1,234', '1,234'],
      ['12/24', '12/24'],
      ['true', 'true'],
    ]) {
      await s.type('A1', text);
      await s.type('B1', '=ISTEXT(A1)');
      expect([s.input('A1'), s.shown('A1'), s.shown('B1')]).toEqual([input, text, 'TRUE']);
    }
  });

  it('chooses from a list as it is written, and names a column of a table as typed', async () => {
    const s = sheet();
    s.state.pushEntry(s.tab, {
      label: 'history.setValidation',
      ops: [
        {
          type: 'validations',
          before: [],
          after: [{ top: 0, left: 0, bottom: 0, right: 0, rule: { kind: 'list', values: ['12%', '1/2'] } }],
        },
      ],
    });
    await s.type('A1', '12%');
    expect(s.input('A1')).toBe('12%');
    await s.type('A1', '1/2');
    expect(s.input('A1')).toBe('1/2');
  });
});

describe('text from elsewhere', () => {
  it('is taken as if it had been typed', async () => {
    const s = sheet();
    s.select('A1');
    expect(await s.commands.applyPaste(s.tab, [['1,234', '12%', '12/24', 'TRUE', "'5", '1-2']], null)).toBe(
      true,
    );
    expect(['A1', 'B1', 'C1', 'D1', 'E1', 'F1'].map(s.input)).toEqual([
      '1234',
      '0.12',
      `${YEAR}/12/24`,
      '=TRUE',
      "'5",
      '1-2',
    ]);
    expect(['A1', 'B1', 'C1', 'D1', 'E1', 'F1'].map(s.shown)).toEqual([
      '1,234',
      '12%',
      '12/24',
      'TRUE',
      "'5",
      '1-2',
    ]);
    s.state.undo(s.tab);
    expect([s.input('A1'), s.format('B1')]).toEqual(['', undefined]);
  });

  it('is taken so in new cells as well, whatever the cells they push away look like', async () => {
    const s = sheet();
    s.look('A1', { numberFormat: TEXT });
    s.state.insertCopiedCells(s.tab, { row: 0, col: 0 }, { matrix: [['12%', '5']], origin: null }, 'down');
    expect([s.shown('A1'), s.input('A1'), s.format('A2')]).toEqual(['12%', '0.12', TEXT]);
  });
});

describe('inputs that go to other cells', () => {
  const PERCENTAGES = { matrix: [['0.12'], ['=A1*2']], origin: { row: 0, col: 0 } };
  const looks = [[{ numberFormat: PERCENT, bold: true as const }], [{ numberFormat: PERCENT }]];

  it('bring their number format to a cell without one, and nothing else', async () => {
    const s = sheet();
    s.look('C2', { numberFormat: PLAIN });
    s.select('C1');
    await s.commands.applyPaste(s.tab, PERCENTAGES.matrix, PERCENTAGES.origin, null, looks);
    expect([s.shown('C1'), s.shown('C2')]).toEqual(['12%', '0.24']);
    expect(s.doc.getStyle(0, 2)).toEqual({ numberFormat: PERCENT });
    s.state.undo(s.tab);
    expect(s.format('C1')).toBeUndefined();
  });

  it('bring it to every repetition of the block, and to inserted cells', async () => {
    const s = sheet();
    s.select('C1', 'C4');
    await s.commands.applyPaste(s.tab, PERCENTAGES.matrix, PERCENTAGES.origin, null, looks);
    expect(['C1', 'C2', 'C3', 'C4'].map(s.shown)).toEqual(['12%', '24%', '12%', '24%']);
    s.state.insertCopiedCells(s.tab, { row: 0, col: 0 }, { ...PERCENTAGES, looks }, 'down');
    expect([s.shown('A1'), s.shown('A2')]).toEqual(['12%', '24%']);
  });

  it('bring it along when they are filled or moved', async () => {
    const s = sheet();
    await s.type('A1', '10%');
    await s.type('A2', '20%');
    await s.commands.applyFill(
      s.tab,
      { top: 0, left: 0, bottom: 1, right: 0 },
      { top: 0, left: 0, bottom: 3, right: 0 },
    );
    expect([s.shown('A3'), s.shown('A4')]).toEqual(['30%', '40%']);
    await s.commands.moveRange(s.tab, { top: 0, left: 0, bottom: 1, right: 0 }, 5, 2);
    expect([s.shown('C6'), s.shown('C7'), s.shown('A1')]).toEqual(['10%', '20%', '']);
  });
});
