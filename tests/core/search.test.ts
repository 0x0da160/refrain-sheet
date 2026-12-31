// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import type { LosslessDocument } from '../../src/core/csv/lossless-document';
import {
  compileQuery,
  countMatchesInValue,
  expandTemplate,
  matchesInValue,
  MAX_PATTERN_LENGTH,
  replaceAllInValue,
  replaceMatchInValue,
} from '../../src/core/search';
import { SearchRun } from '../../src/core/search-run';
import { doc } from '../support/helpers';
import { csvSheet, q, readAll, type Query } from '../support/search';

/** What reading every cell of `d` finds: how it went, and the cells with a match. */
function search(d: LosslessDocument, query: Query) {
  const run = readAll(new SearchRun([csvSheet(d)], query));
  const cells = run.first(Infinity, true).map(({ row, col, ranges }) => ({ row, col, count: ranges.length }));
  return { ...run.result(), cells };
}

describe('normal search', () => {
  it('counts matches and matching cells', () => {
    const d = doc('apple,grape\npineapple,pear\n');
    const result = search(d, q('apple'));
    expect(result).toMatchObject({ complete: true, value: { matches: 2, cells: 2 } });
    expect(result.cells).toEqual([
      { row: 0, col: 0, count: 1 },
      { row: 1, col: 0, count: 1 },
    ]);
  });

  it('is case-insensitive by default (ASCII folding)', () => {
    expect(countMatchesInValue('Apple APPLE apple', q('APPLE'))).toBe(3);
  });

  it('match case restricts results', () => {
    expect(countMatchesInValue('Apple APPLE apple', q('apple', { matchCase: true }))).toBe(1);
  });

  it('counts correctly in long values (WASM byte-count threshold path)', () => {
    // Longer than LITERAL_WASM_THRESHOLD (256) so the byte-level counter runs.
    const value = 'xy'.repeat(200) + 'needle' + 'zz'.repeat(200) + 'needle';
    expect(value.length).toBeGreaterThan(256);
    expect(countMatchesInValue(value, q('needle', { matchCase: true }))).toBe(2);
    // Overlapping needle counts non-overlapping in long values too.
    expect(countMatchesInValue('a'.repeat(300), q('aa', { matchCase: true }))).toBe(150);
  });

  it('searches current (edited) values', () => {
    const d = doc('a,b\n');
    d.setValue(0, 1, 'needle');
    expect(search(d, q('needle')).cells).toHaveLength(1);
    expect(search(d, q('b', { matchCase: true })).cells).toHaveLength(0);
  });

  it('replaces text occurrences', () => {
    expect(replaceAllInValue('one two one', q('one'), 'zero')).toEqual({ value: 'zero two zero', count: 2 });
  });
});

