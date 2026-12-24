// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * What the app says about cells whose results are easy to misread
 * (`src/core/workbook/cell/hints.ts`): the button at the end of the formula bar,
 * the notices after typing and pasting, and the steps they offer.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../src/app/i18n';
import { changedNumber, findTextNumbers, formulaHints } from '../../../src/core/workbook/cell/hints';
import type { CellPlace } from '../../../src/core/workbook/cell/hints';
import type { NumberFormat } from '../../../src/core/workbook/cell/style';
import { numberOfText } from '../../../src/core/workbook/entered-input';
import { FormulaBar } from '../../../src/ui/formula-bar';
import { editingUi, openRsfSheet } from '../../support/command-sheet';
import { place } from '../../support/xlsx-edits';

const NUMBERS: NumberFormat = { kind: 'number', decimals: 0, thousands: true };
const TEXT: NumberFormat = { kind: 'number', decimals: 0, thousands: false, code: '@' };

const blank = (rows: number, cols: number): string[][] =>
  Array.from({ length: rows }, () => Array.from({ length: cols }, () => ''));

type NoticeCall = [text: string, kind: string, undoable?: unknown, instead?: { label: string; run(): void }];

function sheet(cells: Record<string, string>) {
  const values = blank(12, 8);
  for (const [cell, text] of Object.entries(cells)) {
    const [row, col] = place(cell);
    values[row][col] = text;
  }
  const notify = vi.fn();
  const { state, commands, tab, doc } = openRsfSheet(values, editingUi({ notify }));
  const goTo = vi.fn<(place: CellPlace) => void>();
  const bar = new FormulaBar(state, commands, () => undefined, undefined, undefined, goTo);
  document.body.append(bar.element);
  const button = bar.element.querySelector<HTMLButtonElement>('.cell-hint')!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  return {
    ...{ state, commands, tab, doc, bar, button, goTo, settle },
    notices: () => (notify.mock.calls as unknown as NoticeCall[]).map(([text]) => text),
    lastNotice: () => notify.mock.lastCall as unknown as NoticeCall,
    input: (cell: string) => doc.getValue(...place(cell)),
    shown: (cell: string) => doc.getDisplayValue(...place(cell)),
    format: (cell: string, numberFormat: NumberFormat) => {
      const [row, col] = place(cell);
      const changes = [{ row, col, before: doc.getStyle(row, col), after: { numberFormat } }];
      state.pushEntry(tab, { label: 'history.setNumberFormat', ops: [{ type: 'styles', changes }] });
    },
    select: async (cell: string) => {
      const [row, col] = place(cell);
      state.setSelection(tab, { row, col });
      bar.refresh(true);
      await settle();
      return button.hidden ? null : button.textContent;
    },
    press: async () => {
      button.click();
      await settle();
      return document.querySelector<HTMLElement>('.cell-hint-popover')!;
    },
  };
}

const buttonNamed = (root: HTMLElement, label: string): HTMLButtonElement =>
  [...root.querySelectorAll('button')].find((button) => button.textContent === label)!;

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

describe('numbers that do not look as they were typed', () => {
  it.each([
    ['00123', '123'],
    ['-007', '-7'],
    ['007.50', '7.5'],
    ['00', '0'],
    ['12345678901234567', '12345678901234600'],
    ['12345678901234567890', '12345678901234600000'],
  ])('%s shows %s', (typed, shown) => {
    const { doc } = sheet({ A1: typed });
    expect(changedNumber(doc, 0, 0)).toEqual({ typed, shown });
  });

  it.each([
    ...['0', '0.5', '123', '1.50', '+5', '1e5', '1234567890123456', '2026-12-24', '010-1234', 'A001', ''],
    ...['="00123"', '=1+1', '0.12345678901234567890'],
  ])('nothing is said of %s', (typed) => {
    const { doc } = sheet({ A1: typed });
    expect(changedNumber(doc, 0, 0)).toBeNull();
  });

  it('says nothing where a number format was chosen', () => {
    const { doc, format } = sheet({ A1: '00123' });
    format('A1', NUMBERS);
    expect(changedNumber(doc, 0, 0)).toBeNull();
  });

  it('keeps the zeros of full-width digits, so that they can come back', async () => {
    const { commands, tab, input, shown, lastNotice } = sheet({});
    await commands.commitCellEdit(tab, 0, 0, '００１２３');
    expect([input('A1'), shown('A1')]).toEqual(['00123', '123']);
    lastNotice()[3]!.run();
    expect(shown('A1')).toBe('00123');
  });
});

