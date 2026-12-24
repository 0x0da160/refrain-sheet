// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  areaAfter,
  AxisMap,
  type AxisStep,
  edgeAfter,
  isPushedOut,
  pointAfter,
  spanAfter,
  staysTogether,
  staysWhole,
  stretchAfter,
} from '../../../../src/core/interchange/xlsx/axis-steps';

const insert = (at: number, count = 1): AxisStep => ({ kind: 'insert', at, count });
const remove = (at: number, count = 1): AxisStep => ({ kind: 'delete', at, count });
const move = (at: number, count: number, to: number): AxisStep => ({ kind: 'move', at, count, to });

const SIZE = 9;

/** Which row of the file each place holds after `steps`, found by doing them on a list; -1 for a new one. */
function done(steps: readonly AxisStep[]): number[] {
  const rows = Array.from({ length: 3 * SIZE }, (_, i) => i);
  for (const step of steps) {
    if (step.kind === 'insert') {
      rows.splice(step.at, 0, ...Array<number>(step.count).fill(-1));
    } else {
      const taken = rows.splice(step.at, step.count);
      if (step.kind === 'move') {
        rows.splice(step.to > step.at ? step.to - step.count : step.to, 0, ...taken);
      }
    }
  }
  return rows;
}

/** Every change of up to `depth` steps among a few that touch the list in different ways. */
function changes(depth: number): AxisStep[][] {
  const single = [
    insert(0),
    insert(3, 2),
    remove(0),
    remove(4, 2),
    move(1, 2, 6),
    move(5, 2, 2),
    move(2, 1, 4),
  ];
  let all: AxisStep[][] = [[]];
  let last = all;
  for (let i = 0; i < depth; i++) {
    last = last.flatMap((steps) => single.map((step) => [...steps, step]));
    all = [...all, ...last];
  }
  return all;
}

const ranges = Array.from({ length: SIZE }, (_, low) =>
  Array.from({ length: SIZE - low }, (_, size) => [low, low + size] as const),
).flat();

describe('where rows and columns are after a change', () => {
  it('finds each one, and what each place holds', () => {
    for (const steps of changes(3)) {
      const rows = done(steps);
      const map = AxisMap.after(steps);
      const name = JSON.stringify(steps);
      expect(
        rows.map((_, at) => map.at(at)),
        name,
      ).toEqual(rows);
      for (let row = 0; row < SIZE; row++) {
        const at = rows.indexOf(row);
        expect(pointAfter(steps, row, 'rows'), name).toBe(at < 0 ? null : at);
      }
    }
  });

  it('knows when a range is still in one piece', () => {
    for (const steps of changes(2)) {
      const rows = done(steps);
      for (const [low, high] of ranges) {
        const isOwn = (row: number): boolean => row >= low && row <= high;
        const name = `${JSON.stringify(steps)} ${low}-${high}`;
        // Together: what is over the range now is over all that is left of it, and over new ones besides.
        const [first, last] = stretchAfter(steps, low, high, 'rows') ?? [0, -1];
        const together =
          rows.slice(first, last + 1).every((row) => row < 0 || isOwn(row)) &&
          rows.every((row, at) => !isOwn(row) || (at >= first && at <= last));
        expect(staysTogether(steps, low, high, 'rows'), name).toBe(together);
      }
    }
  });

  it('knows when a range has not changed at all', () => {
    for (const [step] of changes(1).slice(1)) {
      const rows = done([step]);
      for (const [low, high] of ranges) {
        const own = Array.from({ length: high - low + 1 }, (_, i) => low + i);
        const at = rows.indexOf(low);
        const whole = at >= 0 && own.every((row, i) => rows[at + i] === row);
        expect(staysWhole([step], low, high), `${JSON.stringify(step)} ${low}-${high}`).toBe(whole);
      }
    }
  });

  it('stretches over what comes in between, and shrinks by what goes', () => {
    for (const range of [spanAfter, stretchAfter]) {
      expect(range([insert(2)], 1, 3, 'rows')).toEqual([1, 4]);
      expect(range([insert(1)], 1, 3, 'rows')).toEqual([2, 4]);
      expect(range([insert(4)], 1, 3, 'rows')).toEqual([1, 3]);
      expect(range([remove(0, 2)], 1, 3, 'rows')).toEqual([0, 1]);
      expect(range([remove(3, 5)], 1, 3, 'rows')).toEqual([1, 2]);
      expect(range([remove(1, 3)], 1, 3, 'rows')).toBeNull();
      expect(range([move(0, 5, 9)], 1, 3, 'rows')).toEqual([5, 7]);
    }
  });

  it('lets a reference follow its last row away, and leaves what is over the cells where the rest is', () => {
    expect(spanAfter([move(3, 1, 8)], 1, 3, 'rows')).toEqual([1, 7]);
    expect(stretchAfter([move(3, 1, 8)], 1, 3, 'rows')).toEqual([1, 2]);
  });

  it('keeps whole rows and columns whole, and nothing past the last one', () => {
    expect(spanAfter([insert(2), remove(7)], 0, 1_048_575, 'rows')).toEqual([0, 1_048_575]);
    expect(stretchAfter([insert(2)], 5, 16_383, 'cols')).toEqual([6, 16_383]);
    expect(spanAfter([insert(2)], 16_383, 16_383, 'cols')).toBeNull();
    expect(pointAfter([insert(2)], 16_383, 'cols')).toBeNull();
    expect([isPushedOut([insert(2)], 16_383, 'cols'), isPushedOut([remove(2)], 2, 'cols')]).toEqual([
      true,
      false,
    ]);
  });

  it('puts what was at a row that is gone where the row was', () => {
    expect(edgeAfter([remove(2, 3)], 3, 'rows')).toBe(2);
    expect(edgeAfter([remove(2, 3), insert(0)], 3, 'rows')).toBe(3);
    expect(edgeAfter([insert(0)], 1_048_575, 'rows')).toBe(1_048_575);
  });

  it('takes both directions together', () => {
    const area = { top: 1, left: 1, bottom: 3, right: 3 };
    expect(areaAfter({ rows: [insert(0)], cols: [remove(3)] }, area)).toEqual({
      top: 2,
      left: 1,
      bottom: 4,
      right: 2,
    });
    expect(areaAfter({ rows: [], cols: [remove(0, 5)] }, area)).toBeNull();
  });
});
