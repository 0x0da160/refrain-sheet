// SPDX-License-Identifier: MIT
/** Merged cells as a list of blocks: finding, tidying, moving and laying them out, against a slow model. */
import { describe, expect, it } from 'vitest';
import type { CellRange } from '../../../src/core/clipboard';
import {
  mergeIndex,
  mergesAfterRangeMove,
  mergeSplitByMove,
  mergeSplitBySort,
  mergesEqual,
  mergesWithin,
  moveMerges,
  shiftMergesForDelete,
  shiftMergesForInsert,
  tidyMerges,
  withMerge,
  withoutMerges,
  type MergedRange,
} from '../../../src/core/workbook/merged-cells';
import { RsfDocument } from '../../../src/core/rsf/document';
import { joinedCells } from '../../../src/core/workbook/merged-layout';
import { parsePrintArea, printAreaToText } from '../../../src/core/workbook/print-area';
import { decodeRsf, encodeRsf, rsfFromTree, rsfTree, type RsfData } from '../../support/rsf-single-sheet';

const block = (text: string): MergedRange => {
  const range = parsePrintArea(text);
  if (!range) throw new Error(`not a range: ${text}`);
  return range;
};
const blocks = (text: string): MergedRange[] => (text ? text.split(' ').map(block) : []);
const texts = (list: readonly CellRange[]): string => list.map(printAreaToText).join(' ');

/** A repeatable source of numbers below `n`. */
function numbers(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * n);
  };
}

const ROWS = 14;
const COLS = 9;
const overlap = (a: CellRange, b: CellRange): boolean =>
  a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right;

function randomBlocks(next: (n: number) => number, count: number): CellRange[] {
  return Array.from({ length: count }, () => {
    const [top, left] = [next(ROWS), next(COLS)];
    return { top, left, bottom: top + next(4), right: left + next(4) };
  });
}

describe('the blocks a worksheet can have', () => {
  it('puts them in reading order, cuts them to the worksheet and drops single cells and overlaps', () => {
    expect(texts(tidyMerges(blocks('D1:E2 A1:B1 C5:C5 B1:C1 A9:Z99'), 10, 5))).toBe('A1:B1 D1:E2 A9:E10');
    expect(tidyMerges(blocks('A11:B12 F1:G1'), 10, 5)).toEqual([]);
    // Down to one cell once it is cut.
    expect(tidyMerges(blocks('E10:F11'), 10, 5)).toEqual([]);
  });

  it('keeps the same ones as asking every earlier block', () => {
    const next = numbers(7);
    for (let round = 0; round < 400; round++) {
      const list = randomBlocks(next, 1 + next(14));
      const slow: CellRange[] = [];
      const cut = list
        .map((r) => ({ ...r, bottom: Math.min(r.bottom, ROWS - 1), right: Math.min(r.right, COLS - 1) }))
        .filter((r) => r.bottom > r.top || r.right > r.left)
        .sort((a, b) => a.top - b.top || a.left - b.left || a.bottom - b.bottom || a.right - b.right);
      for (const one of cut) {
        if (!slow.some((other) => overlap(one, other))) slow.push(one);
      }
      expect(texts(tidyMerges(list, ROWS, COLS))).toBe(texts(slow));
    }
  });

  it('compares lists by their blocks', () => {
    expect(mergesEqual(blocks('A1:B1 C3:C4'), blocks('A1:B1 C3:C4'))).toBe(true);
    expect(mergesEqual(blocks('A1:B1'), blocks('A1:B2'))).toBe(false);
    expect(mergesEqual(blocks('A1:B1'), [])).toBe(false);
  });
});

