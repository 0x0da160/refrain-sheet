// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  blanksAtLineEnds,
  repeatedLines,
  sortLines,
  type Cut,
} from '../../../src/core/source/line-operations';

/** `lines` without the stretches of `cuts`. */
function without(lines: string[], cuts: readonly Cut[]): string {
  const text = lines.join('\n');
  return [...cuts].reverse().reduce((left, { from, to }) => left.slice(0, from) + left.slice(to), text);
}

describe('sorting lines', () => {
  it('puts numbers first by value, then texts by code point, and blank lines last both ways', () => {
    const lines = ['b', '10', '', 'a', '9', '　', 'B', '-1.5'];
    expect(sortLines(lines, true)).toEqual(['-1.5', '9', '10', 'B', 'a', 'b', '', '　']);
    expect(sortLines(lines, false)).toEqual(['b', 'a', 'B', '10', '9', '-1.5', '', '　']);
  });

  it('keeps the order of lines that sort the same', () => {
    expect(sortLines(['1.0', '01', '1', 'a'], true)).toEqual(['1.0', '01', '1', 'a']);
    expect(sortLines(['a', '1.0', '01', '1'], false)).toEqual(['a', '1.0', '01', '1']);
  });
});

describe('lines that repeat', () => {
  it('takes out every line that is exactly the same as an earlier one', () => {
    const lines = ['a', 'b', 'a', 'a', 'A', 'a ', 'b'];
    expect(without(lines, repeatedLines(lines))).toBe('a\nb\nA\na ');
  });

  it('leaves the line breaks around a last line as they are', () => {
    const lines = ['a', 'a', ''];
    expect(without(lines, repeatedLines(lines))).toBe('a\n');
  });

  it('never takes out a blank line', () => {
    expect(repeatedLines(['', '', ' ', ' ', 'a', '', '　', '　'])).toEqual([]);
  });
});

describe('blanks at line ends', () => {
  it('takes out spaces, tabs and full-width spaces, also of a line that has nothing else', () => {
    const lines = ['a  ', '\tb\t', 'c　 ', '  ', 'd'];
    const { cuts, kept } = blanksAtLineEnds(lines, false);
    expect(without(lines, cuts)).toBe('a\n\tb\nc\n\nd');
    expect({ lines: cuts.length, kept }).toEqual({ lines: 4, kept: 0 });
  });

  it('keeps two spaces that start a new line in Markdown', () => {
    const lines = ['one  ', 'two   ', 'three ', 'last  ', '', 'end  '];
    const { cuts, kept } = blanksAtLineEnds(lines, true);
    expect(without(lines, cuts)).toBe('one  \ntwo   \nthree\nlast\n\nend');
    expect(kept).toBe(2);
    // The line after the ones given counts too.
    expect(blanksAtLineEnds(['end  '], true, 'more')).toEqual({ cuts: [], kept: 1 });
  });
});
