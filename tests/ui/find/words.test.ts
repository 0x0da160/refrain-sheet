// SPDX-License-Identifier: MIT
/**
 * What Find says about a search (`src/ui/find/words.ts`). A count is only given
 * as one, and "no match" only said, once every row was read.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../src/app/i18n';
import { compileQuery } from '../../../src/core/search';
import type { Scan, SearchCount } from '../../../src/core/search-run';
import { findStripStatus } from '../../../src/ui/find/strip';
import { findWords, replacedWords, type FindState } from '../../../src/ui/find/words';
import { q } from '../../support/search';

const count = (stops: number): SearchCount => ({ matches: stops * 2, cells: stops, sheets: 1, stops });
const complete = (stops: number): Scan<SearchCount> => ({
  complete: true,
  value: count(stops),
  rows: 200_000,
});
const partial = (
  why: 'reading' | 'cancelled' | 'pattern-too-slow',
  stops = 1200,
  rowsRead = 99_999,
): Scan<SearchCount> => ({ complete: false, partial: count(stops), rowsRead, rows: 200_000, why });

function words(state: Partial<FindState>) {
  const query = state.query ?? q('x');
  return findWords({
    query,
    length: 1,
    scan: null,
    workbook: false,
    index: -1,
    sheet: '',
    notice: '',
    wrapped: null,
    ...state,
  });
}

const nothing = { count: '', error: '', progress: '', button: null };

afterEach(() => setLocale('en'));

describe('findWords', () => {
  it('says nothing without a text to look for, and why one cannot be looked for', () => {
    const empty = compileQuery({ text: '', matchCase: false, regex: false });
    expect(words({ query: empty, length: 0 })).toEqual(nothing);
    expect(words({})).toEqual(nothing);
    const bad = compileQuery({ text: '(', matchCase: false, regex: true });
    expect(words({ query: bad }).error).toMatch(/^The regular expression is not valid\./);
    const long = compileQuery({ text: 'a'.repeat(1025), matchCase: false, regex: true });
    expect(words({ query: long, length: 1025 })).toEqual({
      ...nothing,
      error: 'The search text is too long. Use 1,024 characters or fewer.',
    });
  });

  it('gives the count once every row was read, and the place among all matches', () => {
    expect(words({ scan: complete(0) })).toEqual({ ...nothing, count: 'No matches' });
    expect(words({ scan: complete(1200) }).count).toBe('2,400 matches in 1,200 cells');
    expect(words({ scan: complete(1200), index: 1199, wrapped: -1 }).count).toBe(
      '2,400 matches in 1,200 cells — 1,200 of 1,200 (wrapped around to the last match)',
    );
    expect(words({ scan: complete(3), workbook: true, index: 0, sheet: 'Notes', wrapped: 1 }).count).toBe(
      '6 matches in 3 cells across 1 sheets — 1 of 3 on "Notes" (wrapped around)',
    );
    expect(words({ scan: complete(3), notice: ' (why)' }).count).toBe('6 matches in 3 cells (why)');
  });

  it('never says "no match" while rows are left, and says how far it is', () => {
    expect(words({ scan: partial('reading', 0) })).toEqual({
      count: 'Searching…',
      error: '',
      progress: '99,999 of 200,000 rows (49%), 0 matches',
      button: 'find.stop',
    });
    expect(words({ scan: partial('reading'), notice: ' (why)', wrapped: 1 })).toMatchObject({
      count: 'Searching… (why) (wrapped around)',
      progress: '99,999 of 200,000 rows (49%), 2,400 matches',
    });
  });

  it('says how far a stopped search got, and offers to go on', () => {
    expect(words({ scan: partial('cancelled') })).toEqual({
      count: '2,400 matches in 1,200 cells so far (searched 99,999 of 200,000 rows)',
      error: '',
      progress: '',
      button: 'find.continue',
    });
    expect(words({ scan: partial('cancelled', 0) }).count).toBe(
      'No matches so far (searched 99,999 of 200,000 rows)',
    );
  });

  it('says why a search ended early, and offers nothing that would end the same way', () => {
    const slow = words({ scan: partial('pattern-too-slow') });
    expect(slow).toMatchObject({ progress: '', button: null });
    expect(slow.count).toBe('2,400 matches in 1,200 cells so far (searched 99,999 of 200,000 rows)');
    expect(slow.error).toMatch(/^The search stopped partway: the regular expression takes too long/);
    // A text is one row, so when it takes too long, there is no number to give.
    expect(words({ scan: partial('pattern-too-slow', 0, 0) }).count).toBe('');
    // What stands before that cell in its row was found, though.
    expect(words({ scan: partial('pattern-too-slow', 2, 0) }).count).toBe(
      '4 matches in 2 cells so far (searched 0 of 200,000 rows)',
    );
  });

  it('says the same in Japanese', () => {
    setLocale('ja');
    expect(words({ scan: complete(0) }).count).toBe('一致なし');
    expect(words({ scan: partial('reading') })).toMatchObject({
      count: '検索中…',
      progress: '200,000 行中 99,999 行（49%）、2,400 件一致',
    });
    expect(words({ scan: partial('cancelled') }).count).toBe(
      'ここまでの結果: 1,200 セルで 2,400 件一致（200,000 行中 99,999 行を検索）',
    );
    expect(words({ scan: complete(3), index: 2, wrapped: -1 }).count).toBe(
      '3 セルで 6 件一致 — 3 / 3（末尾に移りました）',
    );
    expect(words({ scan: partial('pattern-too-slow') }).error).toBe(
      '正規表現の照合に時間がかかりすぎるセルがあるため、検索を途中で止めました。見つかった分だけを表示しています。正規表現を簡単にしてください。',
    );
  });
});

describe('replacedWords', () => {
  const report = { count: 1200, cells: 1000, sheets: 2, skipped: 0, confirmed: true };

  it('says what Replace All changed, or that it changed nothing', () => {
    expect(replacedWords(report, false)).toBe('Replaced 1,200 occurrences in 1,000 cells');
    expect(replacedWords(report, true)).toBe('Replaced 1,200 occurrences in 1,000 cells across 2 sheets');
    expect(replacedWords({ ...report, skipped: 3 }, true)).toBe(
      'Replaced 1,200 occurrences in 1,000 cells across 2 sheets (3 cells changed during the operation and were not replaced)',
    );
    expect(replacedWords({ ...report, confirmed: false }, true)).toBe(
      'Replace All cancelled. Nothing was changed.',
    );
  });
});

describe('findStripStatus', () => {
  it('reads nothing, no match, how far it is, a count, a place, or a query that cannot run', () => {
    const empty = compileQuery({ text: '', matchCase: false, regex: false });
    expect(findStripStatus(empty, null, -1, '')).toEqual({ kind: 'empty' });
    expect(findStripStatus(q('a'), null, -1, '')).toEqual({ kind: 'empty' });
    expect(findStripStatus(q('a'), complete(0), -1, '')).toEqual({ kind: 'none' });
    expect(findStripStatus(q('a'), complete(4), -1, '')).toEqual({ kind: 'total', total: 4 });
    expect(findStripStatus(q('a'), complete(4), 1, '')).toEqual({ kind: 'position', index: 2, total: 4 });
    const bad = compileQuery({ text: '(', matchCase: false, regex: true });
    expect(findStripStatus(bad, null, -1, 'why')).toEqual({ kind: 'invalid', detail: 'why' });
  });

  it('calls no number the count before every row was read', () => {
    expect(findStripStatus(q('a'), partial('reading', 0), -1, '')).toEqual({ kind: 'reading', percent: 49 });
    expect(findStripStatus(q('a'), partial('cancelled', 7), -1, '')).toEqual({
      kind: 'partial',
      total: 7,
      detail: '',
    });
    expect(findStripStatus(q('a'), partial('pattern-too-slow', 7), -1, 'why')).toEqual({
      kind: 'partial',
      total: 7,
      detail: 'why',
    });
  });
});
