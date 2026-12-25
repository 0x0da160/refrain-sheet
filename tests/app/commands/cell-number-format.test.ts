// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Cell number formats (Format > Number Format…): rendering
 * (`src/core/workbook/cell/number-format.ts`), the `NumberFormat` core in
 * `src/core/workbook/cell/style.ts`, `RsfDocument` display-value integration, and RSF
 * codec persistence (body version 9 / workbook body version 5). Mirrors `format.test.ts`'s
 * coverage shape for the other style properties.
 */
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands } from '../../../src/app/commands';
import { setLocale } from '../../../src/app/i18n';
import {
  drawnByCode,
  formatCellNumber,
  formatCellText,
  shownTextColor,
  sortText,
  valueText,
} from '../../../src/core/workbook/cell/number-format';
import {
  MAX_CURRENCY_SYMBOL_LENGTH,
  MAX_NUMBER_FORMAT_DECIMALS,
  normalizeNumberFormat,
  numberFormatsEqual,
  type NumberFormat,
} from '../../../src/core/workbook/cell/style';
import { decodeRsf, encodeRsf, rsfFromTree, rsfTree, type RsfData } from '../../support/rsf-single-sheet';
import { doc as csvDoc } from '../../support/helpers';
import { editingUi, openRsfSheet } from '../../support/command-sheet';

describe('NumberFormat core', () => {
  it('normalizeNumberFormat clamps decimals into 0-MAX and defaults thousands to a boolean', () => {
    expect(normalizeNumberFormat({ kind: 'number', decimals: -5, thousands: false })).toEqual({
      kind: 'number',
      decimals: 0,
      thousands: false,
    });
    expect(
      normalizeNumberFormat({ kind: 'number', decimals: MAX_NUMBER_FORMAT_DECIMALS + 5, thousands: true }),
    ).toEqual({ kind: 'number', decimals: MAX_NUMBER_FORMAT_DECIMALS, thousands: true });
  });

  it('normalizeNumberFormat only keeps currencySymbol for kind: currency, truncated to the max length', () => {
    const long = 'A'.repeat(MAX_CURRENCY_SYMBOL_LENGTH + 5);
    expect(
      normalizeNumberFormat({ kind: 'currency', decimals: 2, thousands: false, currencySymbol: long }),
    ).toEqual({
      kind: 'currency',
      decimals: 2,
      thousands: false,
      currencySymbol: long.slice(0, MAX_CURRENCY_SYMBOL_LENGTH),
    });
    expect(normalizeNumberFormat({ kind: 'currency', decimals: 2, thousands: false }).currencySymbol).toBe(
      '$',
    );
    expect(
      normalizeNumberFormat({ kind: 'percent', decimals: 0, thousands: false, currencySymbol: '¥' })
        .currencySymbol,
    ).toBeUndefined();
  });

  it('numberFormatsEqual treats undefined on both sides as equal and compares currencySymbol only for currency', () => {
    expect(numberFormatsEqual(undefined, undefined)).toBe(true);
    expect(numberFormatsEqual(undefined, { kind: 'number', decimals: 0, thousands: false })).toBe(false);
    const a: NumberFormat = { kind: 'number', decimals: 2, thousands: true };
    const b: NumberFormat = { kind: 'number', decimals: 2, thousands: true, currencySymbol: 'ignored' };
    expect(numberFormatsEqual(a, b)).toBe(true);
    const currencyA: NumberFormat = { kind: 'currency', decimals: 2, thousands: false, currencySymbol: '$' };
    const currencyB: NumberFormat = { kind: 'currency', decimals: 2, thousands: false, currencySymbol: '¥' };
    expect(numberFormatsEqual(currencyA, currencyB)).toBe(false);
  });
});

describe('formatCellNumber', () => {
  it('renders "number" with a fixed decimal count and no separator by default', () => {
    expect(formatCellNumber(1234.5, { kind: 'number', decimals: 2, thousands: false })).toBe('1234.50');
    expect(formatCellNumber(1234.5, { kind: 'number', decimals: 0, thousands: false })).toBe('1235');
  });

  it('renders "number" with a thousands separator when requested', () => {
    expect(formatCellNumber(1234567.891, { kind: 'number', decimals: 2, thousands: true })).toBe(
      '1,234,567.89',
    );
  });

  it('renders "percent" by multiplying by 100 and appending %', () => {
    expect(formatCellNumber(0.4567, { kind: 'percent', decimals: 1, thousands: false })).toBe('45.7%');
    expect(formatCellNumber(1, { kind: 'percent', decimals: 0, thousands: false })).toBe('100%');
  });

  it('renders "currency" with the symbol before the digits, after any minus sign', () => {
    expect(
      formatCellNumber(1234.5, { kind: 'currency', decimals: 2, thousands: true, currencySymbol: '$' }),
    ).toBe('$1,234.50');
    expect(
      formatCellNumber(-1234.5, { kind: 'currency', decimals: 2, thousands: true, currencySymbol: '$' }),
    ).toBe('-$1,234.50');
  });

  it('defaults the currency symbol to "$" when none is stored', () => {
    expect(formatCellNumber(5, { kind: 'currency', decimals: 0, thousands: false })).toBe('$5');
  });

  it('supports a non-ASCII currency symbol', () => {
    expect(
      formatCellNumber(1000, { kind: 'currency', decimals: 0, thousands: true, currencySymbol: '¥' }),
    ).toBe('¥1,000');
  });
});

