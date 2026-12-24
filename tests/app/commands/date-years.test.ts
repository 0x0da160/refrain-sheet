// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The year of a date typed without one: this year unless another is chosen
 * (`core/workbook/date-years.ts`), in one line while the date is typed
 * (`ui/year-choice.ts`) or at the end of the formula bar afterwards.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale, t } from '../../../src/app/i18n';
import type { NumberFormat } from '../../../src/core/workbook/cell/style';
import { inputInYear } from '../../../src/core/workbook/date-years';
import { daysWithoutYear, enteredInput } from '../../../src/core/workbook/entered-input';
import { FormulaBar } from '../../../src/ui/formula-bar';
import { Grid } from '../../../src/ui/grid';
import { editingUi, openRsfSheet } from '../../support/command-sheet';
import { place } from '../../support/xlsx-edits';

const PLAIN: NumberFormat = { kind: 'number', decimals: 0, thousands: false };
const dates = (dateFormat: string): NumberFormat => ({ ...PLAIN, dateFormat });

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  setLocale('en');
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 12), toFake: ['Date'] });
});
afterEach(() => vi.useRealTimers());

describe('a day without a year', () => {
  const years = (text: string, own?: NumberFormat, year = 2026): number[] =>
    daysWithoutYear(text, own, year).map((day) => day.year);

  it.each(['12/24', '１２/２４', '12月24日', ' 1/5 ', '12/24 9:30', '12月24日 午後3時'])(
    '%s can be in this year, the next and the last',
    (text) => expect(years(text)).toEqual([2026, 2027, 2025]),
  );

  it.each(['2026/12/24', '13/1', '2/30', '1-2', "'12/24", '=12/24', '12/24/26', '12', 'abc', ''])(
    'there is nothing to choose for %s',
    (text) => expect(years(text)).toEqual([]),
  );

  it('is left out of the years that do not have it', () => {
    expect(years('2/29')).toEqual([]);
    expect(years('2/29', undefined, 2027)).toEqual([2028]);
    expect(years('2/29', undefined, 2028)).toEqual([2028]);
  });

  it('is a text in cells of text and of numbers', () => {
    expect(years('12/24', { ...PLAIN, code: '@' })).toEqual([]);
    expect(years('12/24', PLAIN)).toEqual([]);
    expect(years('12/24', dates('yyyy-mm-dd'))).toEqual([2026, 2027, 2025]);
  });

  it.each<[string, number, NumberFormat | undefined, string, string | undefined]>([
    ['1/5', 2026, undefined, '2026/1/5', 'm/d'],
    ['1/5', 2027, undefined, '2027/1/5', 'yyyy/m/d'],
    ['01/05', 2027, undefined, '2027/01/05', 'yyyy/mm/dd'],
    ['1月5日', 2025, undefined, '2025/1/5', 'yyyy年m月d日'],
    ['1/5 9:30', 2027, undefined, '2027/1/5 9:30', 'yyyy/m/d h:mm'],
    ['1/5', 2027, dates('m/d'), '2027/1/5', 'yyyy/m/d'],
    ['1/5', 2026, dates('m/d'), '2026/1/5', undefined],
    ['1/5', 2027, dates('yyyy-mm-dd'), '2027/1/5', undefined],
    ['1/5', 2027, dates('m/d(ddd)'), '2027/1/5', 'yyyy/m/d(ddd)'],
  ])('%s in %i shows the year when it is another', (text, chosen, own, input, dateFormat) => {
    const entered = enteredInput(text, own, { year: 2026, typed: true, chosen });
    expect([entered?.input, entered?.numberFormat?.dateFormat]).toEqual([input, dateFormat]);
  });

  it.each([
    ['2026/12/24', 2027, '2027/12/24'],
    ['2026-12-24 9:30', 2025, '2025-12-24 9:30'],
    ['2026年12月24日', 2027, '2027年12月24日'],
    ['46380', 2027, '46745'],
    ['46380.25', 2027, '46745.25'],
    ['2028/2/29', 2027, null],
    ['令和8年12月24日', 2027, null],
    ['=TODAY()', 2027, null],
    ['Dec 24', 2027, null],
  ])('%s moved to %i is %s', (input, year, moved) => {
    expect(inputInYear(input, year)).toBe(moved);
  });
});

