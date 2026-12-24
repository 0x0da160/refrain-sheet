// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  CharCheckScan,
  checkCharacters,
  MAX_CHAR_ISSUE_CELLS,
  type CharCheckSource,
  type CharIssueKind,
} from '../../../src/core/csv/char-check';
import { findUnrepresentableChars } from '../../../src/core/csv/encoding';
import { doc, enc } from '../../support/helpers';

const ALL: CharIssueKind[] = ['invisible', 'unrepresentable', 'vendor', 'halfwidthKana'];

/** The listed groups, as `ref kind:chars` lines, for compact expectations. */
function lines(
  source: CharCheckSource,
  target: Parameters<typeof checkCharacters>[1],
  kinds = ALL,
): string[] {
  return checkCharacters(source, target)
    .select(kinds)
    .cells.map(
      ({ row, col, groups }) =>
        `${row},${col} ${groups.map((group) => `${group.kind}:${group.chars.join('')}`).join(' ')}`,
    );
}

describe('checkCharacters', () => {
  it('finds nothing in plain ASCII and ordinary Japanese', () => {
    const source = doc('name,city\n山田　太郎,東京都千代田区\nｶﾞ,x\n'.replace('ｶﾞ', 'ガ'));
    const result = checkCharacters(source, 'shift_jis');
    expect(result.select(ALL)).toEqual({ cells: [], count: 0, truncated: false });
  });

  it('lists vendor characters, half-width katakana and invisible characters by kind', () => {
    const source = doc('a,b\n①㈱,ｶﾌﾞ\nx​y,髙橋\n ,i﻿d\n');
    expect(lines(source, 'utf-8')).toEqual([
      '1,0 vendor:①㈱',
      '1,1 halfwidthKana:ｶﾌﾞ',
      '2,0 invisible:​',
      '2,1 vendor:髙',
      '3,0 invisible: ',
      '3,1 invisible:﻿',
    ]);
  });

  it('keeps tabs and line breaks inside a value out of the list, but not other control characters', () => {
    const source = doc('"a\tb\r\nc",d\u0007e\n');
    expect(lines(source, 'utf-8')).toEqual(['0,1 invisible:\u0007']);
  });

  it('classes a character only once, under the first kind that fits', () => {
    // A zero-width space is also outside Shift_JIS: it is listed as invisible.
    const source = doc('x​😀\n');
    expect(lines(source, 'shift_jis')).toEqual(['0,0 invisible:​ unrepresentable:😀']);
  });

  it('finds the characters a save in another encoding could not write, as the save itself does', () => {
    const text = 'id,name\n1,𠮷野家\n2,Café ～ — ¬\n3,①\n';
    const source = doc(text);
    expect(lines(source, 'shift_jis', ['unrepresentable'])).toEqual([
      '1,1 unrepresentable:𠮷',
      '2,1 unrepresentable:é—¬',
    ]);
    expect(findUnrepresentableChars(text, 'shift_jis').sort()).toEqual(['é', '—', '¬', '𠮷'].sort());
    // Every character is fine in UTF-8.
    expect(lines(source, 'utf-8', ['unrepresentable'])).toEqual([]);
  });

  it('counts only edited cells as unrepresentable when the file keeps its own encoding', () => {
    const source = doc(enc('a,b\n1,2\n', 'shift_jis'), { encoding: 'shift_jis' });
    source.setValue(1, 1, '😀');
    expect(lines(source, 'shift_jis')).toEqual(['1,1 unrepresentable:😀']);
    // Saving in UTF-8 rewrites every cell, and 😀 is fine there.
    expect(lines(source, 'utf-8')).toEqual([]);
  });

  it('never counts the replacement character that stands for unreadable bytes', () => {
    const bytes = new Uint8Array([0x61, 0x2c, 0xff, 0x0a]);
    const source = doc(bytes, { encoding: 'utf-8' });
    expect(source.getValue(0, 1)).toBe('�');
    expect(lines(source, 'shift_jis')).toEqual([]);
  });

  it('treats private-use characters as vendor characters', () => {
    expect(lines(doc('\n'), 'utf-8')).toEqual(['0,0 vendor:']);
  });

  it('does not count standard JIS X 0208 symbols as vendor characters', () => {
    expect(lines(doc('≒∵∥＼～\n'), 'shift_jis')).toEqual([]);
  });

  it('reads the current values, so a fixed cell drops off', () => {
    const source = doc('ｱ,b\n');
    expect(lines(source, 'utf-8')).toEqual(['0,0 halfwidthKana:ｱ']);
    source.setValue(0, 0, 'ア');
    expect(lines(source, 'utf-8')).toEqual([]);
  });

  it('selects kinds after the scan, keeping only the chosen groups', () => {
    const source = doc('①ｱ,ｲ\n');
    const result = checkCharacters(source, 'shift_jis');
    expect(result.count('vendor')).toBe(1);
    expect(result.count('halfwidthKana')).toBe(2);
    const vendor = result.select(['vendor']);
    expect(vendor.count).toBe(1);
    expect(vendor.cells).toEqual([{ row: 0, col: 0, groups: [{ kind: 'vendor', chars: ['①'] }] }]);
    expect(result.select([]).count).toBe(0);
  });

  it('lists at most the cap but counts every cell, and stays exact for any set of kinds', () => {
    const rows: string[] = [];
    for (let i = 0; i < MAX_CHAR_ISSUE_CELLS + 5; i++) {
      rows.push('ｱ');
    }
    rows.push('①');
    const source = doc(`${rows.join('\n')}\n`);
    const result = checkCharacters(source, 'shift_jis');
    const all = result.select(ALL);
    expect(all.count).toBe(MAX_CHAR_ISSUE_CELLS + 6);
    expect(all.cells).toHaveLength(MAX_CHAR_ISSUE_CELLS);
    expect(all.truncated).toBe(true);
    // The vendor character comes after every half-width cell, yet is still listed on its own.
    expect(result.select(['vendor'])).toEqual({
      cells: [{ row: MAX_CHAR_ISSUE_CELLS + 5, col: 0, groups: [{ kind: 'vendor', chars: ['①'] }] }],
      count: 1,
      truncated: false,
    });
  });

  it('scans a row at a time to the same result', () => {
    const source = doc('①,ｱ\n​,x\n');
    const scan = new CharCheckScan(source, 'shift_jis');
    for (let row = 0; row < source.rowCount; row++) {
      scan.scanRow(row);
    }
    expect(scan.result().select(ALL)).toEqual(checkCharacters(source, 'shift_jis').select(ALL));
  });
});
