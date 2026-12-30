// SPDX-License-Identifier: MIT
/** The columns of a line, for selecting a rectangle in a text (`src/core/source/columns.ts`). */
import { describe, expect, it } from 'vitest';
import { columnAt, offsetAt } from '../../../src/core/source/columns';

/** The column of the end of `line`. */
const width = (line: string): number => columnAt(line, line.length, 4);

describe('how many columns characters take', () => {
  it('counts one for a half-width character and two for a full-width one', () => {
    expect(width('abc 123')).toBe(7);
    expect(width('東京 abc')).toBe(8);
    expect(width('ｱｲｳ｡')).toBe(4);
    expect(width('ＡＢ、。ー')).toBe(10);
    expect(width('café')).toBe(4);
  });

  it('counts two for the signs that Japanese fonts draw as wide', () => {
    expect(width('①→○※…─×')).toBe(14);
  });

  it('counts one character for what is put together from several', () => {
    expect(width('か\u3099')).toBe(2);
    expect(width('😀👍🏽')).toBe(4);
    expect(width('👨\u200d👩\u200d👧')).toBe(2);
  });

  it('goes to the next stop for a tab', () => {
    expect(width('\t')).toBe(4);
    expect(width('ab\tc')).toBe(5);
    expect(width('東京\tc')).toBe(9);
    expect(columnAt('a\tb', 2, 8)).toBe(8);
  });
});

describe('the place at a column', () => {
  it('is the character that starts there', () => {
    expect(offsetAt('abcdef', 3, 4)).toBe(3);
    expect(offsetAt('東京都 x', 4, 4)).toBe(2);
    expect(offsetAt('東京都 x', 7, 4)).toBe(4);
    expect(offsetAt('', 0, 4)).toBe(0);
  });

  it('is the nearer side of a character that the column cuts through, the left one in its middle', () => {
    expect(offsetAt('a東', 2, 4)).toBe(1);
    expect(offsetAt('a\tb', 2, 4)).toBe(1);
    expect(offsetAt('a\tb', 3, 4)).toBe(2);
  });

  it('is never inside a character', () => {
    const line = 'か\u3099👨\u200d👩\u200d👧x';
    const places = [0, 1, 2, 3, 4, 5].map((column) => offsetAt(line, column, 4));
    expect(places).toEqual([0, 0, 2, 2, line.length - 1, line.length]);
  });

  it('is none where the line ends before the column', () => {
    expect(offsetAt('abc', 3, 4)).toBe(3);
    expect(offsetAt('abc', 4, 4)).toBeNull();
    expect(offsetAt('東京', 5, 4)).toBeNull();
  });
});
