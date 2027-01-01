// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  compareTables,
  MAX_KEY_COLUMNS,
  type CompareTablesOptions,
  type TableComparison,
} from '../../../src/core/compare/tables';

type Cell = string | number;

const text = (rows: Cell[][]): string[][] => rows.map((row) => row.map(String));

const compare = (left: Cell[][], right: Cell[][], options?: CompareTablesOptions): Promise<TableComparison> =>
  compareTables(text(left), text(right), options);

/** The counts that are not zero, unchanged rows left out. */
const found = ({ counts }: TableComparison): Partial<TableComparison['counts']> =>
  Object.fromEntries(Object.entries(counts).filter(([kind, count]) => kind !== 'same' && count > 0));

const keyNames = (result: TableComparison): string[] => result.keys.map((column) => column.name);
const name = (i: number): string => `Item ${(i * 7919) % 1000}`;
const rows = <T extends Cell>(count: number, row: (i: number) => T[]): T[][] =>
  Array.from({ length: count }, (_, i) => row(i));
const copy = (table: Cell[][]): Cell[][] => table.map((row) => [...row]);

describe('rows are matched by what names them', () => {
  it('sees one added row in a table numbered again after it', async () => {
    const items = rows<Cell>(200, (i) => [name(i), i % 13]);
    const more = copy(items);
    more.splice(50, 0, ['New item', 5]);
    const numbered = (table: Cell[][]): Cell[][] => [
      ['No', 'name', 'qty'],
      ...table.map((row, i) => [i + 1, ...row]),
    ];
    const result = await compare(numbered(items), numbered(more));
    expect(result.counts.added).toBe(1);
    expect(result.counts.removed).toBe(0);
    // The running number is the only thing that changed, and the result says so.
    const [number, ...others] = result.columns;
    expect([number.changed, ...others.map((column) => column.changed)]).toEqual([150, 0, 0]);
    const without = await compare(numbered(items), numbered(more), { skip: new Set([number.id]) });
    expect(found(without)).toEqual({ added: 1 });
  });

  it('keeps to a running number as long as it counts the same rows', async () => {
    const before = [['id', 'price'], ...rows<Cell>(8, (i) => [i + 1, 100 + i * 10])];
    const some = copy(before);
    some[3][1] = 5;
    some[6][1] = 7;
    const changed = await compare(before, some);
    expect(keyNames(changed)).toEqual(['id']);
    expect(found(changed)).toEqual({ changed: 2 });
    // Every price went up: still the same rows.
    const all = before.map(([id, price], i) => [id, i === 0 ? price : Number(price) + 1]);
    expect(found(await compare(before, all))).toEqual({ changed: 8 });
    // A row put in, and all after it counted again.
    const items = rows<Cell>(3000, (i) => [`part ${i}`]);
    const more = [...items.slice(0, 1500), ['new part'], ...items.slice(1500)];
    const numbered = (table: Cell[][]): Cell[][] => [
      ['id', 'part'],
      ...table.map((row, i) => [i + 1, ...row]),
    ];
    const result = await compare(numbered(items), numbered(more));
    expect(keyNames(result)).toEqual(['part']);
    expect(result.counts.added).toBe(1);
  });

  it('goes by codes and names even when everything beside them changed', async () => {
    const before = [['name', 'price'], ...rows<Cell>(30, (i) => [name(i), i])];
    const after = [['name', 'price'], ...rows<Cell>(30, (i) => [name(i), i + 0.5])];
    const result = await compare(before, after);
    expect(keyNames(result)).toEqual(['name']);
    expect(found(result)).toEqual({ changed: 30 });
  });

  it('uses a key that repeats once, and matches the repeated rows from the top', async () => {
    const before: Cell[][] = [
      ['code', 'name', 'qty'],
      ...rows<Cell>(200, (i) => [`C${i}`, name(i % 20), i % 13]),
    ];
    before[180][0] = 'C190';
    const after = copy(before);
    after.splice(1, 120);
    after[5][2] = 99;
    const result = await compare(before, after);
    expect(keyNames(result)).toEqual(['code']);
    expect(found(result)).toEqual({ removed: 120, changed: 1 });
    expect(result.repeatedKeys).toBeGreaterThan(0);
  });

  it('combines two columns when one alone does not tell the rows apart', async () => {
    const shops = ['Tokyo', 'Osaka', 'Fukuoka', 'Sapporo'];
    const before: Cell[][] = [['shop', 'date', 'sales']];
    for (let day = 1; day <= 28; day++) {
      for (const shop of shops)
        before.push([shop, `2026-12-${String(day).padStart(2, '0')}`, (day * 37) % 7]);
    }
    const after = [
      before[0],
      ...copy(before.slice(1)).sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
    ];
    after[3][2] = 100;
    const result = await compare(before, after);
    expect(keyNames(result)).toEqual(['shop', 'date']);
    expect(result.counts).toMatchObject({ changed: 1, added: 0, removed: 0 });
    expect(result.reordered).toBe(true);
  });

  it('matches rows without a key by what they hold', async () => {
    const before = [
      ['kind', 'size', 'note'],
      ['x', '1', 'first'],
      ['x', '1', 'first'],
      ['y', '2', 'second'],
      ['y', '2', 'second'],
      ['z', '3', 'third'],
    ];
    const after = [before[0], before[1], before[2], before[3], ['z', '3', 'other']];
    const result = await compare(before, after);
    expect(result.keys).toEqual([]);
    expect(result.counts).toMatchObject({ same: 3, changed: 1, removed: 1 });
  });

  it('stays right in a long table without a key where every row changed', async () => {
    const before: Cell[][] = [
      ['a', 'b', 'c'],
      ...rows<Cell>(3000, (i) => [i % 50, `Note ${(i * 31) % 2600}`, i % 7]),
    ];
    const after = before.map((row, i) => (i > 0 ? [row[0], row[1], Number(row[2]) + 1] : row));
    after.splice(5, 1);
    expect(found(await compare(before, after))).toEqual({ changed: 2999, removed: 1 });
  });

  it('tells a row that moved from one that moved and changed', async () => {
    const before: Cell[][] = [['id', 'name'], ...rows<Cell>(200, (i) => [`C${i}`, name(i)])];
    const after = copy(before);
    const [row] = after.splice(100, 1);
    after.splice(5, 0, row);
    expect(found(await compare(before, after))).toEqual({ moved: 1 });
    row[1] = 'Changed';
    const result = await compare(before, after);
    expect(found(result)).toEqual({ changed: 1 });
    expect(result.steps.find((step) => step.kind === 'changed')?.moved).toBe(true);
  });

  it('says that a table was only sorted again', async () => {
    const before: Cell[][] = [['id', 'name'], ...rows<Cell>(200, (i) => [`C${i}`, name(i)])];
    const after = [before[0], ...before.slice(1).sort((x, y) => (x[1] < y[1] ? -1 : 1))];
    const result = await compare(before, after);
    expect(result.counts).toMatchObject({ changed: 0, added: 0, removed: 0 });
    expect(result.reordered).toBe(true);
  });
});

