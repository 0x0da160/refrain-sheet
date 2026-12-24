// SPDX-License-Identifier: MIT
/**
 * Where the rows and columns of a worksheet are after some were inserted,
 * deleted and moved. A reference follows such a change the way the app's own
 * formulas do (`formula/ref-scan.ts`), so the file says after a save what
 * the app shows.
 */
import { movedAxisIndex, movedAxisSpan } from '../../formula/ref-scan';
import { type Area, LAST_ROW } from './area';
import { MAX_COL_INDEX } from './read/sheet';

/** One change of the rows or the columns; the numbers are places right before it. */
export type AxisStep =
  | { kind: 'insert'; at: number; count: number }
  | { kind: 'delete'; at: number; count: number }
  /** `count` of them from `at` on go to the boundary `to`. */
  | { kind: 'move'; at: number; count: number; to: number };

/** The changes of one worksheet, in the order they were made. */
export interface SheetSteps {
  readonly rows: readonly AxisStep[];
  readonly cols: readonly AxisStep[];
}

export const NO_STEPS: SheetSteps = { rows: [], cols: [] };

/** The last row or column of the format. */
const LAST = { rows: LAST_ROW, cols: MAX_COL_INDEX } as const;
export type Axis = keyof typeof LAST;

/** Where the row or column `v` is now, or null when it is gone. */
export function pointAfter(steps: readonly AxisStep[], v: number, axis: Axis): number | null {
  const at = placeAfter(steps, v);
  return at !== null && at <= LAST[axis] ? at : null;
}

/** Whether `v` was not deleted and yet has no place left: it is past the format's last row or column. */
export const isPushedOut = (steps: readonly AxisStep[], v: number, axis: Axis): boolean =>
  (placeAfter(steps, v) ?? 0) > LAST[axis];

/** Where what is at the boundary before `v` goes: with `v`, or to where `v` was when it is gone. */
export function edgeAfter(steps: readonly AxisStep[], v: number, axis: Axis): number {
  const at = steps.reduce((now, step) => placeAfter([step], now) ?? step.at, v);
  return Math.min(at, LAST[axis]);
}

function placeAfter(steps: readonly AxisStep[], v: number): number | null {
  let at = v;
  for (const step of steps) {
    if (step.kind === 'move') {
      at = movedAxisIndex(at, step.at, step.count, step.to);
    } else if (at >= step.at) {
      if (step.kind === 'delete' && at < step.at + step.count) {
        return null;
      }
      at += step.kind === 'insert' ? step.count : -step.count;
    }
  }
  return at;
}

/**
 * What a reference to the rows or columns `low` to `high` is to now, or null
 * when none of them is left. All of them stay all.
 */
export function spanAfter(
  steps: readonly AxisStep[],
  low: number,
  high: number,
  axis: Axis,
): [low: number, high: number] | null {
  return after(steps, low, high, axis, ({ at, count, to }, a, b) => movedAxisSpan(a, b, at, count, to));
}

/**
 * The rows or columns that something over `low` to `high` is over now, or
 * null when none of them is left. As in the app, what is moved away from the
 * rest of it leaves it, and what is moved into it becomes a part of it.
 */
export function stretchAfter(
  steps: readonly AxisStep[],
  low: number,
  high: number,
  axis: Axis,
): [low: number, high: number] | null {
  return after(steps, low, high, axis, ({ at, count, to }, a, b) => {
    const dest = to > at ? to - count : to;
    if (a >= at && b < at + count) {
      return [a - at + dest, b - at + dest];
    }
    const left = without(at, count, a, b);
    return left && within(dest, count, ...left);
  });
}

type Span = [low: number, high: number];

const within = (at: number, count: number, a: number, b: number): Span => [
  a + (a >= at ? count : 0),
  b + (b >= at ? count : 0),
];

function without(at: number, count: number, a: number, b: number): Span | null {
  const low = a < at ? a : Math.max(at, a - count);
  const high = b < at ? b : Math.max(at - 1, b - count);
  return low <= high ? [low, high] : null;
}

function after(
  steps: readonly AxisStep[],
  low: number,
  high: number,
  axis: Axis,
  moved: (step: Extract<AxisStep, { kind: 'move' }>, a: number, b: number) => Span | null,
): Span | null {
  const last = LAST[axis];
  if (low <= 0 && high >= last) {
    return [low, high];
  }
  let span: Span | null = [low, high];
  for (const step of steps) {
    const { at, count } = step;
    span =
      step.kind === 'move'
        ? moved(step, ...span)
        : step.kind === 'insert'
          ? within(at, count, ...span)
          : without(at, count, ...span);
    if (!span) {
      return null;
    }
  }
  return span[0] <= last ? [span[0], Math.min(span[1], last)] : null;
}

