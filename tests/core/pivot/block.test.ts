// SPDX-License-Identifier: MIT
/** What the rows and columns of a pivot table are about: looking a value up, and following the cells. */
import { describe, expect, it } from 'vitest';
import {
  type AskedItem,
  movePivotBlocks,
  type PivotBlock,
  pivotBlocksAfterRangeMove,
  pivotCell,
  type PivotLine,
  shiftPivotBlocksForDelete,
  shiftPivotBlocksForInsert,
  tidyPivotBlocks,
} from '../../../src/core/pivot/block';
import { type FormulaValue, numberValue, textValue } from '../../../src/core/formula/value';
import { RsfDocument } from '../../../src/core/rsf/document';
import { pivotBlocksFromJson, pivotBlocksToJson } from '../../../src/core/rsf/pivot-blocks';

const line = (...items: PivotLine['items']): PivotLine => ({ items });

/** Two fields down, months across with two values each, from B3 on. */
const BLOCK: PivotBlock = {
  ...{ top: 2, left: 1, bottom: 8, right: 6 },
  values: [
    ['Sum of Sales', 'Sales'],
    ['Average of Sales', 'Sales'],
  ],
  rowFields: [['Region'], ['Rep', 'Employee']],
  columnFields: [['Date']],
  rows: [null, null, line('East', 'Ann'), line('East', ''), line('East'), line('West', 7), line()],
  columns: [
    null,
    null,
    { items: [['Jan', 1]], value: 0 },
    { items: [['Jan', 1]], value: 1 },
    { items: [], value: 0 },
    { items: [], value: 1 },
  ],
};

const asked = (...items: Array<string | number>): AskedItem[] =>
  Array.from({ length: items.length / 2 }, (_item, i) => {
    const [field, item] = [items[2 * i], items[2 * i + 1]];
    const value: FormulaValue = typeof item === 'number' ? numberValue(item) : textValue(item);
    return [String(field), value];
  });

describe('looking a value up', () => {
  it.each<[string, Array<string | number>, [number, number]]>([
    ['Sales', [], [6, 4]],
    ['average of sales', [], [6, 5]],
    ['Sales', ['Region', 'east'], [4, 4]],
    ['Sales', ['Region', 'East', 'Rep', 'Ann'], [2, 4]],
    ['Sales', ['Employee', 'Ann', 'REGION', 'East', 'Date', 'Jan'], [2, 2]],
    ['Average of Sales', ['Region', 'West', 'Rep', 7, 'Date', 1], [5, 3]],
    ['Sales', ['Region', 'West', 'Rep', '7'], [5, 4]],
    ['Sales', ['Region', 'East', 'Rep', '(blank)'], [3, 4]],
    ['Sales', ['Region', 'East', 'Rep', ''], [3, 4]],
  ])('%s for %j', (value, items, [row, col]) => {
    expect(pivotCell(BLOCK, value, asked(...items))).toEqual({ row, col });
  });

  it.each<[string, Array<string | number>, string]>([
    ['Cost', [], 'a value that is not there'],
    ['Sales', ['Region', 'North'], 'an item that is not there'],
    ['Sales', ['Region', 'West'], 'a subtotal that is not shown'],
    ['Sales', ['Rep', 'Ann'], 'an item without the one it is in'],
    ['Sales', ['Region', 'East', 'Region', 'East'], 'a field twice'],
    ['Sales', ['Region', 'East', 'City', 'Rome'], 'a field that is not there'],
    ['Sales', ['Date', 2], 'a month that is not there'],
  ])('%s for %j finds nothing: %s', (value, items) => {
    expect(pivotCell(BLOCK, value, asked(...items))).toBeNull();
  });
});