describe('the columns the user picks', () => {
  const before = [
    ['Region', 'Code', 'Qty'],
    ['EU', '1', '5'],
    ['US', '1', '6'],
    ['', '1', '7'],
  ];
  const after = [
    ['Region', 'Code', 'Qty'],
    ['US', '1', '6'],
    ['EU', '1', '8'],
  ];

  it('match by several columns, whatever their order in the file', async () => {
    const { columns } = await compare(before, after);
    const ids = [columns[1].id, columns[0].id];
    const result = await compare(before, after, { match: { columns: ids } });
    expect(keyNames(result)).toEqual(['Region', 'Code']);
    expect(result.counts).toMatchObject({ changed: 1, removed: 1, added: 0 });
  });

  it('match the nth row with the nth when asked to', async () => {
    const result = await compare(before, after, { match: 'order' });
    expect(result.counts).toMatchObject({ changed: 2, removed: 1 });
  });

  it('match by at most the documented number of columns', async () => {
    const wide = [rows(12, (i) => [`h${i}`]).flat(), rows(12, (i) => [`v${i}`]).flat()];
    const { columns } = await compare(wide, wide);
    const result = await compare(wide, wide, { match: { columns: columns.map((column) => column.id) } });
    expect(result.keys).toHaveLength(MAX_KEY_COLUMNS);
  });

  it('are ignored when the tables do not have them', async () => {
    const result = await compare(before, after, { match: { columns: ['=gone'] } });
    expect(result.keys).toEqual([]);
  });
});