describe('what the text of a formula says', () => {
  it.each([
    ['=VLOOKUP(1,A1:B9,2)', ['VLOOKUP']],
    ['=IFERROR(HLOOKUP(1,A1:B9,2),"")', ['HLOOKUP']],
    ['=INDEX(B1:B9,MATCH(1,A1:A9))', ['MATCH']],
    ['=-VLOOKUP(1,A1:B9,MATCH(2,A1:B1))', ['VLOOKUP', 'MATCH']],
    ['=VLOOKUP(1,A1:B9,2,FALSE)', undefined],
    ['=VLOOKUP(1,A1:B9,2,TRUE)', undefined],
    ['=VLOOKUP(1,A1:B9,2,)', undefined],
    ['=MATCH(1,A1:A9,0)', undefined],
    ['=XLOOKUP(1,A1:A9,B1:B9)', undefined],
    ['=VLOOKUP(', undefined],
    ['VLOOKUP(1,A1:B9,2)', undefined],
  ])('%s', (formula, functions) => {
    const { doc } = sheet({ H1: formula });
    expect(formulaHints(doc, doc.activeSheet, 0, 7)?.nearMatch).toEqual(functions);
  });

  const TEXTS = { A1: '1', A2: '="2"', A3: 'three', A4: '="2026-12-24"', B1: '="7"', B2: '1,234' };
  it.each<[string, number, string[]]>([
    ['=SUM(A1:A4)', 2, ['SUM']],
    ['=SUM(A1:A4)/COUNT(A1:A4)', 2, ['SUM', 'COUNT']],
    ['=SUM(A1:A4,A2:B2)', 3, ['SUM']],
    ['=SUM(A:A)+MAX(2:2)', 3, ['SUM', 'MAX']],
    ['=SUM(B4:A1)', 4, ['SUM']],
    ['=SUM(A2)', 1, ['SUM']],
    ['=LARGE(A1:A4,B1)', 2, ['LARGE']],
    ['=RANK.EQ(1,A1:A4)', 2, ['RANK.EQ']],
    ['=SUMIF(A1:A4,">0")', 2, ['SUMIF']],
    ['=SUMIF(A1:A4,">0",B1:B4)', 2, ['SUMIF']],
    ['=SUMIFS(B1:B4,A1:A4,">0")', 2, ['SUMIFS']],
    ['=SUBTOTAL(9,A1:A4)', 2, ['SUBTOTAL']],
    ['=AGGREGATE(9,6,A1:A4)', 2, ['AGGREGATE']],
    ['=ROUND(SUM(A1:A4),0)', 2, ['SUM']],
  ])('%s passes over %i numbers', async (formula, count, functions) => {
    const { doc } = sheet({ ...TEXTS, H12: formula });
    const { ranges } = formulaHints(doc, doc.activeSheet, 11, 7)!;
    const found = await findTextNumbers(doc, ranges, () => false);
    expect([found!.count, found!.functions]).toEqual([count, functions]);
  });

  it.each([
    '=SUBTOTAL(3,A1:A4)',
    '=SUBTOTAL(103,A1:A4)',
    '=COUNTA(A1:A4)',
    '=A1+A2',
    '=SUM(1,"2")',
    '=TEXTJOIN(",",TRUE,A1:A4)',
    '=SUM(Gone!A1:A4)',
  ])('%s passes over none', (formula) => {
    const { doc } = sheet({ ...TEXTS, H12: formula });
    expect(formulaHints(doc, doc.activeSheet, 11, 7)).toBeNull();
  });

  it('stops when it is told to', async () => {
    const { doc } = sheet({ ...TEXTS, H12: '=SUM(A1:A4)' });
    const ranges = formulaHints(doc, doc.activeSheet, 11, 7)!.ranges;
    const none = await findTextNumbers(doc, [{ ...ranges[0], bottom: 200_000 }], () => true);
    expect(none).toBeNull();
  });
});

