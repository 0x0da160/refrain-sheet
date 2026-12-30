// SPDX-License-Identifier: MIT
/** What View > Show Invisible Characters marks in a line of text. */
import { describe, expect, it } from 'vitest';
import { codePointLabel, invisibleLabel, invisiblesIn } from '../../../src/core/source/invisibles';

/** The marks of `line`, as `<offset><kind>`. */
const marks = (line: string, atEnd = true): string =>
  invisiblesIn(line, atEnd)
    .map(({ from, kind }) => `${from}${kind}`)
    .join(' ');

describe('invisiblesIn', () => {
  it('marks tabs and full-width spaces, but no space between words', () => {
    expect(marks('a b  c')).toBe('');
    expect(marks('\ta\tb')).toBe('0tab 2tab');
    expect(marks('氏名　山田')).toBe('2fullwidth');
  });

  it('marks the blanks at the end of a line, each by its kind', () => {
    expect(marks('a b  ')).toBe('3trailing 4trailing');
    expect(marks('a　 \t ')).toBe('1fullwidth 2trailing 3tab 4trailing');
    expect(marks('   ')).toBe('0trailing 1trailing 2trailing');
    expect(marks('')).toBe('');
  });

  it('takes no blank for a trailing one where only a part of the line ends', () => {
    expect(marks('a  ', false)).toBe('');
    expect(marks('a　 ', false)).toBe('1fullwidth');
  });

  it('marks the characters that show as nothing or pass for a plain space', () => {
    for (const char of '\0\x1b\x7f\xa0\xad\u2003\u2009\u200b\u200e\u2028\u202e\u202f\u2060\ufeff') {
      expect(marks(`a${char}b`), codePointLabel(char)).toBe('1other');
    }
    expect(marks('a\u00a0')).toBe('1other');
  });

  it('leaves whole an emoji made of several, and marks a joiner anywhere else', () => {
    expect(marks('👨‍👩‍👧 👩🏽‍💻 ❤️‍🔥')).toBe('');
    expect(marks('a\u200db')).toBe('1other');
    expect(marks('👨\u200d')).toBe('2other');
  });

  it('stays quick on a long line of blanks', () => {
    const line = `${' '.repeat(200_000)}x`;
    const start = performance.now();
    expect(marks(line)).toBe('');
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('the name of an invisible character', () => {
  it('is the short one people know, or its code', () => {
    expect([...'\xa0\u200b\ufeff\x1b\x07\u2009'].map(invisibleLabel)).toEqual([
      'NBSP',
      'ZWSP',
      'BOM',
      'ESC',
      'U+0007',
      'U+2009',
    ]);
  });
});
