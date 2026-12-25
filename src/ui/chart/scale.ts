// SPDX-License-Identifier: MIT
/** Where a value axis of a chart begins and ends, and the values it has lines at. */
import { type ChartAxis, MAX_AXIS_LINES } from '../../core/workbook/chart/axes';

export interface AxisLines {
  from: number;
  to: number;
  /** From the lowest to the highest, all of them within the axis. */
  lines: number[];
}

/** The round number from `raw` on that is easy to count in. */
function roundStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw * (1 - 1e-9)) ?? raw;
}

/** The most parts the lines of an axis divide it in, however long it is. */
const MOST_PARTS = 10;

/** How many parts an axis of such a length has when each of them needs `room`. */
export const partsIn = (length: number, room: number): number =>
  Math.max(1, Math.min(MOST_PARTS, Math.floor(length / room)));

/**
 * From where to where an axis for `values` goes at least: a bit beyond the
 * outermost ones, and from zero unless they are all far from it. This is how
 * Excel does it, so a chart has the same axis there.
 */
export function endsOf(values: readonly number[], isFromZero: boolean): [lo: number, hi: number] {
  const least = values.reduce((low, v) => Math.min(low, v), Infinity);
  const most = values.reduce((high, v) => Math.max(high, v), -Infinity);
  if (values.length === 0) {
    return [0, 1];
  }
  const spread = most - least;
  if (least < 0 && most > 0) {
    return [least - spread / 20, most + spread / 20];
  }
  const [near, far] = [Math.min(Math.abs(least), Math.abs(most)), Math.max(Math.abs(least), Math.abs(most))];
  const isClose = spread > 0 && spread <= far / 6 && !isFromZero;
  const [from, to] = [isClose ? near - spread / 2 : 0, far + (spread || far) / 20];
  return most > 0 || least === 0 ? [from, to] : [0 - to, 0 - from];
}

/**
 * The lines of an axis from `lowest` to `highest`: at round numbers, with at
 * most so many `parts` between them. What is set by hand counts first, as
 * far as something is left to show, and an end that is not set is at a line.
 * Two lines are never named the same, unless their step is set.
 */
export function axisLines(
  [lowest, highest]: readonly [number, number],
  { min, max, step }: ChartAxis,
  parts: number,
  named: (value: number) => string,
): AxisLines {
  let [from, to] = [min ?? lowest, max ?? highest];
  if (to <= from) {
    if (max === undefined) to = from + (step ?? 1);
    else from = to - (step ?? 1);
  }
  const lines = (by: number): AxisLines => {
    const start = min ?? Math.floor(from / by + 1e-9) * by;
    const all: number[] = [];
    for (let i = 0; start + i * by <= to + by * 1e-9; i++) {
      const v = start + i * by;
      all.push(Math.abs(v) < by * 1e-9 ? 0 : v);
    }
    if (max === undefined && all[all.length - 1] < to - by * 1e-9) all.push(all[all.length - 1] + by);
    return { from: start, to: max ?? all[all.length - 1], lines: all };
  };
  if (step !== undefined && (to - from) / step <= MAX_AXIS_LINES) {
    return lines(step);
  }
  let by = roundStep((to - from) / parts);
  let all = lines(by);
  while (
    all.lines.length > 2 &&
    (all.lines.length > parts + 1 || new Set(all.lines.map(named)).size < all.lines.length)
  ) {
    by = roundStep(by * 1.01);
    all = lines(by);
  }
  return all;
}

/** The lines of an axis each of which is `base` times the one before; only numbers above zero are on it. */
export function powerLines(values: readonly number[], { min, max }: ChartAxis, base: number): AxisLines {
  const known = values.filter((v) => v > 0);
  const powerOf = (v: number, isUp: boolean): number => {
    const power = Math.log(v) / Math.log(base);
    return isUp ? Math.ceil(power - 1e-9) : Math.floor(power + 1e-9);
  };
  const [lowest, highest] = [Math.min(...known, Infinity), Math.max(...known, 0)];
  const hasMin = min !== undefined && min > 0;
  // Without one of its own, the axis begins at 1 when nothing is below.
  const low = hasMin ? min : base ** Math.min(0, powerOf(lowest === Infinity ? 1 : lowest, false));
  const top = max !== undefined && max > low ? max : base ** powerOf(Math.max(highest, low), true);
  const high = top > low ? top : low * base;
  const lines: number[] = [];
  for (let n = 0; low * base ** n <= high * (1 + 1e-9) && n <= MAX_AXIS_LINES; n++) {
    lines.push(Number((low * base ** n).toPrecision(12)));
  }
  return { from: low, to: high, lines };
}

/** The places of the thinner lines between `lines`: a fifth of the way each, or in between powers. */
export function linesBetween({ lines, to }: AxisLines, log: number | undefined): number[] {
  if (log !== undefined) {
    const steps = Array.from({ length: Math.max(0, Math.min(10, Math.ceil(log)) - 2) }, (_, i) => i + 2);
    return lines.flatMap((v) => steps.map((n) => v * n)).filter((v) => v < to);
  }
  const by = (lines[1] - lines[0]) / 5;
  return by > 0
    ? lines.flatMap((v) => [1, 2, 3, 4].map((n) => v + n * by)).filter((v) => v < to + by * 1e-9)
    : [];
}
