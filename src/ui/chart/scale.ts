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
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw * (1 - 1e-9)) ?? raw;
}

/**
 * The lines of an axis that shows values from `lowest` to `highest`: about
 * five steps of a round length. What is set by hand counts first, as far as
 * something is left to show, and an end that is not set is at a line. Two
 * lines are never named the same, unless their step is set.
 */
export function axisLines(
  lowest: number,
  highest: number,
  { min, max, step }: ChartAxis,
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
  let by = roundStep((to - from) / 5);
  let all = lines(by);
  while (all.lines.length > 2 && new Set(all.lines.map(named)).size < all.lines.length) {
    by = roundStep(by * 1.01);
    all = lines(by);
  }
  return all;
}
