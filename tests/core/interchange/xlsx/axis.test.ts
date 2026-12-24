// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { Axis } from '../../../../src/core/interchange/xlsx/axis';

const USUAL = 20;
const LAST = 60;
const own = new Map([
  [0, 5],
  [7, 0],
  [8, 0],
  [9, 31.5],
  [40, 100],
  [LAST, 3],
]);
const axis = new Axis(USUAL, own, LAST);

/** Where each cell starts, added up one by one, and after them where the last one ends. */
const starts = [0];
for (let index = 0; index <= LAST; index++) {
  starts.push(starts[index] + (own.get(index) ?? USUAL));
}

describe('Axis', () => {
  it('starts each cell where the sizes before it add up to', () => {
    expect(starts.map((_, index) => axis.start(index))).toEqual(starts);
    expect([axis.size(9), axis.size(10)]).toEqual([31.5, USUAL]);
  });

  it('finds the cell a pixel is in, and how far into it', () => {
    for (let px = 0; px < starts[LAST + 1]; px += 0.5) {
      const index = starts.findIndex((_, i) => starts[i + 1] > px);
      expect(axis.at(px), String(px)).toEqual({ index, offset: px - starts[index] });
    }
    expect(axis.at(1e9).index).toBe(LAST);
    expect(axis.at(-1)).toEqual({ index: 0, offset: 0 });
  });

  it('ends something on an edge in the cell before it', () => {
    for (let px = 0; px < starts[LAST + 1]; px += 0.5) {
      expect(axis.endingAt(px), String(px)).toBe(starts.findIndex((_, i) => starts[i + 1] >= px));
    }
    expect(axis.endingAt(1e9)).toBe(LAST);
  });

  it('takes no size for less than nothing', () => {
    expect(new Axis(-3, new Map(), 5).start(4)).toBe(0);
  });
});
