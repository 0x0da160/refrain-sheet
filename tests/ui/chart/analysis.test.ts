// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** What a chart draws beside its values: trend lines, errors, what joins its lines, and axes of powers, units and days. */
import { describe, expect, it } from 'vitest';
import type { ChartData, ChartSpec } from '../../../src/core/workbook/sheet/charts';
import { boxOf, drawChart, markOf, numberOf, textAt, textsOf, tipsOf } from '../../support/chart-svg';

const DATA: ChartData = {
  categories: ['Jan', 'Feb', 'Mar', 'Apr'],
  series: [
    { name: 'East', values: [10, 20, 30, 40] },
    { name: 'West', values: [40, 10, null, 20] },
  ],
};
const draw = (spec: Partial<ChartSpec>, data = DATA): SVGElement =>
  drawChart({ type: 'line', ...spec }, data);
const linesIn = (svg: SVGElement, color: string): Element[] => [
  ...svg.querySelectorAll(`path[stroke="${color}"], line[stroke="${color}"]`),
];
const midOf = (svg: SVGElement, tip: string): [number, number] => {
  const mark = markOf(svg, tip);
  return [numberOf(mark, 'cx'), numberOf(mark, 'cy')];
};
/** The numbers along the value axis, from the lowest. */
const axisOf = (svg: SVGElement): string[] =>
  [...svg.querySelectorAll('text[text-anchor="end"]')].map((own) => own.textContent);

describe('the lines that values follow', () => {
  const RED = '#ff0000';

  it('go through the values, on for as far as they are set to, and are in the legend', () => {
    const svg = draw({ trends: [[{ kind: 'linear', forward: 1.5, backward: 0.5, color: RED }]] });
    // The first one is the piece in the legend.
    const [piece, line] = linesIn(svg, RED);
    const [box, first, last] = [boxOf(line), midOf(svg, 'East: Jan = 10'), midOf(svg, 'East: Apr = 40')];
    expect(piece).toBeDefined();
    const band = (last[0] - first[0]) / 3;
    expect(box.left).toBeCloseTo(first[0] - band / 2);
    expect(box.right).toBeCloseTo(last[0] + band * 1.5);
    const rise = (first[1] - last[1]) / 3;
    expect(box.bottom).toBeCloseTo(first[1] + rise / 2);
    expect(textsOf(svg)).toContain('linear East');
    expect(textsOf(draw({ trends: [[{ kind: 'linear', name: 'Plan' }]] }))).toContain('Plan');
  });

  it('say their equation, and how well they fit', () => {
    const svg = draw({ trends: [[{ kind: 'linear', equation: true, fit: true }]] });
    expect(textsOf(svg)).toEqual(expect.arrayContaining(['y = 10x', 'R² = 1']));
    expect(textAt(svg, 'y = 10x').y).toBeLessThan(textAt(svg, 'R² = 1').y);
    const two = draw({ trends: [[{ kind: 'linear', fit: true }], [{ kind: 'linear', equation: true }]] });
    expect(textsOf(two)).toEqual(expect.arrayContaining(['R² = 1', 'y = -5x + 35']));
  });

  it('are averages from the first value that has enough before it', () => {
    const svg = draw({ trends: [[{ kind: 'average', period: 3, color: RED }]] });
    const box = boxOf(linesIn(svg, RED)[1]);
    expect(box.left).toBeCloseTo(midOf(svg, 'East: Mar = 30')[0]);
    expect(box.bottom).toBeCloseTo(midOf(svg, 'East: Feb = 20')[1]);
  });

  it('go by the numbers of the lower axis where that has some, and none are for stacks or round charts', () => {
    const points: ChartData = {
      categories: ['1', '2', '3'],
      series: [{ name: 'A', x: [10, 0, 20], values: [5, 0, 10] }],
    };
    const trends: ChartSpec['trends'] = [[{ kind: 'linear', equation: true, color: RED }]];
    const svg = draw({ type: 'scatter', trends }, points);
    expect(textsOf(svg)).toContain('y = 0.5x');
    expect(boxOf(linesIn(svg, RED)[1]).right).toBeCloseTo(midOf(svg, 'A: (20, 10)')[0]);
    for (const spec of [{ stacked: 'sum' }, { type: 'pie' }, { type: 'radar' }] as const) {
      expect(linesIn(draw({ ...spec, trends }), RED)).toEqual([]);
    }
  });
});

