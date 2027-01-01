// SPDX-License-Identifier: MIT
// Values that went to another row (`src/core/compare/moved-values.ts`): found
// where a column slipped or stayed behind, and not claimed for ordinary edits.
import { describe, expect, it } from 'vitest';
import { findMovedValues, type ColumnMoves } from '../../../src/core/compare/moved-values';
import { compareTables, type TableComparison } from '../../../src/core/compare/tables';

/** The same "random" numbers on every run (mulberry32). */
function dice(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * below);
  };
}

type Dice = ReturnType<typeof dice>;

const pick = <T>(list: readonly T[], roll: Dice): T => list[roll(list.length)];
const FAMILY = '佐藤 鈴木 高橋 田中 伊藤 渡辺 山本 中村 小林 加藤'.split(' ');
const GIVEN = '一郎 花子 健太 美咲 翔 陽菜 大輔 葵 拓也 結衣'.split(' ');
const STATES = ['済', '未', '保留'];
const CITIES = ['東京', '大阪', '名古屋', '福岡'];
const HEAD = ['番号', '氏名', '住所', '金額', '状態', '日付', '支店'];
const [NAME, ADDRESS, AMOUNT, STATE, DATE, CITY] = [1, 2, 3, 4, 5, 6];

const pad = (n: number): string => String(n).padStart(2, '0');
const address = (roll: Dice): string =>
  `${pick([...'東西南北'], roll)}${roll(9) + 1}-${roll(30) + 1}-${roll(20) + 1}`;

function people(count: number, roll: Dice, firstId = 0): string[][] {
  return Array.from({ length: count }, (_, i) => [
    String(firstId + i).padStart(5, '0'),
    pick(FAMILY, roll) + pick(GIVEN, roll),
    address(roll),
    String(20_000 + 500 * roll(140)),
    pick(STATES, roll),
    `2026-${pad(roll(12) + 1)}-${pad(roll(28) + 1)}`,
    pick(CITIES, roll),
  ]);
}

const copy = (rows: string[][]): string[][] => rows.map((row) => [...row]);

/** Real edits among the others: new addresses, and rows that leave and join. */
function withEdits(rows: string[][], roll: Dice): string[][] {
  for (const row of rows) {
    if (roll(100) < 3) row[ADDRESS] = `${address(roll)}-${roll(9)}`;
  }
  return [...rows.filter(() => roll(100) >= 2), ...people(3, roll, 90_000)];
}

async function look(before: string[][], after: string[][]): Promise<[ColumnMoves, TableComparison]> {
  const table = await compareTables([HEAD, ...before], [HEAD, ...after]);
  return [await findMovedValues(table), table];
}

const namesOf = ({ moved }: ColumnMoves): string[] => moved.map(({ column }) => column.name);

const ROUNDS = 12;

/** `change` made to tables of several sizes, and what is found in each. */
async function rounds(change: (rows: string[][], roll: Dice) => string[][]): Promise<ColumnMoves[]> {
  const all: ColumnMoves[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    const roll = dice(round + 1);
    const before = people(60 + roll(400), roll);
    all.push((await look(before, withEdits(change(copy(before), roll), roll)))[0]);
  }
  return all;
}

describe('a column whose values stand in other rows', () => {
  it.each([1, -1, 2])('is found when it slipped by rows: %i', async (by) => {
    const all = await rounds((rows, roll) => {
      const from = 2 + roll(Math.floor(rows.length / 2));
      const values = rows.map((row) => row[ADDRESS]);
      for (let i = from; i < rows.length; i++) rows[i][ADDRESS] = values[i + by] ?? '';
      return rows;
    });
    for (const found of all) {
      expect(namesOf(found)).toEqual(['住所']);
      expect(found.moved[0].offset).toBe(by);
    }
  });

  it('is found when it alone was sorted, or stayed where it was while the others were', async () => {
    const sorted = await rounds((rows) => {
      const values = rows.map((row) => row[ADDRESS]).sort();
      rows.forEach((row, i) => (row[ADDRESS] = values[i]));
      return rows;
    });
    const leftBehind = await rounds((rows) => {
      const values = rows.map((row) => row[ADDRESS]);
      const others = [...rows].sort((a, b) => Number(a[AMOUNT]) - Number(b[AMOUNT]));
      return others.map((row, i) => row.map((value, col) => (col === ADDRESS ? values[i] : value)));
    });
    for (const found of [...sorted, ...leftBehind]) {
      expect(namesOf(found)).toEqual(['住所']);
      expect(found.moved[0].offset).toBeNull();
    }
  });

  it('says how many rows, and which is the first', async () => {
    const before = people(50, dice(7));
    const after = copy(before);
    for (let i = 40; i < 49; i++) after[i][ADDRESS] = before[i + 1][ADDRESS];
    after[49][ADDRESS] = '';
    const [found] = await look(before, after);
    expect(found.moved).toHaveLength(1);
    expect(found.moved[0]).toMatchObject({ rows: 9, offset: 1, at: 40 });
  });

  it('is found in numbers and dates too, when all of them slipped', async () => {
    const roll = dice(5);
    const before = people(80, roll).map((row, i) => [
      ...row.slice(0, 3),
      String(1000 + i * i * 7),
      ...row.slice(4),
    ]);
    const after = copy(before);
    for (let i = 20; i < 79; i++) after[i][AMOUNT] = before[i + 1][AMOUNT];
    const [found] = await look(before, after);
    expect(namesOf(found)).toEqual(['金額']);
    expect(found.moved[0]).toMatchObject({ rows: 59, offset: 1 });
  });

  it('knows a value that is also written another way', async () => {
    const before = people(40, dice(3)).map((row, i) => [...row.slice(0, 2), `Ａ棟 ${i}`, ...row.slice(3)]);
    const after = copy(before);
    for (let i = 10; i < 39; i++) after[i][ADDRESS] = `A棟 ${i + 1}`;
    const [found] = await look(before, after);
    expect(found.moved[0]).toMatchObject({ rows: 29, offset: 1 });
  });
});