describe('finding a block', () => {
  it('agrees with looking through the whole list, also across its tiles', () => {
    const next = numbers(3);
    for (let round = 0; round < 60; round++) {
      const spread = (list: CellRange[]): CellRange[] =>
        list.map((r) => ({
          top: r.top * 11,
          left: r.left * 5,
          bottom: r.bottom * 11 + 3,
          right: r.right * 5 + 1,
        }));
      const list = tidyMerges(spread(randomBlocks(next, 12)), 400, 100);
      const index = mergeIndex(list);
      for (let i = 0; i < 200; i++) {
        const [row, col] = [next(230), next(70)];
        const found = list.find((r) => overlap(r, { top: row, left: col, bottom: row, right: col })) ?? null;
        expect(index.at(row, col)).toBe(found);
        expect(index.covers(row, col)).toBe(found !== null && (found.top !== row || found.left !== col));
      }
    }
  });

  it('grows a range to whole blocks, however they lead from one to the next', () => {
    const chain = mergeIndex(blocks('B1:B3 C3:D3 D4:D5'));
    expect(texts([chain.expand(block('A1:B1'))])).toBe('A1:B3');
    expect(texts([chain.expand(block('C1:C3'))])).toBe('C1:D3');
    expect(texts([chain.expand(block('A3:C4'))])).toBe('A1:D5');
    const outside = block('F1:F9');
    expect(chain.expand(outside)).toBe(outside);

    const next = numbers(11);
    for (let round = 0; round < 400; round++) {
      const list = tidyMerges(randomBlocks(next, 10), ROWS, COLS);
      const range = randomBlocks(next, 1)[0];
      let slow = range;
      for (let i = 0; i <= list.length; i++) {
        for (const one of list.filter((r) => overlap(r, slow))) {
          slow = {
            top: Math.min(slow.top, one.top),
            left: Math.min(slow.left, one.left),
            bottom: Math.max(slow.bottom, one.bottom),
            right: Math.max(slow.right, one.right),
          };
        }
      }
      expect(mergeIndex(list).expand(range)).toEqual(slow);
    }
  });

  it('knows a range that is exactly one block', () => {
    const index = mergeIndex(blocks('A1:B2'));
    expect(index.exactly(block('A1:B2'))).toEqual(block('A1:B2'));
    expect(index.exactly(block('A1:B1'))).toBeNull();
    expect(index.exactly(block('C1:C1'))).toBeNull();
  });

  it('answers in good time for blocks laid out to be slow', () => {
    // Bricks that each lead to the next one, down two columns.
    const count = 150_000;
    const bricks = Array.from({ length: count }, (_, i) => ({
      top: i,
      left: i % 2,
      bottom: i + 1,
      right: i % 2,
    }));
    // Tall blocks side by side, with one short block beside them in every row.
    const tall = Array.from({ length: 8_000 }, (_, i) => ({ top: 0, left: i, bottom: count, right: i }));
    const short = Array.from({ length: count }, (_, i) => ({
      top: i + 1,
      left: 9_000,
      bottom: i + 1,
      right: 9_001,
    }));
    // Wide blocks over many that have ended, each stopped by the last one.
    const ended = Array.from({ length: 8_000 }, (_, i) => ({ top: 0, left: i, bottom: 1, right: i }));
    const wall = { top: 0, left: 8_000, bottom: count + 2, right: 8_000 };
    const wide = Array.from({ length: count }, (_, i) => ({
      top: i + 2,
      left: 0,
      bottom: i + 2,
      right: 8_000,
    }));
    const started = performance.now();
    const chain = mergeIndex(tidyMerges(bricks, count + 1, 2));
    expect(chain.ranges).toHaveLength(count);
    expect(chain.expand({ top: 0, left: 0, bottom: 0, right: 1 })).toEqual({
      top: 0,
      left: 0,
      bottom: count,
      right: 1,
    });
    expect(tidyMerges([...tall, ...short], count + 1, 10_000)).toHaveLength(8_000 + count);
    expect(tidyMerges([...ended, wall, ...wide], count + 3, 10_000)).toHaveLength(8_001);
    // About 0.5 s; asking block by block takes minutes.
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});

/** A worksheet of numbered cells, to compare what a block holds before and after a change. */
const grid = (rows: number, cols: number): number[][] =>
  Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (__, c) => r * 100 + c));
const cellsOf = (sheet: number[][], { top, left, bottom, right }: CellRange): number[] =>
  sheet.slice(top, bottom + 1).flatMap((line) => line.slice(left, right + 1));
const transpose = (sheet: number[][]): number[][] => sheet[0].map((_, c) => sheet.map((line) => line[c]));