describe('how far values may be off', () => {
  const RED = '#ff0000';
  /** The parts of the path of the errors, one for each value. */
  const errorsOf = (svg: SVGElement): string[] =>
    linesIn(svg, RED)[0]
      .getAttribute('d')!
      .split(/(?=M[^M]*L)/);

  it('is around each value, with ends unless they are left out, and has room by the axis', () => {
    const svg = draw({ type: 'bar', errors: [[{ kind: 'fixed', amount: 15, color: RED }]] });
    const all = errorsOf(svg);
    expect(all).toHaveLength(4);
    expect(all[0].match(/H/g)).toHaveLength(2);
    // From 10 - 15 to 40 + 15.
    expect(axisOf(svg)[0]).toBe('-10');
    expect(axisOf(svg)).toContain('60');
    const middle = Number(/^M([\d.]+),/.exec(all[0])![1]);
    const bar = boxOf(markOf(svg, 'East: Jan = 10'));
    expect(middle).toBeCloseTo((bar.left + bar.right) / 2);
    const plain = draw({ errors: [[{ kind: 'fixed', noCaps: true, side: 'plus', color: RED }]] });
    expect(linesIn(plain, RED)[0].getAttribute('d')).not.toContain('H');
  });

  it('is along the lower axis of points, and what the cells say', () => {
    const points: ChartData = {
      categories: ['1', '2'],
      series: [{ name: 'A', x: [2, 4], values: [5, 9], off: [{ plus: [1, 0], minus: [0, 0] }] }],
    };
    const own = { kind: 'own' as const, along: 'x' as const, plus: [0], color: RED };
    const [first, ...others] = errorsOf(draw({ type: 'scatter', errors: [[own]] }, points));
    expect(others).toEqual([]);
    const [, x1, y1, x2, y2] = /^M([\d.]+),([\d.]+) L([\d.]+),([\d.]+)/.exec(first)!.map(Number);
    expect([y1, x2 > x1]).toEqual([y2, true]);
  });
});

describe('what joins the lines of a chart', () => {
  const [UP, DOWN] = ['#00ff00', '#ff0000'];
  /** The heights at which the lines between the lines begin and end. */
  const joined = (svg: SVGElement): number[][] =>
    linesIn(svg, '#404040').map((own) => [numberOf(own, 'y1'), numberOf(own, 'y2')]);

  it('goes from the highest value to the lowest, or to the axis', () => {
    const svg = draw({ links: { highLow: true } });
    // In March there is one value only.
    expect(joined(svg)).toHaveLength(3);
    expect(joined(svg)[0]).toEqual([midOf(svg, 'West: Jan = 40')[1], midOf(svg, 'East: Jan = 10')[1]]);
    const dropped = draw({ links: { drop: true } });
    expect(joined(dropped)).toHaveLength(4);
    expect(new Set(joined(dropped).map(([, end]) => end)).size).toBe(1);
    expect(joined(draw({ type: 'area', links: { drop: true } }))).toHaveLength(4);
    expect(joined(draw({ type: 'area', links: { highLow: true } }))).toEqual([]);
  });

  it('is a bar from the first series to the last, by whether that is higher', () => {
    const svg = draw({ links: { upDown: true, up: UP, down: DOWN } });
    const barsOf = (color: string): Element[] => [...svg.querySelectorAll(`rect[fill="${color}"]`)];
    expect([barsOf(UP).length, barsOf(DOWN).length]).toEqual([1, 2]);
    const [high, low] = [midOf(svg, 'West: Jan = 40')[1], midOf(svg, 'East: Jan = 10')[1]];
    expect([numberOf(barsOf(UP)[0], 'y'), numberOf(barsOf(UP)[0], 'height')]).toEqual([high, low - high]);
  });
});

