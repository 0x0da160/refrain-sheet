// SPDX-License-Identifier: MIT
/** Which row of a CSV file is shown as the heading of its columns (design system D-110). */
import { describe, expect, it } from 'vitest';
import { findHeadingRow, headingRowOf } from '../../../src/core/csv/heading-row';
import { doc } from '../../support/helpers';

const rowOf = (...rows: string[][]): number | undefined => findHeadingRow(rows)?.row;

describe('the row that names the columns', () => {
  it('is the first one of a plain table', () => {
    expect(rowOf(['code', 'name'], ['A-1', 'apple'], ['A-2', 'pear'])).toBe(0);
    expect(rowOf(['商品', '単価'], ['りんご', '120'])).toBe(0);
  });

  it('is the first one below notes above the table', () => {
    const table = [
      ['code', 'name', 'price'],
      ['A-1', 'apple', '120'],
      ['A-2', 'pear', '80'],
    ];
    expect(rowOf(['Sales of May', '', ''], ['', '', ''], ...table)).toBe(2);
  });

  it('can have years for names, and a column without one', () => {
    expect(rowOf(['', '2024', '2025'], ['East', '10', '12'], ['West', '9', '14'])).toBe(0);
  });

  it.each<[string, string[][]]>([
    [
      'numbers stand where the values are numbers',
      [
        ['A-1', '120'],
        ['A-2', '80'],
        ['A-3', '95'],
      ],
    ],
    [
      'one of its values comes again in its column',
      [
        ['East', 'apple'],
        ['West', 'pear'],
        ['East', 'plum'],
      ],
    ],
    [
      'most of it is empty',
      [
        ['code', '', ''],
        ['A-1', 'apple', '120'],
        ['A-2', 'pear', '80'],
      ],
    ],
    ['there is nothing below it', [['code', 'name']]],
    [
      'it is empty',
      [
        ['', ''],
        ['', ''],
      ],
    ],
    ['there is no row at all', []],
  ])('is none when %s', (_why, rows) => {
    expect(findHeadingRow(rows)).toBeNull();
  });

  it('is still one in files that were put one after the other', () => {
    expect(rowOf(['code', 'name'], ['A-1', 'apple'], ['code', 'name'], ['A-2', 'pear'])).toBe(0);
  });

  it('puts each name where most values of its column sit', () => {
    const rows = [
      ['apple', '120', '2026-11-01', 'TRUE', ''],
      ['pear', '-', '', 'FALSE', ''],
      ['7up', '80', '2026-11-02', '1', ''],
    ];
    expect(findHeadingRow([['name', 'price', 'on', 'sold', 'note'], ...rows])?.aligns).toEqual([
      ...['left', 'right', 'right', 'left', 'left'],
    ]);
  });
});

describe('the heading of a file', () => {
  it('always is the fields of a JSON Lines file, whatever they look like', () => {
    const file = doc('1,2\n3,4\n', { encoding: 'utf-8', delimiter: ',' });
    expect(headingRowOf(file)).toBeNull();
    (file as { jsonl: unknown }).jsonl = {};
    expect(headingRowOf(file)).toEqual({ row: 0, aligns: ['right', 'right'] });
  });

  it('is found in the rows the file begins with', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => `A-${i},${i}`);
    expect(headingRowOf(doc(`code,n\n${rows.join('\n')}\n`))).toEqual({ row: 0, aligns: ['left', 'right'] });
    expect(headingRowOf(doc(`${rows.join('\n')}\n`))).toBeNull();
  });
});