describe('a number format with a code', () => {
  const coded = (code: string): NumberFormat => ({ kind: 'number', decimals: 2, thousands: false, code });
  const number = (value: number) => ({ type: 'number', value }) as const;
  const text = (value: string) => ({ type: 'string', value }) as const;

  it('shows what the code says, and the rest of the format when it cannot', () => {
    expect(formatCellNumber(-1980, coded('#,##0"円";[Red]-#,##0"円"'))).toBe('-1,980円');
    expect(formatCellNumber(1.5, coded('qq0'))).toBe('1.50');
    expect(formatCellNumber(-1, { ...coded('yyyy/m/d'), decimals: 0 })).toBe('-1'); // no such date
  });

  it('draws text with its section for text, and dates written as text as dates', () => {
    expect(formatCellText('山田', coded('@"様"'))).toBe('山田様');
    expect(formatCellText('山田', coded('#,##0"円"'))).toBeNull();
    expect(formatCellText('2026/12/24', coded('m"月"d"日";@'))).toBe('12月24日');
    expect(formatCellText('2026/12/24', coded('h:mm;@'))).toBeNull();
    expect(formatCellText('2026/12/24', coded('0"個"'))).toBeNull();
  });

  it('gives the color of the text, between a conditional format and the cell’s own', () => {
    const drawn = drawnByCode(number(-1), coded('0;[Red]-0'));
    expect(shownTextColor(drawn, { textColor: '#123456' })).toBe('#ff0000');
    expect(shownTextColor(drawn, { ruleTextColor: '#00aa00', textColor: '#00aa00' })).toBe('#00aa00');
    expect(shownTextColor(drawnByCode(number(1), coded('0;[Red]-0')), { textColor: '#123456' })).toBe(
      '#123456',
    );
    expect(shownTextColor(null, null)).toBe('');
    expect(drawnByCode({ type: 'boolean', value: true }, coded('[Red]0'))).toBeNull();
  });

  it('leaves the number as it is for sorting and for the figures of a selection', () => {
    expect(valueText(number(1980), coded('#,##0"円"'))).toBe('1980');
    expect(valueText(number(1980), { kind: 'number', decimals: 0, thousands: true })).toBe('1980');
    expect(valueText(number(46380), coded('yyyy"年";@'))).toBe('2026年');
    expect(sortText(number(46380), coded('yyyy"年";@'))).toBe('46380');
    expect(sortText(text('2026/12/24'), coded('m/d;@'))).toBe('46380');
    expect(sortText(text('2026/12/24'), undefined)).toBe('2026/12/24');
  });

  it('is kept by normalizeNumberFormat within its length, and makes formats differ', () => {
    expect(normalizeNumberFormat(coded('0"個"')).code).toBe('0"個"');
    expect(normalizeNumberFormat(coded('')).code).toBeUndefined();
    expect(normalizeNumberFormat(coded('0'.repeat(256))).code).toBeUndefined();
    expect(numberFormatsEqual(coded('0"個"'), coded('0"本"'))).toBe(false);
    expect(numberFormatsEqual(coded('0"個"'), coded('0"個"'))).toBe(true);
  });
});

describe('RsfDocument display value with a number format', () => {
  it('getDisplayValue renders a formatted numeric cell, formula or literal alike', () => {
    const { doc } = openRsfSheet([['1234.5', '=A1*2']]);
    doc.setCellStyleOn(undefined, 0, 0, {
      numberFormat: { kind: 'currency', decimals: 2, thousands: true, currencySymbol: '$' },
    });
    doc.setCellStyleOn(undefined, 0, 1, { numberFormat: { kind: 'number', decimals: 1, thousands: false } });
    expect(doc.getDisplayValue(0, 0)).toBe('$1,234.50');
    expect(doc.getDisplayValue(0, 1)).toBe('2469.0');
  });

  it('leaves text, boolean, blank, and error values untouched by a numberFormat', () => {
    const { doc } = openRsfSheet([['hello', '=1/0']]);
    doc.setCellStyleOn(undefined, 0, 0, { numberFormat: { kind: 'number', decimals: 2, thousands: false } });
    doc.setCellStyleOn(undefined, 0, 1, { numberFormat: { kind: 'number', decimals: 2, thousands: false } });
    expect(doc.getDisplayValue(0, 0)).toBe('hello');
    expect(doc.getDisplayValue(0, 1)).toBe('#DIV/0!');
  });

  it('a cell with no numberFormat renders exactly as before', () => {
    const { doc } = openRsfSheet([['1234.5']]);
    expect(doc.getDisplayValue(0, 0)).toBe('1234.5');
  });
});

