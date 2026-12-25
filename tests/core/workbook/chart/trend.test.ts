// SPDX-License-Identifier: MIT
/** The lines that values follow: how they are fitted, and what their equations say. */
import { describe, expect, it } from 'vitest';
import type { ChartTrend } from '../../../../src/core/workbook/chart/analysis';
import { equationOf, fitTrend, movingAverage } from '../../../../src/core/workbook/chart/trend';

type Pair = readonly [number, number];

/** `values` at 1, 2 and so on. */
const at = (...values: number[]): Pair[] => values.map((v, i) => [i + 1, v]);
const written = (n: number): string => String(Number(n.toPrecision(5)));

/** The equation and the fit of the line `trend` through `pairs`. */
function fitted(trend: ChartTrend, pairs: readonly Pair[]): [string, number] {
  const own = fitTrend(trend, pairs)!;
  return [equationOf(trend.kind, own, written), Number(own.fit.toFixed(4))];
}

describe('the line that values follow', () => {
  it.each<[ChartTrend, Pair[], string, number]>([
    [{ kind: 'linear' }, at(3, 5, 7), 'y = 2x + 1', 1],
    [{ kind: 'linear' }, at(2, 3, 5, 4), 'y = 0.8x + 1.5', 0.64],
    // Through a place of the value axis, its fit goes by the squares of the values themselves.
    [{ kind: 'linear', start: 0 }, at(2, 3, 5, 4), 'y = 1.3x', 0.9389],
    [{ kind: 'linear' }, at(4, 4, 4), 'y = 4', 1],
    [{ kind: 'polynomial' }, at(1, 4, 9, 16), 'y = x²', 1],
    [{ kind: 'polynomial', order: 3 }, at(0, 6, 24, 60, 120), 'y = x³ - x', 1],
    [{ kind: 'polynomial', start: 5 }, at(6, 9, 14, 21), 'y = x² + 5', 1],
    [{ kind: 'exponential' }, at(2, 4, 8), 'y = e^(0.69315x)', 1],
    [{ kind: 'exponential', start: 3 }, at(6, 12, 24), 'y = 3e^(0.69315x)', 1],
    [
      { kind: 'logarithmic' },
      [
        [1, 5],
        [Math.E, 7],
        [Math.E ** 2, 9],
      ],
      'y = 2ln(x) + 5',
      1,
    ],
    [{ kind: 'power' }, at(3, 12, 27), 'y = 3x^2', 1],
  ])('is %j', (trend, pairs, equation, fit) => {
    const [own, r] = fitted(trend, pairs);
    expect(own).toBe(equation);
    expect(r).toBe(fit);
  });

  it('has no line for too few values, or for those that its kind cannot use', () => {
    expect(fitTrend({ kind: 'linear' }, at(1))).toBeNull();
    expect(
      fitTrend({ kind: 'linear' }, [
        [2, 1],
        [2, 5],
      ]),
    ).toBeNull();
    expect(fitTrend({ kind: 'power' }, at(-1, 4, 0))).toBeNull();
    expect(fitTrend({ kind: 'logarithmic' }, at(1, 2))!.at(0)).toBeNull();
    // Three values have no more than a parabola.
    expect(fitTrend({ kind: 'polynomial', order: 6 }, at(1, 4, 9))!.terms).toHaveLength(3);
  });

  it('keeps its digits for places as large as days', () => {
    const days = [46000, 46031, 46059, 46090];
    const { at: height, fit } = fitTrend(
      { kind: 'polynomial', order: 3 },
      days.map((day) => [day, (day - 46000) ** 2]),
    )!;
    expect(height(46045)).toBeCloseTo(2025, 1);
    expect(fit).toBeCloseTo(1, 8);
  });

  it('averages each value with those before it', () => {
    expect(movingAverage(at(1, 3, 8, 4))).toEqual([
      [2, 2],
      [3, 5.5],
      [4, 6],
    ]);
    expect(movingAverage(at(1, 3, 8, 4), 3)).toEqual([
      [3, 4],
      [4, 5],
    ]);
    expect(movingAverage(at(1, 3), 5)).toEqual([]);
  });
});