describe('the value axis', () => {
  it('has powers, each at the same distance, and leaves out what is not above zero', () => {
    const data = { categories: ['a', 'b', 'c'], series: [{ name: 'A', values: [1, 1000, 0] }] };
    const svg = draw({ yAxis: { log: 10 } }, data);
    expect(axisOf(svg)).toEqual(['1', '10', '100', '1,000']);
    const at = ['1', '10', '100'].map((text) => textAt(svg, text).y);
    expect(at[0] - at[1]).toBeCloseTo(at[1] - at[2]);
    expect(axisOf(draw({ yAxis: { log: 2, min: 4, max: 32 } }, data))).toEqual(['4', '8', '16', '32']);
  });

  it('counts in thousands, and says so with its title', () => {
    const data = { categories: ['a'], series: [{ name: 'A', values: [20000] }] };
    const svg = draw({ type: 'bar', yTitle: 'Yen', yAxis: { unit: 1000 } }, data);
    expect(axisOf(svg)).toContain('20');
    expect(textsOf(svg)).toContain('Yen (1000)');
    expect(textsOf(draw({ type: 'bar', yAxis: { unit: 1000 } }, data))).toContain('(1000)');
    // The values themselves are as they are in the cells.
    expect(tipsOf(svg)).toEqual(['A: a = 20,000']);
  });

  it('has thinner lines between its lines, and the lower one has lines between the categories', () => {
    const thin = (svg: SVGElement): number => svg.querySelectorAll('line[stroke="#f2f2f2"]').length;
    expect(thin(draw({}))).toBe(0);
    expect(thin(draw({ yAxis: { step: 20, minorLines: true } }))).toBe(12);
    const all = (svg: SVGElement): number => svg.querySelectorAll('line').length;
    expect(all(draw({ xAxis: { lines: true } })) - all(draw({}))).toBe(5);
    expect(all(draw({ type: 'area', xAxis: { lines: true } })) - all(draw({ type: 'area' }))).toBe(4);
  });
});

describe('an axis of days', () => {
  // 1, 2 and 5 January 2026, the last one first.
  const DAYS: ChartData = {
    categories: ['c', 'a', 'b'],
    series: [{ name: 'A', values: [3, 1, 2] }],
    dates: [46027, 46023, 46024],
    dateFormat: { kind: 'number', code: 'd"."', decimals: 0, thousands: false },
  };
  const spec: Partial<ChartSpec> = { xAxis: { dates: true }, colors: ['#ff0000'] };

  it('has each value at its day, and a place for the days between', () => {
    const svg = draw(spec, DAYS);
    expect(textsOf(svg)).toEqual(expect.arrayContaining(['1.', '2.', '3.', '4.', '5.']));
    const at = [...svg.querySelectorAll('circle')].map((own) => numberOf(own, 'cx')).sort((a, b) => a - b);
    expect((at[2] - at[1]) / (at[1] - at[0])).toBeCloseTo(3);
    // The line goes from the first day to the last.
    const xs = [
      ...linesIn(svg, '#ff0000')[0]
        .getAttribute('d')!
        .matchAll(/[ML]([\d.]+)/g),
    ].map(([, x]) => +x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
  });

  it('counts in months when no two days are in the same one, and leaves out what has no day', () => {
    const months = { ...DAYS, dates: [46082, 46023, null] };
    const svg = draw({ type: 'bar', xAxis: { dates: true } }, months);
    expect(tipsOf(svg)).toHaveLength(2);
    // January, February and March.
    expect(textsOf(svg).filter((text) => text === '1.')).toHaveLength(3);
  });
});