function setup(cells: Record<string, string> = {}) {
  const values = Array.from({ length: 6 }, () => ['', '', '']);
  for (const [cell, text] of Object.entries(cells)) {
    const [row, col] = place(cell);
    values[row][col] = text;
  }
  const { state, commands, tab, doc } = openRsfSheet(values, editingUi());
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  const bar = new FormulaBar(state, commands, () => {
    const { row, col } = tab.selection!;
    state.setSelection(tab, { row: row + 1, col });
  });
  document.body.append(bar.element, grid.element);
  state.subscribe((event) => {
    if (event === 'selection') grid.refreshSelection();
    else grid.refresh();
    bar.refresh(event === 'selection');
  });
  grid.refresh();
  const field = bar.element.querySelector('textarea')!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const key = (target: HTMLElement, name: string, more: KeyboardEventInit = {}) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }),
    );
  const write = (target: HTMLTextAreaElement, text: string) => {
    target.value = text;
    target.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const sink = () => grid.element.querySelector<HTMLTextAreaElement>('.grid-sink, .cell-editor')!;
  const line = () => document.querySelector<HTMLElement>('.year-choice:not([hidden])');
  const press = (index: number) =>
    line()!
      .querySelectorAll('.year-choice-item')
      [index].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  return {
    ...{ state, commands, tab, doc, grid, bar, field, settle, key, write, sink, press },
    input: (cell: string) => doc.getValue(...place(cell)),
    shown: (cell: string) => doc.getDisplayValue(...place(cell)),
    select: (cell: string) => {
      const [row, col] = place(cell);
      state.setSelection(tab, { row, col });
    },
    /** Type `text` into the selected cell, as the browser does once a key has opened the editor. */
    type: (text: string) => {
      sink().focus();
      key(sink(), text[0]);
      write(sink(), text);
    },
    /** The years on offer, with a mark at the one Enter takes; null without any. */
    offered: () =>
      line() &&
      [...line()!.querySelectorAll('[role="option"]')].map(
        (option) => (option.getAttribute('aria-selected') === 'true' ? '*' : '') + option.textContent,
      ),
  };
}

describe('while the date is typed into a cell', () => {
  it('offers the years, and Enter takes this one', () => {
    const { select, type, offered, key, sink, input, shown } = setup();
    select('A1');
    type('1/5');
    expect(offered()).toEqual(['*This year2026 (Mon)', 'Next year2027 (Tue)', 'Last year2025 (Sun)']);
    key(sink(), 'Enter');
    expect(offered()).toBeNull();
    expect([input('A1'), shown('A1')]).toEqual(['2026/1/5', '1/5']);
  });

  it('takes the year that is pressed at once, as one step', () => {
    const { select, type, press, offered, input, shown, state, tab } = setup();
    select('A1');
    type('1/5');
    press(1);
    expect(offered()).toBeNull();
    expect([input('A1'), shown('A1')]).toEqual(['2027/1/5', '2027/1/5']);
    expect(tab.selection).toEqual({ row: 0, col: 0 });
    state.undo(tab);
    expect([input('A1'), shown('A1')]).toEqual(['', '']);
  });

  it('chooses with Alt and the arrows, and starts with this year in the next cell', () => {
    const { select, type, key, sink, offered, input, tab } = setup();
    select('A1');
    type('1/5');
    key(sink(), 'ArrowDown', { altKey: true });
    expect(offered()![1]).toBe('*Next year2027 (Tue)');
    key(sink(), 'ArrowUp', { altKey: true });
    key(sink(), 'ArrowUp', { altKey: true });
    expect(offered()![2]).toBe('*Last year2025 (Sun)');
    key(sink(), 'Enter');
    expect(input('A1')).toBe('2025/1/5');
    expect(tab.selection).toEqual({ row: 1, col: 0 });
    type('1/6');
    expect(offered()![0]).toBe('*This year2026 (Tue)');
    key(sink(), 'Enter');
    expect(input('A2')).toBe('2026/1/6');
  });

  it('keeps the year while a time is added, and forgets it when the text is no date any more', () => {
    const { select, type, key, sink, write, offered, input } = setup();
    select('A1');
    type('1/5');
    key(sink(), 'ArrowDown', { altKey: true });
    write(sink(), '1/5 9:30');
    expect(offered()![1]).toBe('*Next year2027 (Tue)');
    write(sink(), '1/5 9');
    expect(offered()).toBeNull();
    write(sink(), '1/5');
    expect(offered()![0]).toBe('*This year2026 (Mon)');
    key(sink(), 'Escape');
    expect(offered()).toBeNull();
    expect(input('A1')).toBe('');
  });

  it('marks no year for a text that is already in the cell, but makes it the date that is pressed', () => {
    const { select, grid, tab, offered, press, key, sink, input, shown } = setup({ A1: '1/5' });
    select('A1');
    grid.openEditor(tab, 0, 0, null);
    expect(offered()).toEqual(['This year2026 (Mon)', 'Next year2027 (Tue)', 'Last year2025 (Sun)']);
    key(sink(), 'Escape');
    expect(input('A1')).toBe('1/5');
    grid.openEditor(tab, 0, 0, null);
    press(0);
    expect([input('A1'), shown('A1')]).toEqual(['2026/1/5', '1/5']);
  });
});

