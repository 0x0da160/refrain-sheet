// SPDX-License-Identifier: MIT
/**
 * Number format codes (`format-code.ts` reads them, `format-draw.ts` draws
 * them). The expected texts follow what spreadsheet applications show for
 * the same code and value.
 */
import { describe, expect, it } from 'vitest';
import {
  MAX_FORMAT_CODE_LENGTH,
  readFormatCode,
  tidyFormatCode,
} from '../../../src/core/formula/format-code';
import { drawWithCode, fixedDigits, generalNumber, showsDay } from '../../../src/core/formula/format-draw';

const drawn = (code: string, value: number | string, language: 'en' | 'ja' = 'en'): string | null =>
  drawWithCode(value, code, language)?.text ?? null;

/** 2026-12-24 (a Thursday) 15:07:09.25. */
const MOMENT = 46380 + (15 * 3600 + 7 * 60 + 9.25) / 86400;

describe('numbers', () => {
  it.each<[string, number, string]>([
    ['0', 1234.5, '1235'],
    ['0.00', 1.005, '1.01'], // rounded from the digits a person sees, as ROUND does
    ['0.00', -2.675, '-2.68'],
    ['#,##0', 1234567.8, '1,234,568'],
    ['#,##0.0#', 1234.5, '1,234.5'],
    ['#.##', 0.5, '.5'],
    ['#', 0, ''],
    ['???.??', 1.5, '  1.5 '],
    ['00000', 42, '00042'],
    ['000-0000', 1600022, '160-0022'],
    ['00-0000-0000', 312345678, '03-1234-5678'],
    ['#,##0,', 1234567, '1,235'],
    ['0.0,,"M"', 1234567, '1.2M'],
    ['0%', 0.285, '29%'],
    ['0.0%', -0.045, '-4.5%'],
    ['#,##0"円"', -1980, '-1,980円'],
    ['0"kg"', 5, '5kg'],
    ['\\#0', 5, '#5'],
    ['0.00E+00', 12345.678, '1.23E+04'],
    ['0.00E-00', 0.00012345, '1.23E-04'],
    ['##0.0E+0', 12345678, '12.3E+6'],
    ['General', 0.1, '0.1'],
    ['General"個"', 12.5, '12.5個'],
    // General has eleven characters, and a power of ten for what does not fit into them.
    ['General', 1.2345678919, '1.234567892'],
    ['General', 12345678901, '12345678901'],
    ['General', -112345900000, '-1.12346E+11'],
    ['General', 0.000000001, '0.000000001'],
    ['General', 0.0000123456789, '1.23457E-05'],
    ['General', 0.000123456789, '0.000123457'],
    ['0.0e+0', 123456, '1.2e+5'],
    ['#.#" x "e-#', 0.000012345, '1.2 x e-5'],
    ['##0.0E+0', 0, '0.0E+0'],
    ['[<-10]0" low"', -11, '-11 low'],
    ['"none"', 5, 'none'],
  ])('%s of %d is %s', (code, value, text) => {
    expect(drawn(code, value)).toBe(text);
  });

  it('takes the section for the sign of the number', () => {
    const code = '#,##0;[Red](#,##0);"-"';
    expect(drawWithCode(1234, code, 'en')).toMatchObject({ text: '1,234', color: null });
    expect(drawWithCode(-1234, code, 'en')).toMatchObject({ text: '(1,234)', color: '#ff0000' });
    expect(drawWithCode(0, code, 'en')).toMatchObject({ text: '-', color: null });
    expect(drawn('0;-0;', 0)).toBe('');
    expect(drawn('0;-0;;@', 0)).toBe('');
  });

  it('takes the section whose condition the number meets', () => {
    const code = '[Blue][>=100]"A "0;[Red][<60]"C "0;"B "0';
    expect(drawWithCode(100, code, 'en')).toMatchObject({ text: 'A 100', color: '#0000ff' });
    expect(drawWithCode(45, code, 'en')).toMatchObject({ text: 'C 45', color: '#ff0000' });
    expect(drawWithCode(75, code, 'en')).toMatchObject({ text: 'B 75', color: null });
    expect(drawn('[<=9999999]000-0000;00-0000-0000', 1600022)).toBe('160-0022');
    expect(drawn('[<=9999999]000-0000;00-0000-0000', 312345678)).toBe('03-1234-5678');
  });

  it('gives colors by name, by Japanese name and by number, black as the usual color', () => {
    const color = (code: string): string | null | undefined => drawWithCode(1, code, 'en')?.color;
    expect(color('[Green]0')).toBe('#00ff00');
    expect(color('[赤]0')).toBe('#ff0000');
    expect(color('[Color10]0')).toBe('#008000');
    expect(color('[色3]0')).toBe('#ff0000');
    expect(color('[Black]0')).toBe('');
    expect(color('0')).toBeNull();
  });

  it('leaves gaps, and says where the cell is filled', () => {
    expect(drawWithCode(1234, '_ "¥"* #,##0_ ', 'en')).toMatchObject({
      text: ' ¥1,234 ',
      color: null,
      fill: { at: 2, text: ' ' },
    });
    expect(drawWithCode(5, '*-0', 'en')).toMatchObject({ text: '5', fill: { at: 0, text: '-' } });
    // The minus sign goes before the filler.
    expect(drawWithCode(-5, '*-0', 'en')).toMatchObject({ text: '-5', fill: { at: 1, text: '-' } });
  });
});