describe('blocks when rows and columns change', () => {
  it('grows a block that rows are inserted in, and leaves a list without a change as it is', () => {
    const list = blocks('A1:B1 C3:D5');
    expect(texts(shiftMergesForInsert(list, 'row', 3, 2))).toBe('A1:B1 C3:D7');
    expect(texts(shiftMergesForInsert(list, 'col', 1, 1))).toBe('A1:C1 D3:E5');
    expect(shiftMergesForInsert(list, 'row', 9, 2)).toBe(list);
    expect(shiftMergesForInsert([], 'row', 0, 2)).toEqual([]);
  });

  it('keeps what a block holds through deletes, and drops one that is down to a cell', () => {
    expect(texts(shiftMergesForDelete(blocks('A1:B1 A3:A4 C3:C9'), 'row', 3, 4))).toBe('A1:B1 C3:C5');
    const next = numbers(23);
    for (let round = 0; round < 300; round++) {
      const list = tidyMerges(randomBlocks(next, 9), ROWS, COLS);
      const axis = next(2) === 0 ? 'row' : 'col';
      const size = axis === 'row' ? ROWS : COLS;
      const from = next(size - 1);
      const count = 1 + next(Math.min(4, size - 1 - from));
      const drop = (sheet: number[][]): number[][] => sheet.filter((_, i) => i < from || i >= from + count);
      const before = grid(ROWS, COLS);
      const after = axis === 'row' ? drop(before) : transpose(drop(transpose(before)));
      const left = new Set(after.flat());
      const expected = list
        .map((r) => cellsOf(before, r).filter((n) => left.has(n)))
        .filter((c) => c.length > 1);
      const now = shiftMergesForDelete(list, axis, from, count).map((r) => cellsOf(after, r));
      const sorted = (held: number[][]): string[] => held.map((c) => c.join()).sort();
      expect(sorted(now)).toEqual(sorted(expected));
    }
  });

  it('moves whole blocks along, and names the one a move would take apart', () => {
    const next = numbers(41);
    let refused = 0;
    for (let round = 0; round < 500; round++) {
      const list = tidyMerges(randomBlocks(next, 5), ROWS, COLS);
      const axis = next(2) === 0 ? 'row' : 'col';
      const size = axis === 'row' ? ROWS : COLS;
      const from = next(size);
      const count = 1 + next(size - from);
      const to = next(size + 1);
      const move = (sheet: number[][]): number[][] => {
        if (to >= from && to <= from + count) return sheet;
        const moved = sheet.slice(from, from + count);
        const rest = sheet.filter((_, i) => i < from || i >= from + count);
        rest.splice(to > from ? to - count : to, 0, ...moved);
        return rest;
      };
      const before = grid(ROWS, COLS);
      const after = axis === 'row' ? move(before) : transpose(move(transpose(before)));
      // A block stays whole when its cells are still side by side, in order.
      const whole = (r: CellRange): boolean => {
        const [first, last] = axis === 'row' ? [r.top, r.bottom] : [r.left, r.right];
        const lines = (axis === 'row' ? after : transpose(after)).map((line) =>
          axis === 'row' ? Math.floor(line[0] / 100) : line[0],
        );
        return lines.indexOf(last) - lines.indexOf(first) === last - first;
      };
      if (to >= from && to <= from + count) continue;
      const split = mergeSplitByMove(list, axis, from, count, to);
      expect(split).toBe(list.find((r) => !whole(r)) ?? null);
      if (split) {
        refused++;
        continue;
      }
      const held = moveMerges(list, axis, from, count, to).map((r) => cellsOf(after, r).join());
      expect(held.sort()).toEqual(list.map((r) => cellsOf(before, r).join()).sort());
    }
    expect(refused).toBeGreaterThan(50);
  });

  it('takes the blocks of a moved range along, over the ones where it lands', () => {
    const list = blocks('A1:B1 A3:B3 D3:E3 G1:G2');
    const moved = mergesAfterRangeMove(list, block('A1:B1'), block('D3:E3'));
    expect('merges' in moved && texts(moved.merges)).toBe('G1:G2 A3:B3 D3:E3');
    expect(mergesAfterRangeMove(list, block('A1:A3'), block('J1:J3'))).toEqual({ split: block('A1:B1') });
    expect(mergesAfterRangeMove(list, block('A5:B5'), block('E3:F3'))).toEqual({ split: block('D3:E3') });
    // A move by less than the block's own size.
    const near = mergesAfterRangeMove(blocks('A1:C1'), block('A1:C1'), block('B1:D1'));
    expect('merges' in near && texts(near.merges)).toBe('B1:D1');
  });

  it('puts one block in place of the ones it takes in, and takes blocks apart by any of their cells', () => {
    const list = blocks('A1:B1 A3:B3 D3:E3');
    expect(texts(withMerge(list, block('A1:B4')))).toBe('A1:B4 D3:E3');
    expect(texts(withoutMerges(list, block('B2:D3')))).toBe('A1:B1');
  });

  it('names the block of several rows that ordering the rows would take apart', () => {
    const sort = {
      top: 1,
      left: 0,
      bottom: 6,
      right: 3,
      headerRow: true,
      keys: [{ col: 0, ascending: true }],
    };
    const split = (text: string): string | null => {
      const found = mergeSplitBySort(blocks(text), sort);
      return found && printAreaToText(found);
    };
    expect(split('A1:B1 A4:B4 A9:A10')).toBeNull();
    expect(split('A1:A2')).toBeNull(); // the header row keeps its place
    expect(split('A4:A5')).toBe('A4:A5');
    expect(split('H7:H8')).toBe('H7:H8');
  });
});