describe('while the date is typed into the formula bar', () => {
  it('takes the year that is pressed, once', () => {
    const { select, field, write, press, offered, input, state, tab } = setup();
    select('A1');
    field.focus();
    write(field, '1/5');
    expect(offered()).toHaveLength(3);
    press(1);
    expect(offered()).toBeNull();
    expect(input('A1')).toBe('2027/1/5');
    expect(field.value).toBe('2027/1/5');
    state.undo(tab);
    expect(input('A1')).toBe('');
    expect(tab.history.canUndo).toBe(false);
  });

  it('starts with this year again in the next cell, and leaves that alone', () => {
    const { select, field, write, key, offered, input, state, tab } = setup({ A2: '1/6' });
    select('A1');
    field.focus();
    write(field, '1/5');
    key(field, 'ArrowDown', { altKey: true });
    key(field, 'Enter');
    expect([input('A1'), tab.selection]).toEqual(['2027/1/5', { row: 1, col: 0 }]);
    field.blur();
    expect(input('A2')).toBe('1/6');
    field.focus();
    write(field, '1/7');
    expect(offered()![0]).toBe('*This year2026 (Wed)');
    key(field, 'Enter', { ctrlKey: true });
    field.blur();
    expect(input('A2')).toBe('2026/1/7');
    state.undo(tab);
    expect(input('A2')).toBe('1/6');
  });

  it('keeps the chosen year when the bar is left after Ctrl+Enter', () => {
    const { select, field, write, key, input } = setup();
    select('A1');
    field.focus();
    write(field, '1/5');
    key(field, 'ArrowDown', { altKey: true });
    key(field, 'Enter', { ctrlKey: true });
    field.blur();
    expect(input('A1')).toBe('2027/1/5');
  });
});

describe('after the date was typed', () => {
  const popover = () => document.querySelector<HTMLElement>('.cell-hint-popover')!;
  const labels = () =>
    [...popover().querySelectorAll('.button-row [class~="button"]')].map((b) => b.textContent);

  it('the formula bar names the year the cell does not show, and changes it', async () => {
    const { select, commands, tab, bar, settle, input, shown, state } = setup();
    const button = bar.element.querySelector<HTMLButtonElement>('.cell-hint')!;
    await commands.commitCellEdit(tab, 0, 0, '12/24');
    select('A1');
    expect(button.textContent).toBe(t('cellType.dateIn', { year: 2026 }));
    button.click();
    await settle();
    expect(labels()).toContain('2027 (Fri)');
    const next = [...popover().querySelectorAll('button')].find((b) => b.textContent === '2027 (Fri)')!;
    next.click();
    await vi.waitFor(() => expect([input('A1'), shown('A1')]).toEqual(['2027/12/24', '2027/12/24']));
    expect(button.textContent).toBe(t('cellType.date'));
    state.undo(tab);
    expect([input('A1'), shown('A1')]).toEqual(['2026/12/24', '12/24']);
  });

  it.each([
    ['2020/12/24', 'far from this year, so it was typed'],
    ['=DATE(2026,12,24)', 'worked out by a formula'],
  ])('offers no other year for %s, %s', async (text) => {
    const { select, commands, tab, bar, settle } = setup();
    await commands.commitCellEdit(tab, 0, 0, text);
    select('A1');
    bar.element.querySelector<HTMLButtonElement>('.cell-hint')!.click();
    await settle();
    expect(popover().querySelector('[role="group"]')).toBeNull();
  });
});
