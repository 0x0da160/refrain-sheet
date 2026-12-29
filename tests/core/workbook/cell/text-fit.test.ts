// SPDX-License-Identifier: MIT
/** Texts and numbers that do not fit their cell: what a cell shows of them, and the room they need. */
import { describe, expect, it } from 'vitest';
import { isNoDate } from '../../../../src/core/workbook/cell/number-format';
import type { CellStyle, NumberFormat } from '../../../../src/core/workbook/cell/style';
import {
  heightForText,
  lineHeightOf,
  MAX_CELL_LINES,
  numberInRoom,
  signsInRoom,
  STACKED_STEP,
  type TextRoom,
  turnedBox,
  widthForText,
} from '../../../../src/core/workbook/cell/text-fit';

/** Every character is 10 px wide. */
const measure = (text: string): number => text.length * 10;

describe('a number in a narrow cell', () => {
  it('is shown whole where it fits', () => {
    expect(numberInRoom(1234.5678, '1234.5678', 90, measure)).toBeNull();
  });

  it('is rounded when it has no format, and never cut', () => {
    expect(numberInRoom(1234.5678, '1234.5678', 60, measure)).toBe('1234.6');
    expect(numberInRoom(-1234.5678, '-1234.5678', 60, measure)).toBe('-1235');
    expect(numberInRoom(123456789012, '123456789012', 80, measure)).toBe('1.23E+11');
  });

  it('makes way for #s when it has a format, or when not even one digit is right', () => {
    expect(numberInRoom(1234.5, '1,234.50', 50, measure)).toBe('#####');
    expect(numberInRoom(123456789012, '123456789012', 30, measure)).toBe('###');
    // A cell with no room at all still says that something is there.
    expect(numberInRoom(5, '5.00', 4, measure)).toBe('#');
    expect(signsInRoom(35, measure)).toBe('###');
  });

  it('is no date before the first day or after the last one, whatever the format says of dates', () => {
    const plain = { kind: 'number', decimals: 0, thousands: false } as const;
    const formats: Array<[NumberFormat, boolean]> = [
      [{ ...plain, dateFormat: 'yyyy-mm-dd' }, true],
      [{ ...plain, code: 'h:mm' }, true],
      [{ ...plain, code: '[h]:mm' }, true],
      // What it has for a number below 0 has nothing of a date in it.
      [{ ...plain, code: 'yyyy-mm-dd;"none"' }, false],
      [plain, false],
      [{ ...plain, code: '0.00' }, false],
    ];
    for (const [format, isDate] of formats) {
      expect(isNoDate(-1, format), JSON.stringify(format)).toBe(isDate);
      expect(isNoDate(0, format)).toBe(false);
      expect(isNoDate(2958465.5, format)).toBe(false);
    }
    expect(isNoDate(2958466, formats[0][0])).toBe(true);
    expect(isNoDate(-1, undefined)).toBe(false);
  });
});

describe('the room a text needs', () => {
  const room = (more: Partial<TextRoom> = {}): TextRoom => ({
    width: 100,
    line: 18,
    usualLine: 18,
    pad: 6,
    wraps: false,
    maxLines: 12,
    measure,
    size: 12,
    zoom: 1,
    isNumber: () => false,
    ...more,
  });
  const height = (text: string, style: CellStyle, more?: Partial<TextRoom>): number =>
    heightForText(text, style, room(more));

  it('is a line for each time it wraps', () => {
    expect(height('one two three', { wrap: true })).toBe(2 * 18 + 6);
    expect(height('one', { wrap: true })).toBe(0);
    expect(height('', { wrap: true })).toBe(0);
    expect(height('one two three', {})).toBe(0);
    expect(height('one two three', {}, { wraps: true })).toBe(2 * 18 + 6);
    expect(height('one two three', { wrap: false }, { wraps: true })).toBe(0);
  });

  it('is one line for a number, which never goes on in the next', () => {
    expect(height('1234567890123', { wrap: true }, { isNumber: () => true })).toBe(0);
  });

  it('has more lines in a cell that wraps than on a sheet that does', () => {
    const long = 'a\n'.repeat(40);
    expect(height(long, {}, { wraps: true })).toBe(12 * 18 + 6);
    expect(height(long, { wrap: true })).toBe(Math.min(545, MAX_CELL_LINES * 18 + 6));
    expect(height(long, { wrap: true }, { line: 40 })).toBe(545);
    expect(height(long, { wrap: true }, { line: 40, zoom: 2 })).toBe(1090);
  });

  it('is higher for a large font, also without a second line', () => {
    expect(height('one', {}, { line: 32 })).toBe(32 + 6);
  });

  it('follows the text around a turn', () => {
    // Straight up, the length of a text is a height.
    expect(turnedBox(90, 120, 18)).toEqual({ width: 18, height: 120 });
    expect(turnedBox(-90, 120, 18)).toEqual({ width: 18, height: 120 });
    expect(turnedBox(0, 120, 18)).toEqual({ width: 120, height: 18 });
    expect(turnedBox(45, 100, 100)).toEqual({ width: 142, height: 142 });
    expect(height('twelve chars', { rotation: 90 })).toBe(120 + 6);
    expect(height('tall', { rotation: 'stacked' })).toBe(Math.ceil(4 * 12 * STACKED_STEP) + 6);
  });

  it('is as wide as its longest line, or the column where it wraps', () => {
    const width = (text: string, style: CellStyle): number => widthForText(text, style, room());
    expect(width('one two three', {})).toBe(130);
    expect(width('one\nthree', {})).toBe(50);
    expect(width('one two three', { wrap: true })).toBe(70);
    expect(width('twelve chars', { rotation: 90 })).toBe(18);
    expect(width('tall\nten', { rotation: 'stacked' })).toBeCloseTo(2 * 12 * STACKED_STEP);
  });

  it('takes the height of a line from the largest font in it', () => {
    const size = (format: CellStyle | null): number => format?.fontSize ?? 10;
    expect(lineHeightOf({}, 18, size)).toBe(18);
    expect(lineHeightOf({ fontSize: 20 }, 18, size)).toBe(27);
    expect(lineHeightOf({ runs: [{ text: 'a' }, { text: 'b', fontSize: 40 }] }, 18, size)).toBe(54);
  });
});
