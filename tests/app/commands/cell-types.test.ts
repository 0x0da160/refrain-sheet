// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The type of a cell's value (`src/core/workbook/cell/types.ts`,
 * `column-types.ts`), and what the end of the formula bar offers for it: the
 * type's name, the way to make a text the number or date it looks like, and
 * the way to leave it a text.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale, t } from '../../../src/app/i18n';
import { getTypeColors } from '../../../src/app/settings';
import type { NumberFormat } from '../../../src/core/workbook/cell/style';
import { cellTypeAt, lookalikeAt } from '../../../src/core/workbook/cell/types';
import { columnTypeCounter } from '../../../src/core/workbook/column-types';
import { FormulaBar } from '../../../src/ui/formula-bar';
import { editingUi, openRsfSheet } from '../../support/command-sheet';
import { place } from '../../support/xlsx-edits';

const format = (own: Partial<NumberFormat>): NumberFormat => ({
  ...{ kind: 'number', decimals: 0, thousands: false },
  ...own,
});
const DATE = format({ dateFormat: 'yyyy/m/d' });
const TIME = format({ dateFormat: 'h:mm' });
const TEXT = format({ code: '@' });

function sheet(cells: Record<string, string>, formats: Record<string, NumberFormat> = {}) {
  const values = Array.from({ length: 12 }, () => Array.from({ length: 4 }, () => ''));
  for (const [cell, text] of Object.entries(cells)) {
    const [row, col] = place(cell);
    values[row][col] = text;
  }
  const { state, commands, tab, doc } = openRsfSheet(values, editingUi());
  for (const [cell, numberFormat] of Object.entries(formats)) {
    const [row, col] = place(cell);
    const changes = [{ row, col, before: null, after: { numberFormat } }];
    state.pushEntry(tab, { label: 'history.setNumberFormat', ops: [{ type: 'styles', changes }] });
  }
  const bar = new FormulaBar(
    state,
    commands,
    () => undefined,
    undefined,
    undefined,
    () => undefined,
  );
  document.body.append(bar.element);
  const button = bar.element.querySelector<HTMLButtonElement>('.cell-hint')!;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  return {
    ...{ state, tab, doc },
    input: (cell: string) => doc.getValue(...place(cell)),
    shown: (cell: string) => doc.getDisplayValue(...place(cell)),
    typeOf: (cell: string) => cellTypeAt(doc, ...place(cell)),
    looks: (cell: string) => lookalikeAt(doc, ...place(cell)),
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
  setLocale('en');
});

describe('the type of a value', () => {
  it.each([
    ['12', undefined, 'number'],
    ['12', DATE, 'date'],
    ['0.5', TIME, 'time'],
    ['12', TEXT, 'number'],
    ['=1/2', undefined, 'number'],
    ['="12"', undefined, 'text'],
    ['abc', DATE, 'text'],
    ['=1=1', undefined, 'boolean'],
    ['=1/0', undefined, 'error'],
    ['', undefined, null],
    ['=""', undefined, null],
  ])('%s', (input, own, type) => {
    const { typeOf } = sheet({ A1: input }, own ? { A1: own } : {});
    expect(typeOf('A1')).toBe(type);
  });

  it.each([
    ['1,234', 'number'],
    ['="35"', 'number'],
    ['12%', 'number'],
    ['１２', 'number'],
    ['2026/12/24', 'date'],
    ['12月24日', 'date'],
    ['="2026-12-24 9:30"', 'date'],
    ['9:30', 'time'],
    ['12', null],
    ['="00123"', null],
    ['="12345678901234567"', null],
    ['(1)', null],
    ['No. 12', null],
    ['=LEFT("12",1)', null],
    ['', null],
  ])('%s looks like %s', (input, type) => {
    expect(sheet({ A1: input }).looks('A1')).toBe(type);
  });

  it('says nothing of a cell whose format makes it a text', () => {
    expect(sheet({ A1: '="35"' }, { A1: TEXT }).looks('A1')).toBeNull();
  });
});

describe('the types in a column', () => {
  const count = (...values: string[]) => {
    const { doc } = sheet(Object.fromEntries(values.map((value, i) => [`A${i + 1}`, value])));
    const counter = columnTypeCounter(doc, 0);
    for (let row = 0; row < 12; row++) counter.look(row);
    const found = counter.result();
    return found && [found.counts.map(({ type, count: n }) => `${type} ${n}`).join(), found.hasHeading];
  };

  it.each<[string, string[], [string, boolean] | null]>([
    ['leaves the heading out', ['Price', '1', '2'], ['number 2', true]],
    ['leaves out a title above the heading too', ['Sales', '', 'Price', '1', '2'], ['number 2', true]],
    ['counts the texts further down', ['Price', '1', 'none', '2'], ['number 2,text 1', true]],
    ['counts a number stored as text at the top', ['="1"', '2', '3'], ['number 2,text 1', false]],
    ['has the most first', ['1', 'a', 'b'], ['text 2,number 1', false]],
    ['counts texts that outnumber the rest', ['a', 'b', 'c', '1'], ['text 3,number 1', false]],
    ['counts all of a column of texts', ['Name', 'Ann', 'Bob'], ['text 3', false]],
    ['finds nothing in an empty column', [], null],
  ])('%s', (_, values, found) => {
    expect(count(...values)).toEqual(found);
  });
});

