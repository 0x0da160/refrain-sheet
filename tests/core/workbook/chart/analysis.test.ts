// SPDX-License-Identifier: MIT
/** How far values may be off, the days along an axis, and which settings a chart can have. */
import { describe, expect, it } from 'vitest';
import { type ChartErrors, errorsAt } from '../../../../src/core/workbook/chart/analysis';
import { type ChartSpec, chartSpecValid } from '../../../../src/core/workbook/sheet/charts';
import { dateUnitOf, dayAfter, unitAt } from '../../../../src/core/workbook/chart/dates';

describe('how far values may be off', () => {
  const VALUES = [2, null, -4, 8];
  const off = (own: ChartErrors, plus: number[] = [], minus: number[] = []) =>
    errorsAt(own, VALUES, { plus, minus })
      .map((far) => far && far.map((n) => Number(n.toFixed(3))))
      .map((far) => far?.join('|') ?? '-');

  it.each<[ChartErrors, string[]]>([
    [{ kind: 'fixed', amount: 3 }, ['3|3', '-', '3|3', '3|3']],
    [{ kind: 'fixed', amount: 3, side: 'plus' }, ['0|3', '-', '0|3', '0|3']],
    [{ kind: 'percent', amount: 50, side: 'minus' }, ['1|0', '-', '2|0', '4|0']],
    [{ kind: 'deviation' }, ['6|6', '-', '6|6', '6|6']],
    [{ kind: 'deviation', amount: 2 }, ['12|12', '-', '12|12', '12|12']],
    [{ kind: 'error' }, ['3.464|3.464', '-', '3.464|3.464', '3.464|3.464']],
  ])('is %j', (own, expected) => {
    expect(off(own)).toEqual(expected);
  });

  it('is what the cells say, one for each value or one for all', () => {
    expect(off({ kind: 'own' }, [1, 2, -3], [5])).toEqual(['5|1', '-', '5|3', '5|0']);
    expect(errorsAt({ kind: 'own' }, [1], undefined)).toEqual([[0, 0]]);
  });

  it('is nothing for a single value', () => {
    expect(errorsAt({ kind: 'error' }, [7], undefined)).toEqual([[0, 0]]);
  });
});

describe('days along an axis', () => {
  // 1 January 2026, and one year, or some months or days, after it.
  const START = 46023;

  it.each([
    [[START, START + 1, START + 40], 'days'],
    [[START, START + 31, START + 59], 'months'],
    [[START + 365, null, START], 'years'],
    [[START], 'days'],
    [[START, START], 'days'],
  ] as const)('count %j in %s', (dates, unit) => {
    expect(dateUnitOf(dates)).toBe(unit);
  });

  it('are in a month or year, and so many of these apart', () => {
    expect(unitAt(START + 40, 'months')! - unitAt(START, 'months')!).toBe(1);
    expect(unitAt(START + 364, 'years')).toBe(2026);
    expect(unitAt(START + 0.75, 'days')).toBe(START);
    expect(dayAfter(START + 30, 1, 'months')).toBe(START + 58);
    expect(dayAfter(START, 2, 'years')).toBe(START + 730);
    expect(dayAfter(START, 3, 'days')).toBe(START + 3);
  });
});

describe('the settings of a chart', () => {
  const chart: ChartSpec = {
    type: 'bar',
    data: { categories: ['a'], series: [{ name: null, values: [1] }] },
  };

  it.each<[string, unknown]>([
    ['trends', [[{ kind: 'cubic' }]]],
    ['trends', [[{ kind: 'polynomial', order: 7 }]]],
    ['trends', [[]]],
    ['trends', [Array.from({ length: 11 }, () => ({ kind: 'linear' }))]],
    ['errors', [[{ kind: 'fixed', amount: -1 }]]],
    ['errors', [[{ kind: 'own', plus: ['1'] }]]],
    ['links', { up: 'red' }],
    ['points', [[{ at: -1, color: '#ff0000' }]]],
    ['bars', { gap: 501 }],
    ['slices', { hole: 0 }],
    ['slices', { apart: [-5] }],
    ['bubbles', { scale: 0 }],
    ['card', { fill: 'white' }],
    ['card', { text: 1 }],
    ['clear', 101],
    ['unlisted', [1, 0]],
    ['unpainted', [-1]],
    ['blanks', 'gap'],
    ['depth', false],
    ['yAxis', { log: 1 }],
    ['yAxis', { unit: 1 }],
    ['labels', { place: 'top' }],
  ])('are refused with %s as %j', (key, value) => {
    expect(chartSpecValid(chart)).toBe(true);
    expect(chartSpecValid({ ...chart, [key]: value } as ChartSpec)).toBe(false);
  });
});
