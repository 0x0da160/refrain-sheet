// SPDX-License-Identifier: MIT
/**
 * Finding duplicate rows of a CSV table (`src/core/csv/row-dedupe.ts`,
 * knowledge/domains/csv-preservation-guarantee.md): exact current text,
 * the first in file order kept, missing is not empty, blank rows and rows
 * with undecodable bytes never deleted, and agreement with a plain
 * reference on random tables.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { DuplicateRowFinder, findDuplicateRows } from '../../../src/core/csv/row-dedupe';
import { concat, deleteRows, doc, enc, saved, utf8 } from '../../support/helpers';

const all = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

describe('findDuplicateRows', () => {
  it('keeps the first of each set, in file order, and compares exact text', () => {
    const d = doc('id,name\n1,a\n2,b\n1,a\n1,A\n1,a \n1,ａ\n2,b\n');
    const found = findDuplicateRows(d, all(d.rowCount), [0, 1]);
    expect(found.duplicates).toEqual([3, 7]);
    expect(found.compared).toBe(8);
    expect(findDuplicateRows(d, all(d.rowCount), [0]).duplicates).toEqual([3, 4, 5, 6, 7]);
  });

  it('treats 01, 1 and 1.0 as different values: a CSV has no types', () => {
    const d = doc('01\n1\n1.0\n1\n');
    expect(findDuplicateRows(d, all(4), [0]).duplicates).toEqual([3]);
  });

  it('never matches a missing field with an empty one', () => {
    const d = doc('a,b\na,b,\na,b\na,b,\n');
    expect(findDuplicateRows(d, all(4), [0, 1, 2]).duplicates).toEqual([2, 3]);
    // Comparing only the columns both have, they match.
    expect(findDuplicateRows(d, all(4), [0, 1]).duplicates).toEqual([1, 2, 3]);
  });

  it('never compares or deletes a row whose compared fields are all empty', () => {
    const d = doc('x,\n\n,\n,\nx,\n');
    const found = findDuplicateRows(d, all(5), [0, 1]);
    expect(found.duplicates).toEqual([4]);
    expect(found.blank).toBe(3);
    // A row empty only in the compared column is blank there.
    expect(findDuplicateRows(doc('a,1\n,1\n,1\n'), all(3), [0]).blank).toBe(2);
  });

  it('skips rows with undecodable bytes in a compared column, unless the field was edited', () => {
    // 0x82 0xA0 and 0x82 0xA1 are both undecodable in UTF-8 and both show as two U+FFFD.
    const bytes = concat(
      utf8('k,'),
      new Uint8Array([0x82, 0xa0]),
      utf8('\nk,'),
      new Uint8Array([0x82, 0xa1]),
      utf8('\nk,z\n'),
    );
    const d = doc(bytes, { encoding: 'utf-8' });
    expect(d.getValue(0, 1)).toBe(d.getValue(1, 1));
    const found = findDuplicateRows(d, all(3), [0, 1]);
    expect(found.duplicates).toEqual([]);
    expect(found.undecodable).toBe(2);
    // Only the compared columns matter.
    expect(findDuplicateRows(d, all(3), [0]).duplicates).toEqual([1, 2]);
    // An edited field holds the text typed, which can be compared.
    d.setValue(0, 1, 'z');
    expect(findDuplicateRows(d, all(3), [0, 1])).toMatchObject({ duplicates: [2], undecodable: 1 });
  });

  it('compares the values as they are now, edits included, and only the rows it is given', () => {
    const d = doc('h\na\nb\nc\n');
    d.setValue(2, 0, 'a');
    expect(findDuplicateRows(d, all(4), [0]).duplicates).toEqual([2]);
    expect(findDuplicateRows(d, [0, 1, 3], [0]).duplicates).toEqual([]);
  });

  it('reads Shift_JIS text like any other', () => {
    const d = doc(enc('名前\r\n山田\r\n佐藤\r\n山田\r\n', 'shift_jis'), { encoding: 'shift_jis' });
    expect(findDuplicateRows(d, all(4), [0]).duplicates).toEqual([3]);
  });

  it('works on the rows that remain after earlier deletions, by their visible numbers', () => {
    const d = doc('a\nb\na\nb\n');
    deleteRows(d, [1]);
    expect(findDuplicateRows(d, all(3), [0]).duplicates).toEqual([1]);
  });

  it('refuses rows out of order and an empty column list', () => {
    const d = doc('a\nb\n');
    const finder = new DuplicateRowFinder(d, [0]);
    finder.add(1);
    expect(() => finder.add(1)).toThrow();
    expect(() => finder.add(0)).toThrow();
    expect(() => new DuplicateRowFinder(d, [])).toThrow();
  });

  it('agrees with a plain reference on random tables, and deleting what it finds leaves each row once', async () => {
    const cell = fc.constantFrom('', 'a', 'A', 'b', ' a', '1', '01');
    const table = fc.array(fc.array(cell, { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 12 });
    await fc.assert(
      fc.property(table, fc.subarray([0, 1, 2], { minLength: 1 }), (rows, columns) => {
        const quote = (v: string): string => (v === '' ? '' : `"${v}"`);
        const d = doc(rows.map((r) => r.map(quote).join(',')).join('\n') + '\n');
        expect(d.rowCount).toBe(rows.length);
        // Reference: the same rules, written plainly.
        const keyOf = (r: string[]): string | null => {
          const parts = columns.map((c) => (c < r.length ? r[c] : null));
          return parts.every((p) => p === null || p === '') ? null : JSON.stringify(parts);
        };
        const seen = new Set<string>();
        const expected: number[] = [];
        rows.forEach((r, i) => {
          const key = keyOf(r);
          if (key === null) return;
          if (seen.has(key)) expected.push(i);
          seen.add(key);
        });
        const found = findDuplicateRows(d, all(d.rowCount), columns);
        expect(found.duplicates).toEqual(expected);
        if (expected.length > 0 && expected.length < d.rowCount) {
          const check = d.checkRowDeletion(expected);
          if (check.ok) {
            d.deleteRecords(check.records);
            expect(findDuplicateRows(d, all(d.rowCount), columns).duplicates).toEqual([]);
            expect(saved(d).length).toBeLessThan(d.bytes.length);
          }
        }
      }),
      { numRuns: 300 },
    );
  });
});