describe('text made the number it stands for', () => {
  it.each([
    ['="00123"', '00123'],
    ['="5"', '5'],
    ['1,234', '1234'],
    ['="12%"', '0.12'],
    ['="2026-12-24"', '2026-12-24'],
    ['="(5)"', '-5'],
    [' 5 ', '5'],
  ])('%s becomes %s', (input, number) => {
    expect(numberOfText(input, undefined, 2026)?.input.trim()).toBe(number);
  });

  it.each(['=LEFT("12",1)', '="a"&"b"', 'three', '="a ""5"""'])('%s stays', (input) => {
    expect(numberOfText(input, undefined, 2026)).toBeNull();
  });
});

describe('the button at the end of the formula bar', () => {
  it('names the type of a cell with nothing else to tell', async () => {
    const { select, button } = sheet({ A1: '00123', A2: '123', A3: '=MATCH(1,A1:A2)', A4: '=SUM(A1:A2)' });
    expect(await select('A1')).toBe(t('cellHint.changed.label', { typed: '00123' }));
    expect(button.getAttribute('aria-label')).toContain(t('cellHint.changed.title'));
    expect(await select('A2')).toBe(t('cellType.number'));
    expect(button.getAttribute('aria-label')).toContain(t('cellType.title'));
    expect(await select('A3')).toBe(t('cellHint.nearMatch.label'));
    expect(await select('A4')).toBe(t('cellType.number'));
    expect(await select('A5')).toBeNull();
  });

  it('makes one cell or the whole column text, each as one step', async () => {
    const { select, press, state, tab, input, shown } = sheet({ A1: '00123', A2: '5', A3: '007', B1: '01' });
    await select('A1');
    buttonNamed(await press(), t('cellHint.changed.cell')).click();
    await vi.waitFor(() => expect(input('A1')).toBe('="00123"'));
    expect([shown('A1'), shown('A3')]).toEqual(['00123', '7']);
    state.undo(tab);
    expect(input('A1')).toBe('00123');
    await select('A1');
    buttonNamed(await press(), t('cellHint.changed.column', { n: 2, column: 'A' })).click();
    await vi.waitFor(() => expect(input('A3')).toBe('="007"'));
    expect([shown('A1'), shown('A2'), shown('B1')]).toEqual(['00123', '5', '1']);
    state.undo(tab);
    expect([input('A1'), input('A3')]).toEqual(['00123', '007']);
    expect(await select('B1')).not.toBeNull();
    expect((await press()).querySelectorAll('button')).toHaveLength(1);
  });

  it('counts the numbers a sum passes over, and makes them numbers', async () => {
    const { select, press, shown, format, input, state, tab } = sheet({
      ...{ A1: '100', A2: '="200"', A3: '1,000', A4: '="30"', A5: '=LEFT("40",2)' },
      B1: '=SUM(A1:A5)',
    });
    format('A4', TEXT);
    expect(shown('B1')).toBe('100');
    expect(await select('B1')).toBe(t('cellHint.skipped.label', { n: 4 }));
    const popover = await press();
    expect(popover.textContent).toContain(
      t('cellHint.skipped.message', { functions: 'SUM', n: 4, cell: 'A2' }),
    );
    expect(popover.textContent).toContain(t('cellHint.skipped.byFormula'));
    buttonNamed(popover, t('cellHint.skipped.convert', { n: 3 })).click();
    await vi.waitFor(() => expect(shown('B1')).toBe('1330'));
    expect([input('A2'), shown('A3'), input('A4'), input('A5')]).toEqual([
      '200',
      '1,000',
      '30',
      '=LEFT("40",2)',
    ]);
    expect(await select('B1')).toBe(t('cellHint.skipped.label', { n: 1 }));
    expect([...(await press()).querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      t('cellHint.skipped.goTo', { cell: 'A5' }),
    ]);
    state.undo(tab);
    expect([input('A2'), input('A3'), input('A4'), shown('B1')]).toEqual(['="200"', '1,000', '="30"', '100']);
  });

  it('leads to the first of them, also on another sheet', async () => {
    const { select, press, state, tab, doc, goTo } = sheet({ A2: '="200"' });
    const first = doc.activeSheet;
    state.addSheetFromValues(tab, 'Totals', [["=SUM('" + first.name + "'!A1:A9)"]]);
    expect(await select('A1')).toBe(t('cellHint.skipped.label', { n: 1 }));
    const popover = await press();
    const buttons = [...popover.querySelectorAll('button')];
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toContain('!A2');
    buttons[0].click();
    await vi.waitFor(() => expect(goTo).toHaveBeenCalledWith({ sheet: first, row: 1, col: 0 }));
  });

  it('tells of both when a formula has both', async () => {
    const { select, press } = sheet({ A1: '="5"', B1: '=SUM(A1:A2)+MATCH(1,C1:C2)', C1: '1' });
    expect(await select('B1')).toBe(t('cellHint.skipped.label', { n: 1 }));
    const popover = await press();
    expect(popover.textContent).toContain(t('cellHint.nearMatch.message', { functions: 'MATCH' }));
    expect(popover.textContent).toContain(t('cellHint.nearMatch.exact', { exact: '0' }));
  });

  it('goes back to the type when the value changes', async () => {
    const { select, bar, button, commands, tab, settle } = sheet({ A1: '="5"', B1: '=SUM(A1:A2)' });
    expect(await select('B1')).toBe(t('cellHint.skipped.label', { n: 1 }));
    await commands.commitCellEdit(tab, 0, 0, '5');
    bar.refresh(false);
    await settle();
    expect(button.textContent).toBe(t('cellType.number'));
  });
});

