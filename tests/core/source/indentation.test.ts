// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  detectIndentation,
  indentUnit,
  reindent,
  type Indentation,
} from '../../../src/core/source/indentation';

const spaces = (width: number): Indentation => ({ tabs: false, width });
const tabs = (width: number): Indentation => ({ tabs: true, width });
const detect = (text: string): Indentation | null => detectIndentation(text.split('\n'), 4);

describe('detectIndentation', () => {
  it('tells the step from lines that start further in than the line before', () => {
    expect(detect('a:\n  b:\n    c: 1\n  d: 2\n')).toEqual(spaces(2));
    expect(detect('def f():\n    if x:\n        return 1\n    return 2\n')).toEqual(spaces(4));
    expect(detect('a\n   b\n      c')).toEqual(spaces(3));
    // The first line is indented already.
    expect(detect('    a\n    b')).toEqual(spaces(4));
  });

  it('goes by most lines, so one lined up under something else does not count', () => {
    const code = 'if a:\n    b(1,\n      2)\nif c:\n    d\nif e:\n    f\n';
    expect(detect(code)).toEqual(spaces(4));
  });

  it('knows tabs, with the width they are shown in', () => {
    expect(detect('{\n\t"a": {\n\t\t"b": 1\n\t}\n}')).toEqual(tabs(4));
    expect(detectIndentation(['\ta', '\tb', '  c'], 8)).toEqual(tabs(8));
    expect(detect('\ta\nb\n  c\n  d\n')).toEqual(spaces(2));
  });

  it('says nothing of a text with no indentation', () => {
    expect(detect('')).toBeNull();
    expect(detect('a\nb\n\n   \n\t\nc')).toBeNull();
    // A block comment, and Japanese text indented by a full-width space.
    expect(detect('/*\n * a\n * b\n */\n\u3000段落\n')).toBeNull();
  });

  it('looks at the start of a long text only', () => {
    const lines = function* (): Generator<string> {
      yield 'a';
      yield '  b';
      for (;;) yield 'c';
    };
    expect(detectIndentation(lines(), 4)).toEqual(spaces(2));
  });
});

describe('reindent', () => {
  const change = (text: string, from: Indentation, to: Indentation, tabWidth = 4): string => {
    let shift = 0;
    let out = text;
    for (const { from: at, to: end, insert } of reindent(text.split('\n'), from, to, tabWidth)) {
      out = out.slice(0, at + shift) + insert + out.slice(end + shift);
      shift += insert.length - (end - at);
    }
    return out;
  };

  it('makes each step one of the new ones', () => {
    expect(change('a\n  b\n    c\n', spaces(2), spaces(4))).toBe('a\n    b\n        c\n');
    expect(change('a\n    b\n        c', spaces(4), tabs(4))).toBe('a\n\tb\n\t\tc');
    expect(change('a\n\tb\n\t\tc', tabs(4), spaces(2))).toBe('a\n  b\n    c');
  });

  it('keeps what is lined up past the last step', () => {
    expect(change('    f(a,\n      b)', spaces(4), tabs(4))).toBe('\tf(a,\n\t  b)');
    expect(change('\t/*\n\t * a\n', tabs(4), spaces(2))).toBe('  /*\n   * a\n');
  });

  it('makes a file with both one of a kind', () => {
    // A tab goes to the next stop, also after spaces.
    expect(change('\ta\n    b\n  \tc\n', spaces(4), spaces(4))).toBe('    a\n    b\n    c\n');
    expect(change('\ta\n', spaces(4), spaces(4), 8)).toBe('        a\n');
    expect(change('\ta\n    b\n', tabs(4), tabs(8))).toBe('\ta\n\tb\n');
  });

  it('leaves blank lines, and blanks inside a line', () => {
    const text = '    \n\t\na\tb  c\n　d';
    expect(reindent(text.split('\n'), spaces(4), tabs(4), 4)).toEqual([]);
  });

  it('is one tab, or as many spaces as a step is wide', () => {
    expect([indentUnit(tabs(8)), indentUnit(spaces(3))]).toEqual(['\t', '   ']);
  });
});