describe('the type at the end of the formula bar', () => {
  it('tells what the type is for, and the whole value where the cell shows a part', async () => {
    const { select, press } = sheet(
      { A1: '46380', B1: '=1/3', C1: 'abc', D1: '3' },
      { A1: format({ dateFormat: 'm/d' }), B1: format({ decimals: 2 }) },
    );
    expect(await select('A1')).toBe(t('cellType.dateIn', { year: 2026 }));
    expect((await press()).textContent).toContain('December 24, 2026 (Thu)');
    document.body.querySelector('.cell-hint-popover')!.remove();
    await select('B1');
    const about = (await press()).textContent;
    expect(about).toContain('0.333333333333333');
    expect(about).toContain(t('cellType.byFormula', { about: t('cellType.number.about') }));
    document.body.querySelector('.cell-hint-popover')!.remove();
    await select('D1');
    expect((await press()).textContent).not.toContain('full value');
    document.body.querySelector('.cell-hint-popover')!.remove();
    expect(await select('C1')).toBe(t('cellType.text'));
    expect((await press()).textContent).toContain(t('cellType.text.about'));
  });

  it('turns the colors on and off', async () => {
    const { select, press, state } = sheet({ A1: '1' });
    const changed = vi.fn();
    state.subscribe(changed);
    await select('A1');
    buttonNamed(await press(), t('cellType.colorAll')).click();
    await vi.waitFor(() => expect(getTypeColors()).toBe(true));
    expect(changed).toHaveBeenCalled();
    buttonNamed(await press(), t('cellType.colorOff')).click();
    await vi.waitFor(() => expect(getTypeColors()).toBe(false));
  });

  it('makes one text, or all of them in the column, the numbers they look like', async () => {
    const { select, press, input, state, tab } = sheet({
      A1: '="35"',
      A2: '1,234',
      A3: '2026/12/24',
      A4: '5',
    });
    expect(await select('A1')).toBe(t('cellHint.lookalike.label', { type: t('cellType.number') }));
    buttonNamed(await press(), t('cellHint.lookalike.cell', { type: t('cellType.number') })).click();
    await vi.waitFor(() => expect(input('A1')).toBe('35'));
    state.undo(tab);
    expect(input('A1')).toBe('="35"');
    await select('A1');
    const words = { n: 2, column: 'A', type: t('cellType.number') };
    buttonNamed(await press(), t('cellHint.lookalike.column', words)).click();
    await vi.waitFor(() => expect([input('A1'), input('A2')]).toEqual(['35', '1234']));
    expect(input('A3')).toBe('2026/12/24');
    state.undo(tab);
    expect([input('A1'), input('A2')]).toEqual(['="35"', '1,234']);
  });

  it.each([
    ['2026/12/24', '2026/12/24', 'date'],
    ['2026-12-24', '2026-12-24', 'date'],
    ['2026/12/24 9:30', '2026/12/24 9:30', 'date'],
    ['9:30', '9:30', 'time'],
  ])('makes the text %s a date or a time that shows as %s', async (text, looks, type) => {
    const { select, press, shown, typeOf, state, tab } = sheet({ A1: text });
    expect(await select('A1')).toBe(t('cellHint.lookalike.label', { type: t(`cellType.${type}`) }));
    buttonNamed(await press(), t('cellHint.lookalike.cell', { type: t(`cellType.${type}`) })).click();
    await vi.waitFor(() => expect(typeOf('A1')).toBe(type));
    expect(shown('A1')).toBe(looks);
    state.undo(tab);
    expect(typeOf('A1')).toBe('text');
  });

  it('leaves the texts of the column texts, in one step', async () => {
    const { select, press, looks, shown, state, tab } = sheet({ A1: '="35"', A2: '1,234', B1: '="7"' });
    await select('A1');
    buttonNamed(await press(), t('cellHint.lookalike.keep')).click();
    await vi.waitFor(() => expect([looks('A1'), looks('A2'), looks('B1')]).toEqual([null, null, 'number']));
    expect([shown('A1'), shown('A2')]).toEqual(['35', '1,234']);
    expect(await select('A1')).toBe(t('cellType.text'));
    state.undo(tab);
    expect([looks('A1'), looks('A2')]).toEqual(['number', 'number']);
  });
});