describe('headings and notes', () => {
  it('finds the headings below notes, and counts the notes that differ', async () => {
    const before: Cell[][] = [
      ['Sales report', '', ''],
      ['Printed 2026-12-21', '', ''],
      ['code', 'name', 'qty'],
      ...rows<Cell>(200, (i) => [`C${i}`, name(i), i % 13]),
    ];
    const after = copy(before);
    after[1][0] = 'Printed 2026-12-28';
    after[20][2] = 99;
    const result = await compare(before, after);
    expect(found(result)).toEqual({ changed: 1 });
    expect(result).toMatchObject({ noteRows: 2, changedNotes: 1, hasHeader: true });
    expect(result.right.offset).toBe(3);
  });

  it('compares the first row of a table without headings', async () => {
    const before = rows<Cell>(200, (i) => [`C${i}`, name(i), i % 13]);
    const after = copy(before);
    after[0][2] = 77;
    after[9][2] = 99;
    const result = await compare(before, after);
    expect(result.hasHeader).toBe(false);
    expect(found(result)).toEqual({ changed: 2 });
  });

  it('takes the first row as the user says', async () => {
    const table = [
      ['id', 'name'],
      ['1', 'x'],
    ];
    expect((await compare(table, table, { header: 'no' })).counts.same).toBe(2);
    expect((await compare(table, table, { header: 'yes' })).counts.same).toBe(1);
  });

  it('keeps apart two columns with the same heading', async () => {
    const before = [
      ['id', 'note', 'note'],
      ['1', 'a', 'b'],
      ['2', 'c', 'd'],
    ];
    const after = [before[0], ['1', 'a', 'X'], before[2]];
    const result = await compare(before, after);
    expect(found(result)).toEqual({ changed: 1 });
    expect(result.columns.map((column) => column.changed)).toEqual([0, 0, 1]);
  });

  it('compares values that stand beyond the last heading', async () => {
    const before = [
      ['id', 'a'],
      ['1', 'x', 'extra'],
      ['2', 'y'],
    ];
    const after = [before[0], ['1', 'x', 'other'], before[2]];
    expect(found(await compare(before, after))).toEqual({ changed: 1 });
  });
});

describe('columns that are only in one table', () => {
  it('reports an added column without calling every row changed', async () => {
    const result = await compare(
      [
        ['id', 'a'],
        ['1', 'x'],
        ['2', 'y'],
      ],
      [
        ['id', 'a', 'z'],
        ['1', 'x', '1'],
        ['2', 'y', '2'],
      ],
    );
    expect(found(result)).toEqual({});
    expect(result.columns.filter((column) => column.left < 0).map((column) => column.name)).toEqual(['z']);
  });

  it('recognizes a renamed column by its values', async () => {
    const before: Cell[][] = [
      ['id', 'name', 'unit price'],
      ...rows<Cell>(200, (i) => [`C${i}`, name(i), i * 10]),
    ];
    const after = copy(before);
    after[0][2] = 'price';
    const result = await compare(before, after);
    expect(found(result)).toEqual({});
    expect(result.columns.map((column) => column.formerName)).toEqual([undefined, undefined, 'unit price']);
  });

  it('compares against a file with headings only', async () => {
    const result = await compare(
      [['id', 'a']],
      [
        ['id', 'a'],
        ['1', 'x'],
      ],
    );
    expect(found(result)).toEqual({ added: 1 });
  });

  it('compares two empty tables', async () => {
    const result = await compare([], []);
    expect(result.steps).toEqual([]);
    expect(result.columns).toEqual([]);
  });
});