describe('notices after typing and pasting', () => {
  it('offers the text that was typed', async () => {
    const { commands, tab, notices, lastNotice, input } = sheet({});
    await commands.commitCellEdit(tab, 0, 0, '00123');
    expect(notices()).toEqual([t('notify.numberChanged', { typed: '00123', shown: '123' })]);
    lastNotice()[3]!.run();
    expect(input('A1')).toBe('="00123"');
  });

  it('counts the numbers a typed formula passes over', async () => {
    const { commands, tab, notices, settle } = sheet({ A1: '="5"', A2: '6' });
    await commands.commitCellEdit(tab, 0, 1, '=SUM(A1:A2)');
    await settle();
    expect(notices()).toEqual([t('cellHint.skipped.message', { functions: 'SUM', n: 1, cell: 'A1' })]);
  });

  it('says how many pasted numbers look different, and makes all of them text', async () => {
    const { commands, tab, notices, lastNotice, input } = sheet({});
    await commands.applyPaste(
      tab,
      [
        ['00123', 'x'],
        ['5', '1'],
        ['007', '="01"'],
      ],
      null,
    );
    expect(notices()).toEqual([t('notify.numbersChanged', { n: 2 })]);
    lastNotice()[3]!.run();
    expect([input('A1'), input('A2'), input('A3')]).toEqual(['="00123"', '5', '="007"']);
  });

  it('says nothing of ordinary values and formulas', async () => {
    const { commands, tab, notices, settle } = sheet({ A1: '5' });
    for (const text of ['123', 'text', '0.5', '=SUM(A1:A1)', '=VLOOKUP(5,A1:A1,1)', "'00123"]) {
      await commands.commitCellEdit(tab, 0, 1, text);
    }
    await commands.applyPaste(tab, [['1', '2']], null);
    await settle();
    expect(notices()).toEqual([]);
  });
});