describe('rows and columns that come, go and move', () => {
  const area = ([{ top, left, bottom, right }]: readonly PivotBlock[]): number[] => [
    top,
    left,
    bottom,
    right,
  ];
  const total = (blocks: readonly PivotBlock[]): number[] | null => {
    const cell = blocks.length === 0 ? null : pivotCell(blocks[0], 'Sales', []);
    return cell && [blocks[0].top + cell.row, blocks[0].left + cell.col];
  };

  it('follows its cells when lines are put in', () => {
    const before = shiftPivotBlocksForInsert([BLOCK], 'row', 0, 2);
    expect([area(before), total(before)]).toEqual([
      [4, 1, 10, 6],
      [10, 5],
    ]);
    const inside = shiftPivotBlocksForInsert([BLOCK], 'row', 5, 2);
    expect([area(inside), total(inside), inside[0].rows.length]).toEqual([[2, 1, 10, 6], [10, 5], 9]);
    const behind = [BLOCK];
    expect(shiftPivotBlocksForInsert(behind, 'col', 7, 1)).toBe(behind);
    expect(total(shiftPivotBlocksForInsert([BLOCK], 'col', 3, 1))).toEqual([8, 6]);
  });

  it('loses the lines that are deleted', () => {
    const rows = shiftPivotBlocksForDelete([BLOCK], 'row', 1, 5);
    expect([area(rows), rows[0].rows]).toEqual([
      [1, 1, 3, 6],
      [line('East'), line('West', 7), line()],
    ]);
    expect(total(shiftPivotBlocksForDelete([BLOCK], 'col', 5, 1))).toBeNull();
    expect(shiftPivotBlocksForDelete([BLOCK], 'row', 0, 20)).toEqual([]);
  });

  it('goes along when all of it moves, and has its own lines in their new order', () => {
    expect(area(movePivotBlocks([BLOCK], 'row', 1, 9, 20))).toEqual([12, 1, 18, 6]);
    const [within] = movePivotBlocks([BLOCK], 'row', 8, 1, 4);
    expect(within.rows.slice(2, 4)).toEqual([line(), line('East', 'Ann')]);
    const [taken] = movePivotBlocks([BLOCK], 'row', 8, 1, 20);
    expect([taken.bottom, pivotCell(taken, 'Sales', [])]).toEqual([7, null]);
  });

  it('goes along with its cells, and is gone where others are put over it', () => {
    const from = { top: 0, left: 0, bottom: 9, right: 9 };
    const to = { top: 20, left: 3, bottom: 29, right: 12 };
    expect(area(pivotBlocksAfterRangeMove([BLOCK], from, to))).toEqual([22, 4, 28, 9]);
    expect(pivotBlocksAfterRangeMove([BLOCK], to, from)).toEqual([]);
    const part = [BLOCK];
    expect(pivotBlocksAfterRangeMove(part, { ...from, bottom: 5 }, { ...to, bottom: 25 })).toBe(part);
  });

  it('is cut to the worksheet', () => {
    const [cut] = tidyPivotBlocks([BLOCK], 6, 4);
    expect([cut.bottom, cut.right, cut.rows.length, cut.columns.length]).toEqual([5, 3, 4, 3]);
    expect(tidyPivotBlocks([BLOCK], 2, 4)).toEqual([]);
  });
});

describe('in a .rsf file', () => {
  const JSON_BLOCK = pivotBlocksToJson([BLOCK])[0];
  const read = (value: unknown): PivotBlock[] | string => {
    const fail = (reason = 'bad-shape'): never => {
      throw new Error(reason);
    };
    try {
      return pivotBlocksFromJson(value, 100, 100, fail);
    } catch (error) {
      return (error as Error).message;
    }
  };

  it('is as it was after a save', () => {
    const doc = RsfDocument.empty('a.rsf', 20, 9);
    doc.setPivotBlocksOn(undefined, [BLOCK]);
    const loaded = RsfDocument.fromBytes(doc.toBytes(), 'a.rsf');
    expect(loaded.ok && loaded.doc.activeSheet.pivotBlocks).toEqual([BLOCK]);
    expect(JSON_BLOCK).toMatchObject({
      range: 'B3:G9',
      rows: [null, null, ['East', 'Ann'], ['East', ''], ['East'], ['West', 7], []],
    });
  });

  it.each<[string, unknown]>([
    ['no list', {}],
    ['a range spelled otherwise', [{ ...JSON_BLOCK, range: 'b3:g9' }]],
    ['too few rows', [{ ...JSON_BLOCK, rows: [null] }]],
    [
      'a value that is not there',
      [{ ...JSON_BLOCK, rows: [{ items: [], value: 2 }, null, null, null, null, null, null] }],
    ],
    ['an item of another kind', [{ ...JSON_BLOCK, rows: [[true], null, null, null, null, null, null] }]],
    ['a name that is no text', [{ ...JSON_BLOCK, values: [[1]] }]],
  ])('is refused with %s', (_what, value) => {
    expect(read(value)).toBe('bad-shape');
  });

  it('is refused with too much of anything', () => {
    expect(read([{ ...JSON_BLOCK, values: [['a', 'b', 'c']] }])).toBe('too-large');
    expect(read([{ ...JSON_BLOCK, values: [['a'.repeat(32_768)]] }])).toBe('too-large');
    expect(read([{ ...JSON_BLOCK, columns: [null, null, ['a', 'b'], null, null, null] }])).toBe('too-large');
    expect(read(new Array(1_001).fill(JSON_BLOCK))).toBe('too-large');
  });

  it('has none over another', () => {
    expect(read([JSON_BLOCK, JSON_BLOCK])).toEqual([BLOCK]);
  });
});