describe('fractions', () => {
  it.each<[string, number, string]>([
    ['# ?/?', 1.25, '1 1/4'],
    ['# ?/?', 0.3333, ' 1/3'],
    ['# ?/?', 3, '3    '],
    ['# ??/??', 0.0625, '  1/16'],
    ['# ?/8', 2.375, '2 3/8'],
    ['?/?', 1.25, '5/4'],
    ['# ?/?', -1.25, '-1 1/4'],
  ])('%s of %d is "%s"', (code, value, text) => {
    expect(drawn(code, value)).toBe(text);
  });
});

describe('dates and times', () => {
  it.each<[string, number, string]>([
    ['yyyy/m/d', MOMENT, '2026/12/24'],
    ['d-mmm-yy', MOMENT, '24-Dec-26'],
    ['dddd, mmmm d', MOMENT, 'Thursday, December 24'],
    ['mmmmm', MOMENT, 'D'],
    ['yyyy/m/d(aaa)', MOMENT, '2026/12/24(木)'],
    ['h:mm AM/PM', MOMENT, '3:07 PM'],
    ['hh:mm:ss.00', MOMENT, '15:07:09.25'],
    ['mm:ss.0', 0.0012345, '01:46.7'],
    ['[h]:mm:ss', 1.5, '36:00:00'],
    ['[mm]:ss', 0.0625, '90:00'],
    ['[$-411]ggge"年"m"月"d"日"', 43586, '令和1年5月1日'],
    ['[$-ja-JP-x-gannen]ggge"年"m"月"d"日";@', 43586, '令和元年5月1日'],
    ['[$-ja-JP-x-gannen]ggge"年"', 43831, '令和2年'],
    ['ge.m.d', 32516, 'H1.1.8'],
    ['[$-411]AM/PM h"時"mm"分"', 0.75, '午後 6時00分'],
    ['[$-411]ddd', MOMENT, '木'],
    ['[$-409]ddd', MOMENT, 'Thu'],
    ['[$-407]d. mmmm yyyy', MOMENT, '24. Dezember 2026'],
    ['s:m', MOMENT, '9:7'],
    ['h:mm:ss m/d', MOMENT, '15:07:09 12/24'],
    ['h:mm a/p', MOMENT, '3:07 p'],
    ['h:mm A/P', MOMENT, '3:07 P'],
    ['[h]" (h: "h")"', 1.5, '36 (h: 36)'],
  ])('%s of %d is %s', (code, value, text) => {
    expect(drawn(code, value)).toBe(text);
  });

  it('cannot draw a date before 1900, but takes a section for it', () => {
    expect(drawn('yyyy/m/d', -1)).toBeNull();
    expect(drawn('yyyy/m/d;"none"', -1)).toBe('none');
  });

  it('knows whether a code shows the day', () => {
    expect(showsDay('yyyy/m/d h:mm')).toBe(true);
    expect(showsDay('h:mm')).toBe(false);
    expect(showsDay('[h]:mm')).toBe(false);
    expect(showsDay('0.00')).toBe(false);
    expect(showsDay('qq')).toBe(false);
  });
});

describe('Japanese digits', () => {
  it.each<[string, number, string]>([
    ['[DBNum1]General', 1234, '千二百三十四'],
    ['[DBNum2]General', 1234, '壱阡弐百参拾四'],
    ['[DBNum1]#,##0', 1234, '一,二三四'],
    ['[DBNum3]0', 25, '２５'],
    ['[DBNum1][$-411]ggge"年"m"月"d"日"', 46380, '令和八年十二月二十四日'],
  ])('%s of %d is %s', (code, value, text) => {
    expect(drawn(code, value)).toBe(text);
  });
});

describe('text', () => {
  it('goes through the section for text, and otherwise shows as it is', () => {
    expect(drawn('@"様"', '山田')).toBe('山田様');
    expect(drawn('0;-0;0;"「"@"」"', '山田')).toBe('「山田」');
    expect(drawn('#,##0', 'abc')).toBe('abc');
    expect(drawWithCode('目次', '@*.', 'en')).toMatchObject({ text: '目次', fill: { at: 2, text: '.' } });
    expect(drawWithCode('x', '0;0;0;[Red]@', 'en')?.color).toBe('#ff0000');
    expect(drawn('0;0;0;', 'hidden')).toBe('');
  });

  it('draws a number under a code for text only', () => {
    expect(drawn('@', 1.5)).toBe('1.5');
    expect(drawn('@"様"', 12)).toBe('12様');
  });
});

