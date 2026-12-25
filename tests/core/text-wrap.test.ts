// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  countExplicitLines,
  countVisualLines,
  type PlacedMeasure,
  rowHeightForLines,
  wrapRanges,
  wrapVisualLines,
} from '../../src/core/text-wrap';

/** Fixed-width measurer: every character is 10px wide (deterministic). */
const measure = (text: string): number => text.length * 10;

describe('countVisualLines', () => {
  it('keeps content that fits on a single line', () => {
    expect(countVisualLines('hello', measure, 100, 12)).toBe(1);
    // Exactly filling the box is still one line.
    expect(countVisualLines('0123456789', measure, 100, 12)).toBe(1);
  });

  it('wraps at whitespace when the next word would overflow', () => {
    // "hello world foo" = 150px of text in a 100px box → 2 lines.
    expect(countVisualLines('hello world foo', measure, 100, 12)).toBe(2);
  });

  it('starts a new visual line at every explicit newline (\\n, \\r\\n, \\r)', () => {
    expect(countVisualLines('a\nb', measure, 100, 12)).toBe(2);
    expect(countVisualLines('a\r\nb\r\nc', measure, 100, 12)).toBe(3);
    expect(countVisualLines('a\rb', measure, 100, 12)).toBe(2);
    // A blank line between two newlines still occupies a line.
    expect(countVisualLines('a\n\nb', measure, 100, 12)).toBe(3);
  });

  it('breaks a single unbroken word wider than the box (overflow-wrap)', () => {
    // 12 chars × 10px = 120px in a 100px box → 2 lines (10 chars + 2 chars).
    expect(countVisualLines('aaaaaaaaaaaa', measure, 100, 12)).toBe(2);
    // 25 chars in a 100px (10-char) box → 3 lines.
    expect(countVisualLines('a'.repeat(25), measure, 100, 12)).toBe(3);
  });

  it('decides from measured width, not character count', () => {
    // The same 8 characters fit on one line in a wide box and wrap in a narrow
    // one — the count of characters never decides wrapping on its own.
    expect(countVisualLines('abcdefgh', measure, 200, 12)).toBe(1);
    expect(countVisualLines('abcd efgh', measure, 50, 12)).toBe(2);
  });

  it('never reports fewer than one or more than maxLines', () => {
    expect(countVisualLines('', measure, 100, 12)).toBe(1);
    // Ten explicit lines but a cap of 3.
    expect(countVisualLines('a\nb\nc\nd\ne\nf', measure, 100, 3)).toBe(3);
  });

  it('does not wrap when the box is unusably narrow or wrapping is disabled', () => {
    expect(countVisualLines('hello world', measure, 0, 12)).toBe(1);
    expect(countVisualLines('hello world', measure, 100, 1)).toBe(1);
  });
});

describe('wrapVisualLines', () => {
  it('returns the whole value as one line when it fits', () => {
    expect(wrapVisualLines('hello', measure, 100, 12)).toEqual(['hello']);
  });

  it('splits at whitespace, matching countVisualLines', () => {
    // "hello world foo" = 150px in a 100px box: "hello"(50) fits alone, then
    // "world"(50)+" "+"foo"(30) = 90px fits on the next line.
    const lines = wrapVisualLines('hello world foo', measure, 100, 12);
    expect(lines).toEqual(['hello', 'world foo']);
    expect(lines.length).toBe(countVisualLines('hello world foo', measure, 100, 12));
  });

  it('starts a new line at every explicit newline', () => {
    expect(wrapVisualLines('a\nb', measure, 100, 12)).toEqual(['a', 'b']);
  });

  it('breaks a single unbroken word wider than the box', () => {
    expect(wrapVisualLines('aaaaaaaaaaaa', measure, 100, 12)).toEqual(['aaaaaaaaaa', 'aa']);
  });

  it('caps at maxLines, mirroring countVisualLines', () => {
    const lines = wrapVisualLines('a\nb\nc\nd\ne\nf', measure, 100, 3);
    expect(lines.length).toBe(3);
  });

  it('does not wrap when the box is unusably narrow or wrapping is disabled', () => {
    expect(wrapVisualLines('hello world', measure, 0, 12)).toEqual(['hello world']);
    expect(wrapVisualLines('hello world', measure, 100, 1)).toEqual(['hello world']);
  });
});

