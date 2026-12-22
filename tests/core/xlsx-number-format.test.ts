// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  builtInFormatCode,
  numberFormatCode,
  readNumberFormat,
} from '../../src/core/interchange/xlsx/number-format';
import { formatCellValue } from '../../src/core/workbook/cell-number-format';
import type { NumberFormat } from '../../src/core/workbook/cell-style';

const shown = (code: string, value: number, language: 'ja' | 'en' = 'ja'): string => {
  const { format } = readNumberFormat(code, language);
  return formatCellValue({ type: 'number', value }, format ?? undefined, language);
};

/** 2026-12-22 09:05:07, a Tuesday. */
const MOMENT = 46378 + (9 * 3600 + 5 * 60 + 7) / 86400;

describe('number format codes read from a file', () => {
  it.each([
    ['General', 1234.5, '1234.5'],
    ['G/標準', 1234.5, '1234.5'],
    ['0', 1234.5, '1235'],
    ['0.00', 1234.5, '1234.50'],
    ['#,##0', 1234567, '1,234,567'],
    ['#,##0.0;-#,##0.0', -1234.56, '-1,234.6'],
    ['0.0%', 0.256, '25.6%'],
    ['"¥"#,##0;"¥"\\-#,##0', 5000, '¥5,000'],
    ['[$$-409]#,##0.00', 12.5, '$12.50'],
    ['[$€-2] #,##0.00', 12.5, '€ 12.50'],
    ['yyyy/mm/dd', MOMENT, '2026/12/22'],
    ['yyyy"年"m"月"d"日"', MOMENT, '2026年12月22日'],
    ['[$-411]ggge"年"m"月"d"日"', MOMENT, '令和8年12月22日'],
    // The computer's own long date, whatever the code after it says.
    ['[$-F800]dddd\\,\\ mmmm\\ dd\\,\\ yyyy', MOMENT, '2026年12月22日'],
    ['h:mm:ss', MOMENT, '9:05:07'],
    ['h:mm AM/PM', 0.75, '6:00 PM'],
    ['[h]:mm', 1.5, '36:00'],
    ['m/d(aaa)', MOMENT, '12/22(火)'],
  ])('%s', (code, value, text) => {
    expect(shown(code, value)).toBe(text);
    expect(readNumberFormat(code, 'ja').exact(value)).toBe(true);
  });

  it('says when a number does not show as it did', () => {
    // Negative numbers in red, in parentheses, in thousands, as a fraction, or in scientific notation.
    expect(readNumberFormat('#,##0;[Red]-#,##0', 'ja').exact(-1)).toBe(false);
    expect(readNumberFormat('#,##0;[Red]-#,##0', 'ja').exact(1)).toBe(true);
    expect(readNumberFormat('#,##0;(#,##0)', 'ja').exact(-5)).toBe(false);
    expect(readNumberFormat('#,##0,"千円"', 'ja').exact(5000)).toBe(false);
    expect(readNumberFormat('# ?/?', 'ja').exact(0.5)).toBe(false);
    expect(readNumberFormat('0.00E+00', 'ja').exact(12345)).toBe(false);
  });

  it('gives a date it cannot draw exactly a plain date', () => {
    const { isDate, format } = readNumberFormat('[Red]yyyy-mm', 'ja');
    expect(isDate).toBe(true);
    expect(format?.dateFormat).toBeDefined();
  });

  it('keeps text as it is under the text format and any number format', () => {
    expect(readNumberFormat('@', 'ja')).toMatchObject({ format: null, textExact: true });
    expect(readNumberFormat('#,##0', 'ja').textExact).toBe(true);
    expect(readNumberFormat('@"様"', 'ja').textExact).toBe(false);
  });

  it('knows the built-in ids, those that depend on the language included', () => {
    expect(builtInFormatCode(14, 'ja')).toBe('yyyy/m/d');
    expect(builtInFormatCode(14, 'en')).toBe('m/d/yyyy');
    expect(builtInFormatCode(4, 'en')).toBe('#,##0.00');
    expect(builtInFormatCode(0, 'en')).toBeNull();
    expect(builtInFormatCode(150, 'en')).toBeNull();
  });

  it('does not choke on codes that make no sense', () => {
    for (const code of [
      '',
      ';;;',
      '"unclosed',
      '[',
      '[[[',
      ']',
      '\\',
      '_',
      '*',
      '@@@',
      '0'.repeat(5000),
      'yyyy'.repeat(500),
    ]) {
      expect(() => shown(code, 12.5)).not.toThrow();
    }
  });
});

describe('number formats written as codes', () => {
  const number = (more: Partial<NumberFormat>): NumberFormat => ({
    kind: 'number',
    decimals: 0,
    thousands: false,
    ...more,
  });
  it.each<[NumberFormat, string]>([
    [number({}), '0'],
    [number({ decimals: 2, thousands: true }), '#,##0.00'],
    [number({ kind: 'percent', decimals: 1 }), '0.0%'],
    [number({ kind: 'currency', thousands: true, currencySymbol: '¥' }), '"¥"#,##0'],
    [number({ kind: 'currency', currencySymbol: 'a"b' }), '\\a\\"\\b0'],
    [number({ dateFormat: 'yyyy-mm-dd' }), 'yyyy-mm-dd'],
    [number({ dateFormat: 'yyyy年m月d日' }), 'yyyy"年"m"月"d"日"'],
    [number({ dateFormat: 'ggge年' }), '[$-411]ggge"年"'],
    [number({ dateFormat: '[h]:mm' }), '[h]:mm'],
  ])('%o', (format, code) => {
    expect(numberFormatCode(format, 'ja')).toBe(code);
    const again = readNumberFormat(code, 'ja').format;
    for (const value of [0, 0.5, 1234.567, 46378.25]) {
      const text = (f: NumberFormat | null): string =>
        formatCellValue({ type: 'number', value }, f ?? undefined, 'ja');
      expect(text(again)).toBe(text(format));
    }
  });

  it('writes a weekday as the language of the workbook shows it', () => {
    const format = number({ dateFormat: 'm/d (ddd)' });
    expect(numberFormatCode(format, 'en')).toBe('m/d (ddd)');
    expect(numberFormatCode(format, 'ja')).toBe('[$-411]m/d (aaa)');
  });
});