describe('blocks among chosen rows and columns', () => {
  it('counts a copied range from its own corner, and leaves out rows that are not taken', () => {
    const list = blocks('A1:B1 B3:C5 E3:E4');
    expect(texts(mergesWithin(list, block('B3:C6'), [2, 3, 4, 5]))).toBe('A1:B3');
    expect(texts(mergesWithin(list, block('B2:E6'), [1, 3, 5]))).toBe('A2:B2');
    expect(mergesWithin(list, block('G1:H9'), [0, 1])).toEqual([]);
  });

  it('lays a block over the places its rows and columns take', () => {
    const list = mergeIndex(blocks('A1:C1 B3:C5'));
    const laid = (rows: number[], cols: number[]): string[] =>
      [...joinedCells(list, rows, cols)]
        .sort(([a], [b]) => a - b)
        .map(([at, cell]) => `${at}:${cell ? `${cell.rowSpan}x${cell.colSpan}` : '-'}`);
    expect(laid([0, 1, 2, 3, 4], [0, 1, 2])).toEqual([
      '0:1x3',
      '1:-',
      '2:-',
      '7:3x2',
      '8:-',
      '10:-',
      '11:-',
      '13:-',
      '14:-',
    ]);
    // Rows left out by a filter, and a part of the columns.
    expect(laid([1, 2, 4], [2, 3])).toEqual(['2:2x1', '4:-']);
    expect(laid([], [0])).toEqual([]);
    expect(joinedCells(mergeIndex([]), [0], [0]).size).toBe(0);
  });
});

describe('codec: mergedCells', () => {
  const base: RsfData = { name: 'S', delimiter: ',', rowCount: 10, columnCount: 4, cells: [[0, 0, 'x']] };
  function withMerges(value: unknown): Uint8Array {
    const tree = rsfTree(encodeRsf(base));
    tree.sheets[0].mergedCells = value;
    return rsfFromTree(tree);
  }

  it('round-trips as a list of A1 texts, and is left out when there are none', () => {
    const doc = RsfDocument.empty('t.rsf', 10, 4);
    expect(rsfTree(doc.toBytes()).sheets[0].mergedCells).toBeUndefined();
    doc.setMergesOn(undefined, blocks('A1:B1 A2:A9'));
    expect(rsfTree(doc.toBytes()).sheets[0].mergedCells).toEqual(['A1:B1', 'A2:A9']);
    const back = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    expect(back.ok && texts(back.doc.activeSheet.merges)).toBe('A1:B1 A2:A9');
    expect(texts(doc.activeSheet.clone('s2', 'Copy').merges)).toBe('A1:B1 A2:A9');
  });

  it('cuts blocks past the worksheet, and drops single cells and overlaps', () => {
    const cut = RsfDocument.fromBytes(withMerges(['C9:Z99', 'A1:B2', 'B2:C3', 'D4:D4', 'A40:B50']), 't.rsf');
    expect(cut.ok && texts(cut.doc.activeSheet.merges)).toBe('A1:B2 C9:D10');
    const none = RsfDocument.fromBytes(withMerges([]), 't.rsf');
    expect(none.ok && none.doc.activeSheet.merges).toEqual([]);
  });

  it('fails a list with a wrong shape or too many blocks', () => {
    for (const wrong of ['A1:B1', { 0: 'A1:B1' }, [5], ['A1'], ['a1:b1'], ['B1:A1'], ['$A$1:$B$1'], [null]]) {
      expect(decodeRsf(withMerges(wrong))).toMatchObject({ ok: false, error: 'bad-shape' });
    }
    const many = Array.from({ length: 200_001 }, () => 'A1:B1');
    expect(decodeRsf(withMerges(many))).toMatchObject({ ok: false, error: 'too-large' });
  });
});