describe('rowHeightForLines', () => {
  it('keeps the exact single-line base height for one line', () => {
    expect(rowHeightForLines(1, 26, 18, 8)).toBe(26);
  });

  it('adds a line box and the vertical chrome for each extra line', () => {
    expect(rowHeightForLines(2, 26, 18, 8)).toBe(Math.ceil(8 + 2 * 18));
    expect(rowHeightForLines(3, 26, 18, 8)).toBe(Math.ceil(8 + 3 * 18));
  });
});

describe('countExplicitLines', () => {
  it('counts one line per line break and never adds lines for long text', () => {
    expect(countExplicitLines('one', 12)).toBe(1);
    expect(countExplicitLines('', 12)).toBe(1);
    expect(countExplicitLines('one\ntwo', 12)).toBe(2);
    expect(countExplicitLines('a\r\nb\rc\nd', 12)).toBe(4);
    expect(countExplicitLines('x'.repeat(500), 12)).toBe(1);
  });

  it('caps the count, so a huge value costs no more than the cap', () => {
    expect(countExplicitLines('\n'.repeat(500), 12)).toBe(12);
  });

  it('is one line when no growth is allowed', () => {
    expect(countExplicitLines('a\nb\nc', 1)).toBe(1);
  });
});

describe('Chinese, Japanese and Korean text', () => {
  const lines = (text: string, width: number): string[] => wrapVisualLines(text, measure, width, 12);

  it('breaks between any two characters', () => {
    expect(lines('長い文章は折り返す', 40)).toEqual(['長い文章', 'は折り返', 'す']);
    expect(lines('表計算spreadsheet表計算', 130)).toEqual([
      '表計算spreadsheet'.slice(0, 3),
      'spreadsheet表計',
      '算',
    ]);
  });

  it('keeps closing marks off the start of a line and opening ones off its end', () => {
    expect(lines('あいう。えお', 30)).toEqual(['あい', 'う。え', 'お']);
    expect(lines('あい「うえ」お', 30)).toEqual(['あい', '「う', 'え」お']);
    expect(lines('コーヒー', 30)).toEqual(['コー', 'ヒー']);
  });

  it('counts what it breaks, and takes a character of two code units as one', () => {
    for (const text of ['長い文章は折り返す', 'あいう。えお', '𠮷野家と𠮷田さん']) {
      expect(countVisualLines(text, measure, 40, 12)).toBe(lines(text, 40).length);
      expect(lines(text, 40).join('')).toBe(text);
    }
  });

  it('breaks a word after a hyphen that a letter follows, not before a number', () => {
    expect(lines('well-known', 60)).toEqual(['well-', 'known']);
    expect(lines('a -12', 40)).toEqual(['a', '-12']);
  });
});

describe('wrapRanges', () => {
  const lines = (value: string, own: PlacedMeasure, width: number, most = 12): string[] =>
    wrapRanges(value, own, width, most).map(([start, end]) => value.slice(start, end));

  it('breaks where wrapped lines break, and tells their places in the whole text', () => {
    const value = 'one two\n\nthree four';
    expect(lines(value, measure, 60)).toEqual(wrapVisualLines(value, measure, 60, 12));
    expect(wrapRanges(value, measure, 60, 12)[3]).toEqual([9, 14]);
    expect(lines(value, measure, 60, 2)).toHaveLength(2);
  });

  it('measures each piece where it is, as characters may be of several sizes', () => {
    // What is after the break is twice as wide.
    const wide: PlacedMeasure = (text, at) => text.length * (at >= 8 ? 20 : 10);
    expect(lines('one two\none two', wide, 70)).toEqual(['one two', 'one', 'two']);
  });
});
