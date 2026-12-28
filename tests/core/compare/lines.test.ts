// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { aroundDifference, compareLines, compareWords, linesOf } from '../../../src/core/compare/lines';

const kinds = async (left: string, right: string, options = {}): Promise<string[]> =>
  (await compareLines(left, right, options)).steps.map((step) => step.kind);

describe('compareLines', () => {
  it('finds added, removed and changed lines', async () => {
    const before = 'title\n\nfirst line of text\nsecond line\nthe end\n';
    const after = 'title\n\nfirst line of the text\nthe end\nand more\n';
    expect(await kinds(before, after)).toEqual(['same', 'same', 'changed', 'removed', 'same', 'added']);
  });

  it('does not count another line ending as a change', async () => {
    expect(await kinds('a\nb\n', 'a\r\nb')).toEqual(['same', 'same']);
    expect(linesOf('a\r\nb\rc\n')).toEqual(['a', 'b', 'c']);
    expect(linesOf('')).toEqual([]);
  });

  it('sets apart lines that only differ in writing', async () => {
    expect(await kinds('Hello', 'hello ')).toEqual(['style']);
    expect(await kinds('Hello', 'hello ', { ignoreStyle: true })).toEqual(['same']);
  });

  it('stays quick when nothing matches', async () => {
    const lines = (word: string): string => Array.from({ length: 5000 }, (_, i) => `${word}${i}`).join('\n');
    const result = await compareLines(lines('a'), lines('b'));
    expect(result.steps.length).toBeGreaterThanOrEqual(5000);
  });
});

describe('compareWords', () => {
  const changed = (parts: Array<{ text: string; same: boolean }>): string[] =>
    parts.filter((part) => !part.same).map((part) => part.text);

  it('marks the words that differ', () => {
    const { left, right } = compareWords('the red car', 'the blue car');
    expect(changed(left)).toEqual(['red']);
    expect(changed(right)).toEqual(['blue']);
    expect(left.map((part) => part.text).join('')).toBe('the red car');
  });

  it('reads the cells of a CSV row one by one', () => {
    const { left } = compareWords('P-1,43,1260', 'P-1,12,1260', true);
    expect(changed(left)).toEqual(['43']);
  });

  it('compares very long lines by their ends', () => {
    const long = 'x'.repeat(30_000);
    const { left, right } = compareWords(`${long}a${long}`, `${long}b${long}`);
    expect(changed(left)).toEqual(['a']);
    expect(changed(right)).toEqual(['b']);
  });
});

describe('aroundDifference', () => {
  it('cuts a long start and end that two values share', () => {
    const start = 'a'.repeat(50);
    const end = 'z'.repeat(50);
    expect(aroundDifference(`${start}old${end}`, `${start}new one${end}`)).toEqual({
      left: `…${'a'.repeat(8)}old${'z'.repeat(8)}…`,
      right: `…${'a'.repeat(8)}new one${'z'.repeat(8)}…`,
    });
  });

  it('leaves short values whole', () => {
    expect(aroundDifference('Order 1001 paid', 'Order 1002 paid')).toEqual({
      left: 'Order 1001 paid',
      right: 'Order 1002 paid',
    });
  });

  it('never cuts one character in two', () => {
    const start = `${'x😀'.repeat(20)}y`;
    expect(aroundDifference(`${start}1`, `${start}2`)).toEqual({
      left: '…😀x😀x😀y1',
      right: '…😀x😀x😀y2',
    });
  });
});