/** The cells that what is over `area` is over now, or null when none of them is left. */
export function areaAfter({ rows, cols }: SheetSteps, area: Area): Area | null {
  const down = stretchAfter(rows, area.top, area.bottom, 'rows');
  const across = down && stretchAfter(cols, area.left, area.right, 'cols');
  return down && across && { top: down[0], bottom: down[1], left: across[0], right: across[1] };
}

/**
 * Whether the rows or columns from `low` to `high` are the same ones after
 * `steps`, side by side in the same order: none came in between, left or
 * changed places.
 */
export function staysWhole(steps: readonly AxisStep[], low: number, high: number): boolean {
  let at = low;
  const size = high - low;
  return steps.every((step) => {
    const end = at + size;
    const { at: from, count } = step;
    if (step.kind === 'insert') {
      if (from > at && from <= end) return false;
      at += from <= at ? count : 0;
      return true;
    }
    const touches = from <= end && from + count > at;
    if (step.kind === 'delete') {
      at -= !touches && from < at ? count : 0;
      return !touches;
    }
    const { to } = step;
    const inside = touches && !(from <= at && from + count > end);
    const parted = !touches && to > at && to <= end;
    at = movedAxisIndex(at, from, count, to);
    return !inside && !parted;
  });
}

/**
 * Whether what is left of the rows or columns from `low` to `high` is still
 * side by side, with nothing but new ones in between.
 */
export function staysTogether(steps: readonly AxisStep[], low: number, high: number, axis: Axis): boolean {
  const [first, last] = stretchAfter(steps, low, high, axis) ?? [0, -1];
  return AxisMap.after(steps).holdsOnly(first, last, low, high);
}

/**
 * Which row or column of the file each place holds now: stretches of ones
 * that follow each other there, and of new ones. The last stretch has no end.
 */
export class AxisMap {
  private runs: Array<{ from: number; count: number }> = [{ from: 0, count: Infinity }];

  static after(steps: readonly AxisStep[]): AxisMap {
    const map = new AxisMap();
    steps.forEach((step) => map.apply(step));
    return map;
  }

  apply(step: AxisStep): void {
    const { kind, at, count } = step;
    const start = this.cut(at);
    if (kind === 'insert') {
      this.runs.splice(start, 0, { from: -1, count });
      return;
    }
    const taken = this.runs.splice(start, this.cut(at + count) - start);
    if (kind === 'move') {
      this.runs.splice(this.cut(step.to > at ? step.to - count : step.to), 0, ...taken);
    }
  }

  /** The place in the file of what is at `index` now, or -1 when it is new. */
  at(index: number): number {
    let left = index;
    for (const { from, count } of this.runs) {
      if (left < count) {
        return from < 0 ? -1 : from + left;
      }
      left -= count;
    }
    return -1;
  }

  /** The places where something begins that did not follow what is before it in the file. */
  starts(): number[] {
    let start = 0;
    return this.runs.map(({ count }) => (start += count) - count);
  }

  /** Whether the places `first` to `last` hold nothing of the file but `low` to `high`, and no other place does. */
  holdsOnly(first: number, last: number, low: number, high: number): boolean {
    let start = 0;
    return this.runs.every(({ from, count }) => {
      const at = start;
      start += count;
      if (from < 0) return true;
      const inside = (v: number): boolean => v >= first && v <= last;
      const own = (v: number): boolean => v >= low && v <= high;
      // Where a stretch goes in or out of either range it has to do so of both.
      const edges = [0, first - at, last + 1 - at, low - from, high + 1 - from];
      return edges.every((v) => v < 0 || v >= count || inside(at + v) === own(from + v));
    });
  }

  /** Have a stretch start at `index`, and say which one it is. */
  private cut(index: number): number {
    let left = index;
    for (let i = 0; i < this.runs.length; i++) {
      const run = this.runs[i];
      if (left === 0) {
        return i;
      }
      if (left < run.count) {
        const rest = { from: run.from < 0 ? -1 : run.from + left, count: run.count - left };
        this.runs.splice(i, 1, { from: run.from, count: left }, rest);
        return i + 1;
      }
      left -= run.count;
    }
    return this.runs.length;
  }
}
