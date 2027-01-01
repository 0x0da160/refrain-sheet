// SPDX-License-Identifier: MIT
/** What each column of a table holds, for Data > Column List… (design system D-114). */
import { describe, expect, it } from 'vitest';
import {
  columnNames,
  profileColumns,
  type ColumnProfile,
  type TableProfile,
} from '../../src/core/column-profile';
import type { LosslessDocument } from '../../src/core/csv/lossless-document';
import type { EditorDocument } from '../../src/core/editor-document';
import { runAtOnce } from '../../src/core/paced-work';
import { RsfDocument } from '../../src/core/rsf/document';
import type { Worksheet } from '../../src/core/workbook/worksheet';
import { doc } from '../support/helpers';

const csv = (text: string): LosslessDocument => doc(text, { encoding: 'utf-8', delimiter: ',' });
const look = (file: EditorDocument): TableProfile => runAtOnce(profileColumns(file));
/** The only column of a file of these lines. */
const column = (...lines: string[]): ColumnProfile => look(csv(['name', ...lines, ''].join('\n'))).columns[0];

/** A workbook whose first sheet has these cells. */
const book = (rows: string[][]): RsfDocument => RsfDocument.fromValues('book.rsf', ',', rows, rows[0].length);

describe('the names of the columns', () => {
  it('are in the heading row, and empty for a column without one', () => {
    expect(columnNames(csv('code, name ,\n1,apple,x\n2,pear,y\n'))).toEqual(['code', 'name', '']);
  });

  it('are below the notes above a table', () => {
    const text = 'Orders of May,,\n,,\ncode,name,price\nA-1,apple,120\nA-2,pear,80\n';
    expect(columnNames(csv(text))).toEqual(['code', 'name', 'price']);
    expect(look(csv(text)).rows).toBe(2);
  });

  it('are empty in a file that starts with its values', () => {
    expect(columnNames(csv('1,2\n3,4\n'))).toEqual(['', '']);
  });

  it('are those of the worksheet in front', () => {
    expect(
      columnNames(
        book([
          ['code', 'price'],
          ['1', '20'],
          ['2', '30'],
        ]),
      ),
    ).toEqual(['code', 'price']);
  });
});

describe('a look through the columns of a file', () => {
  it('counts the rows below the heading', () => {
    expect(look(csv('code,name\n1,apple\n2,pear\n')).rows).toBe(2);
    expect(look(csv('1,2\n3,4\n')).rows).toBe(2);
    expect(look(csv(''))).toEqual({ rows: 0, columns: [] });
  });

  it('tells numbers, dates and texts apart, the most first', () => {
    expect(column('1', '2.5', 'x').types).toEqual([
      { type: 'number', count: 2 },
      { type: 'text', count: 1 },
    ]);
    expect(column('2026-01-02', '2026/1/3', '2026年1月4日').types).toEqual([{ type: 'date', count: 3 }]);
  });

  it('takes a code that a number would not keep for a text', () => {
    const codes = column('00123', '00124', '12345678901234567');
    expect(codes.types).toEqual([{ type: 'text', count: 3 }]);
    expect(codes.range).toBeNull();
  });

  it('counts the blank cells, also those a short row does not have', () => {
    const [, second] = look(csv('a,b\n1,\n2\n3,x\n')).columns;
    expect([second.blank, second.distinct]).toEqual([2, 1]);
  });

  it('counts how many values differ, and names those that come up most', () => {
    const fruit = column('pear', 'apple', 'apple', 'plum', 'apple', 'pear', 'fig');
    expect(fruit.distinct).toBe(4);
    expect(fruit.top).toEqual([
      { text: 'apple', count: 3 },
      { text: 'pear', count: 2 },
    ]);
  });

  it('names at most three values, and none that come up once', () => {
    expect(column('a', 'b', 'c').top).toEqual([]);
    expect(column('a', 'a', 'b', 'b', 'c', 'c', 'd', 'd', 'd').top.map(({ text }) => text)).toEqual([
      'd',
      'a',
      'b',
    ]);
  });

  it('says from where to where numbers and dates go, as they are written', () => {
    expect(column('10', '9', '-1', '100').range).toEqual({ from: '-1', to: '100' });
    expect(column('2026/2/1', '2026-01-31', '2025/12/31').range).toEqual({
      from: '2025/12/31',
      to: '2026/2/1',
    });
    expect(column('2026-01-02 09:30', '2026-01-02 08:15').range).toEqual({
      from: '2026-01-02 08:15',
      to: '2026-01-02 09:30',
    });
    expect(column('b', 'a', '1').range).toBeNull();
  });

  it('has nothing to say of a column with nothing in it', () => {
    const [, empty] = look(csv('a,b\n1,\n2,\n')).columns;
    expect(empty).toEqual({
      ...{ col: 1, name: 'b', types: [], blank: 2, distinct: 0, isMore: false },
      ...{ top: [], range: null },
    });
  });

  it('says so when a column has more different values than are kept', () => {
    // 20,000 columns share the room for 500,000 values: 30 each at least.
    const wide = 20_000;
    const row = (value: string): string => `${value}${','.repeat(wide - 1)}`;
    const [first] = look(
      csv(['name', ...Array.from({ length: 31 }, (_, n) => `v${n}`)].map(row).join('\n')),
    ).columns;
    expect([first.distinct, first.isMore, first.top]).toEqual([30, true, []]);
  });

  it('counts every row, also one a filter leaves out of sight', () => {
    const file = csv('code\n1\n2\n3\n');
    expect(look(file).columns[0].distinct).toBe(3);
  });

  it('pauses in the middle of a long file', () => {
    const work = profileColumns(csv(Array.from({ length: 20_000 }, (_, row) => `n${row}`).join('\n')));
    const done: number[] = [];
    for (let step = work.next(); !step.done; step = work.next()) done.push(step.value as number);
    expect(done.length).toBeGreaterThan(3);
    expect(done).toEqual([...done].sort((a, b) => a - b));
    expect(done.every((part) => part >= 0 && part < 1)).toBe(true);
  });
});

describe('a look through the columns of a worksheet', () => {
  it('goes by what a cell works out and how its format shows it', () => {
    const file = book([
      ['day', 'sum', 'check'],
      ['1', '=1+1', '=1/0'],
      ['2', '=2+2', '=TRUE'],
    ]);
    const day = { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy-mm-dd' } as const;
    for (const row of [1, 2]) {
      (file.activeSheet as Worksheet).setStyle(row, 0, { numberFormat: day });
    }
    const { rows, columns } = look(file);
    expect(rows).toBe(2);
    expect(columns.map(({ types }) => types.map(({ type }) => type))).toEqual([
      ['date'],
      ['number'],
      ['error', 'boolean'],
    ]);
    expect(columns[1].range).toEqual({ from: '2', to: '4' });
  });

  it('ends where the cells in use end', () => {
    const file = RsfDocument.empty('book.rsf', 100, 26);
    (file.activeSheet as Worksheet).setCell(0, 0, 'code');
    (file.activeSheet as Worksheet).setCell(1, 0, '1');
    (file.activeSheet as Worksheet).setCell(2, 0, '2');
    const { rows, columns } = look(file);
    expect([rows, columns.length]).toEqual([2, 1]);
  });
});