describe('RSF codec: number formats', () => {
  const base: RsfData = {
    name: 'Sheet1',
    delimiter: ',',
    rowCount: 4,
    columnCount: 4,
    cells: [[0, 0, '1234.5']],
  };

  it('round-trips number, percent, and currency formats', () => {
    const withFormats: RsfData = {
      ...base,
      styles: [
        [0, 0, { numberFormat: { kind: 'number', decimals: 2, thousands: true } }],
        [1, 1, { numberFormat: { kind: 'percent', decimals: 0, thousands: false } }],
        [
          2,
          2,
          {
            bold: true,
            numberFormat: { kind: 'currency', decimals: 2, thousands: true, currencySymbol: '¥' },
          },
        ],
      ],
    };
    const bytes = encodeRsf(withFormats);
    const decoded = decodeRsf(bytes);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.data.styles).toEqual(withFormats.styles);
  });

  it('round-trips a code, one it cannot read included, and refuses one that is no text', () => {
    const coded = (code: string): RsfData => ({
      ...base,
      styles: [[0, 0, { numberFormat: { kind: 'number', decimals: 2, thousands: false, code } }]],
    });
    for (const code of ['#,##0;[Red]-#,##0', 'qq0']) {
      const decoded = decodeRsf(encodeRsf(coded(code)));
      expect(decoded.ok && decoded.data.styles).toEqual(coded(code).styles);
    }
    for (const bad of [5, '', '0'.repeat(256)]) {
      const tree = rsfTree(encodeRsf(coded('0"個"')));
      tree.sheets[0].looks[0].style.numberFormat.code = bad;
      const decoded = decodeRsf(rsfFromTree(tree));
      expect(decoded.ok).toBe(false);
    }
  });

  it('styles without a number format round-trip without a numberFormat key', () => {
    const decoded = decodeRsf(encodeRsf({ ...base, styles: [[0, 0, { italic: true }]] }));
    expect(decoded.ok).toBe(true);
    if (decoded.ok) expect(decoded.data.styles?.[0][2].numberFormat).toBeUndefined();
  });

  it('rejects an unknown number-format kind as bad-shape rather than guessing', () => {
    const tree = rsfTree(
      encodeRsf({
        ...base,
        styles: [[0, 0, { numberFormat: { kind: 'number', decimals: 0, thousands: false } }]],
      }),
    );
    tree.sheets[0].looks[0].style.numberFormat.kind = 'scientific';
    const decoded = decodeRsf(rsfFromTree(tree));
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(decoded.error).toBe('bad-shape');
  });

  it('rejects out-of-range decimals as bad-shape', () => {
    const tree = rsfTree(
      encodeRsf({
        ...base,
        styles: [[0, 0, { numberFormat: { kind: 'number', decimals: 0, thousands: false } }]],
      }),
    );
    tree.sheets[0].looks[0].style.numberFormat.decimals = 99;
    const decoded = decodeRsf(rsfFromTree(tree));
    expect(decoded.ok).toBe(false);
  });
});