describe('ordinary changes', () => {
  const day = (date: string): string =>
    new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const each =
    (edit: (row: string[], roll: Dice) => void) =>
    (rows: string[][], roll: Dice): string[][] => {
      rows.forEach((row) => edit(row, roll));
      return rows;
    };

  it.each<[string, (rows: string[][], roll: Dice) => string[][]]>([
    ['every amount raised by 1,000', each((row) => (row[AMOUNT] = String(Number(row[AMOUNT]) + 1000)))],
    [
      'every amount raised by 3%',
      each((row) => (row[AMOUNT] = String(Math.round(Number(row[AMOUNT]) * 1.03)))),
    ],
    ['a new amount for everyone', each((row, roll) => (row[AMOUNT] = String(20_000 + 500 * roll(140))))],
    ['most states moved on', each((row, roll) => void (roll(10) < 6 && (row[STATE] = '済')))],
    ['every state drawn again', each((row, roll) => (row[STATE] = pick(STATES, roll)))],
    ['every date a day later', each((row) => (row[DATE] = day(row[DATE])))],
    ['every date written with slashes', each((row) => (row[DATE] = row[DATE].replaceAll('-', '/')))],
    ['whole rows sorted', (rows) => rows.sort((a, b) => Number(a[AMOUNT]) - Number(b[AMOUNT]))],
    [
      'another city for a third',
      each((row, roll) => void (roll(3) === 0 && (row[CITY] = pick(CITIES, roll)))),
    ],
    [
      'a tenth with a new address',
      each((row, roll) => void (roll(10) === 0 && (row[ADDRESS] = address(roll)))),
    ],
    ['a few corrected names', each((row, roll) => void (roll(30) === 0 && (row[NAME] += '子')))],
  ])('are not taken for it: %s', async (_what, change) => {
    for (const found of await rounds(change)) {
      expect(namesOf(found)).toEqual([]);
    }
  });

  it('leave a column undecided whose values repeat too much to tell', async () => {
    const roll = dice(11);
    const before = people(300, roll);
    const after = copy(before);
    for (let i = 20; i < 299; i++) after[i][STATE] = before[i + 1][STATE];
    const [found, table] = await look(before, after);
    expect(table.columns.find(({ name }) => name === '状態')!.changed).toBeGreaterThan(100);
    expect([namesOf(found), found.undecided.map(({ name }) => name)]).toEqual([[], ['状態']]);
  });

  it('are no matter of it where fewer than five rows changed, or the column is left out', async () => {
    const before = people(30, dice(2));
    const after = copy(before);
    for (let i = 0; i < 4; i++) after[i][ADDRESS] = before[i + 1][ADDRESS];
    expect(namesOf((await look(before, after))[0])).toEqual([]);
    for (let i = 0; i < 20; i++) after[i][ADDRESS] = before[i + 1][ADDRESS];
    const rows = [
      [HEAD, ...before],
      [HEAD, ...after],
    ] as const;
    const first = await compareTables(...rows);
    const id = first.columns[ADDRESS].id;
    const without = await compareTables(...rows, { skip: new Set([id]) });
    expect(namesOf(await findMovedValues(first))).toEqual(['住所']);
    expect(namesOf(await findMovedValues(without))).toEqual([]);
  });
});