describe('a different writing of the same value', () => {
  it('tells what saving in a spreadsheet program does to a CSV file', async () => {
    const before: Cell[][] = [
      ['code', 'name', 'date', 'amount'],
      ...rows<Cell>(200, (i) => [
        String(i + 1).padStart(5, '0'),
        name(i),
        `2026-12-${String((i % 28) + 1).padStart(2, '0')}`,
        i * 100,
      ]),
    ];
    const after = before.map((row, i) =>
      i > 0 ? [Number(row[0]), row[1], String(row[2]).replace(/-0?/g, '/'), row[3]] : row,
    );
    after[10][3] = 1;
    const result = await compare(before, after);
    expect(keyNames(result)).toEqual(['code']);
    // A code without its zeros is another value; a date with other marks is the same one.
    expect(found(result)).toEqual({ changed: 200 });
    const [code, , date, amount] = result.columns;
    expect([code.changed, code.zeros, code.zerosAt, code.restyled]).toEqual([200, 200, 0, 0]);
    expect([date.changed, date.restyled, [...date.reasons]]).toEqual([0, 200, [['date', 200]]]);
    expect([amount.changed, amount.zeros, amount.changedAt]).toEqual([1, 0, 9]);
  });

  it('sets apart a row whose only difference is how its values are written', async () => {
    const before = [
      ['id', 'v', 'code'],
      ['1', 'a ', '007'],
      ['2', 'b ', 'x'],
    ];
    const after = [before[0], ['1', 'a', '7'], ['2', 'b', 'x']];
    const result = await compare(before, after);
    expect(found(result)).toEqual({ changed: 1, style: 1 });
    const [first, second] = result.steps;
    const how = (step: (typeof result.steps)[number]) =>
      result.columns.map((column) => result.difference(step, column));
    expect([how(first), how(second)]).toEqual([
      [null, 'style', 'zeros'],
      [null, 'style', null],
    ]);
  });

  it('knows fractions a computer adds, invisible characters and dates', async () => {
    const before: Cell[][] = [
      ['id', 'v'],
      ['1', '0.3'],
      ['2', 'ガラス'],
      ['3', 'abc'],
      ['4', '2026-12-08'],
      ['5', '1200 yen'],
    ];
    const after: Cell[][] = [
      ['id', 'v'],
      ['1', String(0.1 + 0.2)],
      ['2', 'ガラス'.normalize('NFD')],
      ['3', 'ab\u200bc'],
      ['4', '2026/12/8'],
      ['5', '1200'],
    ];
    const result = await compare(before, after);
    expect(found(result)).toEqual({ style: 4, changed: 1 });
    expect([...result.columns[1].reasons.keys()].sort()).toEqual(['date', 'fraction', 'invisible', 'width']);
  });

  it('leaves out a column that differs in every row, so the real change can be seen', async () => {
    const before: Cell[][] = [
      ['id', 'a', 'exported at'],
      ...rows<Cell>(200, (i) => [`C${i}`, i % 13, `2026-12-21 10:${i}`]),
    ];
    const after = before.map((row, i) => (i > 0 ? [row[0], row[1], `2026-12-28 09:${i}`] : row));
    after[7][1] = 99;
    const { columns } = await compare(before, after);
    expect(columns.map((column) => column.changed)).toEqual([0, 1, 200]);
    const without = await compare(before, after, { skip: new Set([columns[2].id]) });
    expect(found(without)).toEqual({ changed: 1 });
    expect(without.columns.find((column) => column.skipped)?.name).toBe('exported at');
  });
});

describe('the result', () => {
  it('names the cells that differ', async () => {
    const result = await compare(
      [
        ['id', 'a', 'b'],
        ['1', 'x', '10'],
      ],
      [
        ['id', 'a', 'b'],
        ['1', 'y', '10 '],
      ],
    );
    const [step] = result.steps;
    expect(result.columns.map((column) => result.difference(step, column))).toEqual([null, 'value', 'style']);
    expect(result.value(step, result.columns[1], 'left')).toBe('x');
    expect(result.value(step, result.columns[1], 'right')).toBe('y');
  });

  it('holds every row of both files exactly once', async () => {
    const before: Cell[][] = [['id', 'v'], ...rows<Cell>(300, (i) => [`C${(i * 17) % 300}`, i % 5])];
    const after = [before[0], ...before.slice(30).filter((_, i) => i % 7 !== 0), ['new', 1], ['', '']];
    const result = await compare(before, after);
    const sides = (side: 'left' | 'right'): number[] =>
      result.steps
        .map((step) => step[side])
        .filter((row) => row >= 0)
        .sort((x, y) => x - y);
    expect(sides('left')).toEqual(rows(before.length - 1, (i) => [i]).flat());
    expect(sides('right')).toEqual(rows(after.length - 1, (i) => [i]).flat());
  });

  it('gives the browser a turn when it is asked to', async () => {
    let turns = 0;
    const table = [['id', 'v'], ...rows(2000, (i) => [`C${i}`, 'x'])];
    await compareTables(table, table, {}, () => {
      turns++;
      return Promise.resolve();
    });
    expect(turns).toBeGreaterThan(5);
  });
});