describe('codes that cannot be read', () => {
  it.each([
    'qq0', // letters that mean nothing
    '0;0;0;@;0', // five sections
    '0"unclosed',
    '0_', // nothing after the sign that needs something
    '0\\',
    '0*',
    '[Red',
    '[Reddish]0',
    '[$-60401]yyyy', // another calendar
    '0.0.0E',
    '@;0',
  ])('%s', (code) => {
    expect(readFormatCode(code)).toBeNull();
    expect(drawWithCode(1, code, 'en')).toBeNull();
  });

  it('reads no code longer than a file may hold', () => {
    expect(readFormatCode('0'.repeat(MAX_FORMAT_CODE_LENGTH))).not.toBeNull();
    expect(readFormatCode('0'.repeat(MAX_FORMAT_CODE_LENGTH + 1))).toBeNull();
  });
});

describe('tidyFormatCode', () => {
  it.each([
    ['#,##0円', '#,##0"円"'],
    ['yyyy年m月d日', 'yyyy"年"m"月"d"日"'],
    ['#,##0"円"', '#,##0"円"'],
    ['#,##0;[赤]-#,##0', '#,##0;[Red]-#,##0'],
    ['[色10]0', '[Color10]0'],
    ['G/標準', 'General'],
    ['G/標準個', 'General"個"'],
    ['0!個', '0\\個'],
    ['0"円', '0"円"'],
    ['0"', '0""'],
    ['  0.00 ', '0.00'],
    ['_(* 0_)', '_(* 0_)'],
  ])('%s is written %s', (typed, code) => {
    expect(tidyFormatCode(typed)).toBe(code);
    expect(tidyFormatCode(code)).toBe(code);
    expect(readFormatCode(code)).not.toBeNull();
  });
});

describe('digits that stand together', () => {
  // Text among the digits, even none, has them drawn one by one.
  const PAIRS = [
    ['0', '0""'],
    ['#,##0', '#,##""0'],
    ['#,##0.00', '#,##0.0""0'],
    ['#,###', '#,##""#'],
    ['00000', '0000""0'],
    ['0,000.0', '0,00""0.0'],
    ['##', '#""#'],
    ['.00', '.0""0'],
    ['0.', '0"".'],
    ['0.00%', '0.0""0%'],
    ['#,##0,', '#,##""0,'],
    ['"¥"#,##0_);[Red]("¥"#,##0)', '"¥"#,##""0_);[Red]("¥"#,##""0)'],
    ['* #,##0.0"個"', '* #,##""0.0"個"'],
    ['[DBNum3]#,##0.0', '[DBNum3]#,##""0.0'],
  ];
  const NUMBERS = [
    0,
    0.4,
    0.5,
    1.005,
    2.675,
    7,
    999.995,
    1234.5,
    99_999.999,
    1234567.891,
    1e11 / 3,
    5e14 / 7,
  ];

  it.each(PAIRS)('%s is drawn like one by one', (together, apart) => {
    for (const value of [...NUMBERS, ...NUMBERS.map((n) => -n), 1e15, 1e21, 1e-9]) {
      expect(drawWithCode(value, together, 'en'), String(value)).toEqual(drawWithCode(value, apart, 'en'));
    }
  });
});

describe('General', () => {
  it('shows a number as it is where there is room for it, and rounds it otherwise', () => {
    const shown = [0, 7, 0.1, 1234.5, 99_999_999_999, 0.123456789, 0.00001].map((n) => generalNumber(n));
    expect(shown).toEqual(['0', '7', '0.1', '1234.5', '99999999999', '0.123456789', '0.00001']);
    const rounded = [0.1 + 0.2, 1 / 3, 1e11, 123456789.123, 0.0000123456].map((n) => generalNumber(n));
    expect(rounded).toEqual(['0.3', '0.333333333', '1E+11', '123456789.1', '1.23456E-05']);
    // A wide place shows no more than the 15 digits a number has.
    expect(generalNumber(64209154428.57143, 17)).toBe('64209154428.5714');
  });
});

describe('fixedDigits', () => {
  it('rounds the 15 digits of a number, however large or small', () => {
    const text = (value: number, places: number): string => {
      const { whole, decimals } = fixedDigits(value, places);
      return decimals === '' ? whole : `${whole}.${decimals}`;
    };
    expect(text(0.5, 0)).toBe('1');
    expect(text(2.5, 0)).toBe('3');
    expect(text(1.005, 2)).toBe('1.01');
    expect(text(0.1 + 0.2, 1)).toBe('0.3');
    expect(text(1e21, 0)).toBe('1000000000000000000000');
    expect(text(5e-324, 3)).toBe('0.000');
    expect(text(999999.9999999999, 2)).toBe('1000000.00');
    expect(text(0, 2)).toBe('0.00');
  });
});