describe('FormatCommands.promptNumberFormat via Commands', () => {
  it('applies the chosen format to every visible cell in the selection', async () => {
    const format: NumberFormat = { kind: 'percent', decimals: 1, thousands: false };
    const ui = editingUi({ chooseNumberFormat: vi.fn(async () => ({ action: 'apply' as const, format })) });
    const { commands, tab, doc, state } = openRsfSheet(
      [
        ['1', '2'],
        ['3', '4'],
      ],
      ui,
    );
    state.setSelection(tab, { row: 0, col: 0 }, { row: 1, col: 1 });
    expect(await commands.promptNumberFormat(tab)).toBe(true);
    expect(doc.getStyle(0, 0)?.numberFormat).toEqual(format);
    expect(doc.getStyle(1, 1)?.numberFormat).toEqual(format);
  });

  it('"Clear" removes the format without touching the cell value', async () => {
    const ui = editingUi({ chooseNumberFormat: vi.fn(async () => ({ action: 'clear' as const })) });
    const { commands, tab, doc, state } = openRsfSheet([['5']], ui);
    doc.setCellStyleOn(undefined, 0, 0, {
      bold: true,
      numberFormat: { kind: 'number', decimals: 2, thousands: false },
    });
    state.setSelection(tab, { row: 0, col: 0 }, null);
    expect(await commands.promptNumberFormat(tab)).toBe(true);
    expect(doc.getStyle(0, 0)).toEqual({ bold: true });
    expect(doc.getValue(0, 0)).toBe('5');
  });

  it('hands the dialog the top-left cell’s number for the preview, or null when it holds none', async () => {
    const choose = vi.fn(async () => null);
    const { commands, tab, state } = openRsfSheet(
      [['=2*3.5', 'text']],
      editingUi({ chooseNumberFormat: choose }),
    );
    state.setSelection(tab, { row: 0, col: 0 }, { row: 0, col: 1 });
    await commands.promptNumberFormat(tab);
    expect(choose).toHaveBeenLastCalledWith(null, 7, { sample: 7, language: 'en' });
    state.setSelection(tab, { row: 0, col: 1 }, null);
    await commands.promptNumberFormat(tab);
    expect(choose).toHaveBeenLastCalledWith(null, null, { sample: null, language: 'en', text: 'text' });
  });

  it('does nothing when the dialog is cancelled', async () => {
    const ui = editingUi({ chooseNumberFormat: vi.fn(async () => null) });
    const { commands, tab, doc, state } = openRsfSheet([['5']], ui);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    expect(await commands.promptNumberFormat(tab)).toBe(false);
    expect(doc.getStyle(0, 0)).toBeNull();
  });

  it('is a no-op on a plain CSV tab', async () => {
    const ui = editingUi({
      chooseNumberFormat: vi.fn(async () => ({
        action: 'apply' as const,
        format: { kind: 'number' as const, decimals: 2, thousands: false },
      })),
    });
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    const tab = state.addTab('t.csv', csvDoc('a,b\n'), null);
    state.setSelection(tab, { row: 0, col: 0 }, { row: 0, col: 1 });
    expect(commands.isEnabled('format.numberFormat')).toBe(false);
    expect(await commands.promptNumberFormat(tab)).toBe(false);
  });

  it('clearFormatting also removes a numberFormat', () => {
    const { commands, tab, doc, state } = openRsfSheet([['5']]);
    doc.setCellStyleOn(undefined, 0, 0, { numberFormat: { kind: 'currency', decimals: 2, thousands: true } });
    state.setSelection(tab, { row: 0, col: 0 }, null);
    expect(commands.clearFormatting(tab)).toBe(true);
    expect(doc.getStyle(0, 0)).toBeNull();
  });

  it('applying a number format is undoable and redoable as one atomic entry', async () => {
    const format: NumberFormat = { kind: 'number', decimals: 3, thousands: true };
    const ui = editingUi({ chooseNumberFormat: vi.fn(async () => ({ action: 'apply' as const, format })) });
    const { commands, tab, doc, state } = openRsfSheet([['1']], ui);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.promptNumberFormat(tab);
    expect(doc.getStyle(0, 0)?.numberFormat).toEqual(format);
    state.undo(tab);
    expect(doc.getStyle(0, 0)).toBeNull();
    state.redo(tab);
    expect(doc.getStyle(0, 0)?.numberFormat).toEqual(format);
  });
});

describe('number format presets (Ctrl+Shift+1 / 4 / 5)', () => {
  it('applies number, percent, and locale-dependent currency presets to the selection', async () => {
    const { commands, tab, doc, state } = openRsfSheet([['1234.5', '0.25']], editingUi());
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('format.presetNumber');
    expect(doc.getStyle(0, 0)?.numberFormat).toEqual({ kind: 'number', decimals: 2, thousands: true });

    state.setSelection(tab, { row: 0, col: 1 }, null);
    await commands.run('format.presetPercent');
    expect(doc.getStyle(0, 1)?.numberFormat).toEqual({ kind: 'percent', decimals: 0, thousands: false });

    state.setSelection(tab, { row: 0, col: 0 }, null);
    setLocale('en');
    await commands.run('format.presetCurrency');
    expect(doc.getStyle(0, 0)?.numberFormat).toEqual({
      kind: 'currency',
      decimals: 2,
      thousands: true,
      currencySymbol: '$',
    });
    setLocale('ja');
    await commands.run('format.presetCurrency');
    expect(doc.getStyle(0, 0)?.numberFormat).toEqual({
      kind: 'currency',
      decimals: 0,
      thousands: true,
      currencySymbol: '¥',
    });
    setLocale('en');
    expect(doc.getValue(0, 0)).toBe('1234.5');
  });

  it('is disabled on a plain CSV tab', () => {
    const state = new AppState();
    const commands = new Commands(state, editingUi(), document);
    const tab = state.addTab('t.csv', csvDoc('a,b\n'), null);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    expect(commands.isEnabled('format.presetNumber')).toBe(false);
  });
});