describe('regex search', () => {
  it('matches with regular expressions', () => {
    const d = doc('abc123,xyz\nno-digits,42\n');
    const result = search(d, q('\\d+', { regex: true }));
    expect(result).toMatchObject({ complete: true, value: { matches: 2, cells: 2 } });
  });

  it('expands $1..$9 capture groups', () => {
    const result = replaceAllInValue('2026-07-16', q('(\\d+)-(\\d+)-(\\d+)', { regex: true }), '$3/$2/$1');
    expect(result).toEqual({ value: '16/07/2026', count: 1 });
  });

  it('expands ${name} named groups', () => {
    const result = replaceAllInValue(
      'john.doe',
      q('(?<first>\\w+)\\.(?<last>\\w+)', { regex: true }),
      '${last}, ${first}',
    );
    expect(result).toEqual({ value: 'doe, john', count: 1 });
  });

  it('keeps references to missing groups literal', () => {
    expect(replaceAllInValue('abc', q('(a)', { regex: true }), '$1$5${nope}').value).toBe('a$5${nope}bc');
  });

  it('$$ expands to a literal dollar sign', () => {
    expect(replaceAllInValue('x', q('x', { regex: true }), '$$1').value).toBe('$1');
  });

  it('invalid regex reports a compile error instead of crashing', () => {
    const compiled = compileQuery({ text: '(unclosed', matchCase: false, regex: true });
    expect(compiled.ok).toBe(false);
    if (!compiled.ok) {
      expect(compiled.error.length).toBeGreaterThan(0);
    }
    // Looking in a value with a failed compilation is a no-op.
    expect(countMatchesInValue('(unclosed', compiled)).toBe(0);
  });

  it('rejects overlong patterns as a backtracking safeguard', () => {
    const compiled = compileQuery({
      text: 'a'.repeat(MAX_PATTERN_LENGTH + 1),
      matchCase: false,
      regex: true,
    });
    expect(compiled.ok).toBe(false);
  });

  it('lets go between two cells instead of freezing', () => {
    const rows = Array.from({ length: 5000 }, () => 'a'.repeat(100)).join('\n');
    const run = new SearchRun([csvSheet(doc(rows))], q('a+', { regex: true }));
    run.read(() => false);
    expect(run.result()).toMatchObject({ complete: false, rowsRead: 1, partial: { matches: 1 } });
  });

  it('stops at a cell the pattern takes too long to match, and keeps what it found', () => {
    const rows = ['aab', 'x'.repeat(20), 'a'.repeat(3000), 'aab'].join('\n');
    const result = search(doc(rows), q('(a+)+\\1?b', { regex: true }));
    expect(result).toMatchObject({
      complete: false,
      why: 'pattern-too-slow',
      partial: { matches: 1 },
      cells: [{ row: 0, col: 0 }],
    });
  });

  it('answers at once for a pattern that would try every split of a cell', () => {
    const rows = Array.from({ length: 2000 }, () => `${'a'.repeat(60)}!`).join('\n');
    const started = performance.now();
    const result = search(doc(rows), q('(a+)+$', { regex: true }));
    expect(result).toMatchObject({ complete: true, value: { matches: 0 } });
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it('handles zero-length matches without infinite loops', () => {
    expect(countMatchesInValue('abc', q('x*', { regex: true }))).toBeGreaterThan(0);
    expect(replaceAllInValue('abc', q('x*', { regex: true }), '-').value.length).toBeGreaterThan(3);
  });
});

describe('expandTemplate', () => {
  it('supports $& for the whole match', () => {
    const pattern = /b+/g;
    const match = pattern.exec('abbc');
    expect(match).not.toBeNull();
    expect(expandTemplate('[$&]', match as RegExpExecArray)).toBe('[bb]');
  });
});

describe('occurrences of a query in one value', () => {
  it('lists each occurrence with its range, in order', () => {
    const query = compileQuery({ text: 'cat', matchCase: false, regex: false });
    const found = matchesInValue('Cat dog cat', query);
    expect(found.map((m) => [m.start, m.end, m.text])).toEqual([
      [0, 3, 'Cat'],
      [8, 11, 'cat'],
    ]);
  });

  it('finds exactly as many occurrences as the count does, empty regex matches included', () => {
    const samples = [
      { text: 'banana', query: { text: 'an', matchCase: true, regex: false } },
      { text: 'bab', query: { text: 'a*', matchCase: true, regex: true } },
      { text: 'x1 y22 z333', query: { text: '\\d+', matchCase: true, regex: true } },
    ];
    for (const { text, query } of samples) {
      const compiled = compileQuery(query);
      expect(matchesInValue(text, compiled)).toHaveLength(countMatchesInValue(text, compiled));
    }
  });

  it('replaces one occurrence, expanding regex references only in that occurrence', () => {
    const query = compileQuery({ text: 'x(\\d)', matchCase: true, regex: true });
    const [first, second] = matchesInValue('x1 x2', query);
    expect(replaceMatchInValue('x1 x2', first, query, 'y$1')).toBe('y1 x2');
    expect(replaceMatchInValue('x1 x2', second, query, 'y$1')).toBe('x1 y2');
  });

  it('replaces a plain-text occurrence with the replacement taken literally', () => {
    const query = compileQuery({ text: 'cat', matchCase: false, regex: false });
    const [, second] = matchesInValue('Cat cat', query);
    expect(replaceMatchInValue('Cat cat', second, query, '$1')).toBe('Cat $1');
  });
});
