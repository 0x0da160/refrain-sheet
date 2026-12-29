// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  builtInFormatCode,
  numberFormatCode,
  readNumberFormat,
} from '../../../../src/core/interchange/xlsx/number-format';
import { formatCellValue } from '../../../../src/core/workbook/cell/number-format';
import type { NumberFormat } from '../../../../src/core/workbook/cell/style';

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
    ['h:mm a/p', 0.75, '6:00 p'],
    ['h:mm A/P', 0.25, '6:00 A'],
    ['[h]:mm', 1.5, '36:00'],
    ['m/d(aaa)', MOMENT, '12/22(火)'],
  ])('%s', (code, value, text) => {
    expect(shown(code, value)).toBe(text);
    expect(readNumberFormat(code, 'ja').exact(value)).toBe(true);
  });

  it.each([
    ['#,##0;[Red]-#,##0', -1234.5, '-1,235'],
    ['#,##0_);(#,##0)', -5, '(5)'],
    ['#,##0"円"', 1980, '1,980円'],
    ['#,##0,"千円"', 5000, '5千円'],
    ['# ?/?', 0.5, ' 1/2'],
    ['0.00E+00', 12345, '1.23E+04'],
    ['00000', 42, '00042'],
    ['"¥"#,##0;"¥"\\-#,##0', -5000, '¥-5,000'],
    ['0.000000000000', 1.5, '1.500000000000'],
    ['General"個"', 12.5, '12.5個'],
    ['[Red]yyyy-mm', MOMENT, '2026-12'],
    ['mm:ss.0', 0.5, '00:00.0'],
    ['[$-411]AM/PM h:mm', 0.75, '午後 6:00'],
    ['yyyy/m/d;"-"', -1, '-'],
    // Plain names of days are English in a file, whatever the workbook's language is.
    ['ddd', MOMENT, 'Tue'],
    ['[$-407]mmmm', MOMENT, 'Dezember'],
  ])('%s, which no simple format says, with its code', (code, value, text) => {
    const read = readNumberFormat(code, 'ja');
    expect(read.format?.code).toBe(code);
    expect(shown(code, value)).toBe(text);
    expect(read.exact(value)).toBe(true);
    expect(numberFormatCode(read.format!, 'ja')).toBe(code);
  });

  it.each([
    ['#,##0', { kind: 'number', decimals: 0, thousands: true }],
    ['#,##0.0;-#,##0.0', { kind: 'number', decimals: 1, thousands: true }],
    ['"¥"#,##0;-"¥"#,##0', { kind: 'currency', decimals: 0, thousands: true, currencySymbol: '¥' }],
    ['0.0%', { kind: 'percent', decimals: 1, thousands: false }],
    ['yyyy/m/d;@', { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy/m/d' }],
    ['[$-409]d-mmm-yy;@', { kind: 'number', decimals: 0, thousands: false, dateFormat: 'd-mmm-yy' }],
    ['[$-411]ddd', { kind: 'number', decimals: 0, thousands: false, dateFormat: 'ddd' }],
    ['General', null],
    ['General;-General', null],
    ['@', null],
  ])('%s as the simple format that says the same', (code, format) => {
    expect(readNumberFormat(code, 'ja').format).toEqual(format);
  });

  it('gives a code the nearest simple format too, which older releases show', () => {
    expect(readNumberFormat('#,##0.0;[Red]-#,##0.0', 'ja').format).toMatchObject({
      kind: 'number',
      decimals: 1,
      thousands: true,
    });
    expect(readNumberFormat('[Red]yyyy-mm', 'ja').format?.dateFormat).toBeDefined();
    expect(readNumberFormat('# ?/?', 'ja').format).toMatchObject({ kind: 'number', decimals: 2 });
  });

  it('says when a number does not show as it did', () => {
    // A code the app cannot read: a day name in Arabic digits, and a calendar it does not have.
    const { exact, format } = readNumberFormat('[$-2060401]d/mm/yyyy;@', 'ja');
    expect(format).toMatchObject({ kind: 'number' });
    expect(format?.code).toBeUndefined();
    expect(exact(-1)).toBe(false);
    // The two calendars differ before March 1900, and there is no date below 0.
    expect(readNumberFormat('[Red]yyyy-mm', 'ja').exact(60)).toBe(false);
    expect(readNumberFormat('[Red]yyyy-mm', 'ja').exact(-1)).toBe(false);
    expect(readNumberFormat('[Red]h:mm', 'ja').exact(0.5)).toBe(true);
  });

  it('keeps text as it is under the text format and any number format, or draws it with the code', () => {
    expect(readNumberFormat('@', 'ja')).toMatchObject({ format: null, textExact: true, isText: true });
    expect(readNumberFormat('#,##0', 'ja').textExact).toBe(true);
    const polite = readNumberFormat('@"様"', 'ja');
    expect(polite).toMatchObject({ textExact: true, isText: true, format: { code: '@"様"' } });
    expect(formatCellValue({ type: 'string', value: '山田' }, polite.format!, 'ja')).toBe('山田様');
  });

  it('knows the built-in ids, those that depend on the language included', () => {
    expect(builtInFormatCode(14, 'ja')).toBe('yyyy/m/d');
    expect(builtInFormatCode(14, 'en')).toBe('m/d/yyyy');
    expect(builtInFormatCode(38, 'ja')).toBe('#,##0;[Red]-#,##0');
    expect(builtInFormatCode(38, 'en')).toBe('#,##0_);[Red](#,##0)');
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
    [number({ code: '0"個"' }), '0"個"'],
    [number({ decimals: 1, code: 'qq0' }), '0.0'], // a code only a later release can read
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
