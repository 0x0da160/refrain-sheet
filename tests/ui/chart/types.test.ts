// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** What each type of chart draws of the same data, and where. */
import { describe, expect, it } from 'vitest';
import type { ChartData, ChartSpec } from '../../../src/core/workbook/sheet/charts';
import { buildChartSvg } from '../../../src/ui/chart/view';

const DATA: ChartData = {
  categories: ['Jan', 'Feb'],
  series: [
    { name: 'East', values: [30, -20] },
    { name: 'West', values: [10, 60] },
    { name: null, values: [null, 20] },
  ],
};
const [EAST, WEST, OTHER] = ['#2a78d6', '#eb6834', '#1baf7a'];

const draw = (spec: Partial<ChartSpec>, data = DATA): SVGElement =>
  buildChartSvg({ type: 'bar', data, ...spec }, data, 400, 300, 1, {
    series: (n) => `Series ${n}`,
    noData: 'Nothing',
  });

const textsOf = (svg: SVGElement): string[] => [...svg.querySelectorAll('text')].map((t) => t.textContent);
const tipsOf = (svg: SVGElement): string[] =>
  [...svg.querySelectorAll('[data-tooltip]')].map((mark) => mark.getAttribute('data-tooltip')!);
const placeOf = (svg: SVGElement, text: string): { x: number; y: number } => {
  const own = [...svg.querySelectorAll('text')].find((t) => t.textContent === text)!;
  return { x: Number(own.getAttribute('x')), y: Number(own.getAttribute('y')) };
};

/** The box around the points of the mark with this tooltip. */
function boxOf(svg: SVGElement, tip: string): { left: number; right: number; top: number; bottom: number } {
  const path = svg.querySelector(`[data-tooltip="${tip}"]`)!.getAttribute('d')!;
  const points = [...path.matchAll(/(-?[\d.]+(?:e-?\d+)?),(-?[\d.]+(?:e-?\d+)?)(?= |$)/g)];
  // The radii of an arc are not a point.
  const own = points.filter(({ index }) => path[index - 1] !== 'A');
  const [xs, ys] = [own.map(([, x]) => Number(x)), own.map(([, , y]) => Number(y))];
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

describe('charts with axes', () => {
  it('stands bars up, and lays them down from the first category at the top', () => {
    const standing = draw({});
    expect(boxOf(standing, 'East: Jan = 30').right).toBeLessThan(boxOf(standing, 'West: Jan = 10').left);
    expect(placeOf(standing, 'Jan').x).toBeLessThan(placeOf(standing, 'Feb').x);
    const lying = draw({ type: 'horizontalBar' });
    const [east, west] = [boxOf(lying, 'East: Jan = 30'), boxOf(lying, 'West: Jan = 10')];
    expect(east.left).toBeCloseTo(west.left);
    expect(east.right).toBeGreaterThan(west.right);
    expect(east.bottom).toBeLessThan(west.top);
    expect(boxOf(lying, 'East: Feb = -20').right).toBeCloseTo(east.left);
    expect(placeOf(lying, 'Jan').y).toBeLessThan(placeOf(lying, 'Feb').y);
    expect(placeOf(lying, '0').y).toBe(placeOf(lying, '40').y);
  });

  it('puts the titles along the axes they are of', () => {
    const titles = { xTitle: 'Months', yTitle: 'Sales' };
    const turned = (svg: SVGElement): string[] =>
      [...svg.querySelectorAll('text[transform]')].map((t) => t.textContent);
    expect(turned(draw(titles))).toEqual(['Sales']);
    expect(turned(draw({ ...titles, type: 'horizontalBar' }))).toEqual(['Months']);
  });

  it('runs the categories, and the series in them, the other way', () => {
    const back = draw({ reverse: true });
    expect(placeOf(back, 'Jan').x).toBeGreaterThan(placeOf(back, 'Feb').x);
    expect(boxOf(back, 'East: Jan = 30').left).toBeGreaterThan(boxOf(back, 'West: Jan = 10').right);
    const up = draw({ type: 'horizontalBar', reverse: true });
    expect(placeOf(up, 'Jan').y).toBeGreaterThan(placeOf(up, 'Feb').y);
  });

  it('stacks bars, those below zero down from it', () => {
    const svg = draw({ stacked: 'sum' });
    const [east, west] = [boxOf(svg, 'East: Jan = 30'), boxOf(svg, 'West: Jan = 10')];
    expect(west.left).toBeCloseTo(east.left);
    // With a gap of two pixels between them.
    expect(east.top - west.bottom).toBeCloseTo(2);
    const zero = east.bottom;
    expect(boxOf(svg, 'East: Feb = -20').top).toBeCloseTo(zero);
    expect(boxOf(svg, 'West: Feb = 60').bottom).toBeCloseTo(zero);
    expect(boxOf(svg, 'Series 3: Feb = 20').bottom).toBeLessThan(boxOf(svg, 'West: Feb = 60').top);
    expect(textsOf(svg)).toContain('80');
  });

  it('shows shares of a category in percent', () => {
    const svg = draw({ stacked: 'percent' });
    expect(tipsOf(svg)).toEqual([
      'East: Jan = 30 (75%)',
      'East: Feb = -20 (-20%)',
      'West: Jan = 10 (25%)',
      'West: Feb = 60 (60%)',
      'Series 3: Feb = 20 (20%)',
    ]);
    expect(textsOf(svg)).toEqual(expect.arrayContaining(['0%', '100%']));
    const [east, west] = [boxOf(svg, 'East: Jan = 30 (75%)'), boxOf(svg, 'West: Jan = 10 (25%)')];
    expect((east.bottom - east.top) / (east.bottom - west.top)).toBeCloseTo(0.75, 1);
    // Nothing to share out.
    const none = { categories: ['Jan'], series: [{ name: 'A', values: [0] }] };
    expect(tipsOf(draw({ stacked: 'percent' }, none))).toEqual(['A: Jan = 0 (0%)']);
  });

  it('fills areas from edge to edge, down to zero or to the one below', () => {
    const areas = draw({ type: 'area' });
    const filled = (svg: SVGElement, color: string): string =>
      svg.querySelector(`path[fill="${color}"]`)!.getAttribute('d')!;
    const ends = (path: string): number[][] =>
      path
        .replace(/[MLZ]/g, '')
        .trim()
        .split(/\s+/)
        .map((point) => point.split(',').map(Number));
    const [a, b, c, d] = ends(filled(areas, EAST));
    expect([a[0], b[0]]).toEqual([d[0], c[0]]);
    expect(c[1]).toBe(d[1]);
    // The legend at the right takes 120 pixels, the margin 10.
    expect(b[0]).toBeCloseTo(270);
    // A missing value is no gap in an area, and has no tooltip.
    expect(ends(filled(areas, OTHER))[0][1]).toBe(d[1]);
    expect(tipsOf(areas)).toHaveLength(5);
    const stacked = draw({ type: 'area', stacked: 'sum' });
    const [upper, lower] = [ends(filled(stacked, EAST)), ends(filled(stacked, WEST))];
    expect([lower[3], lower[2]]).toEqual([upper[0], upper[1]]);
  });

  it('stacks lines without a gap', () => {
    const svg = draw({ type: 'line', stacked: 'sum' });
    const path = (color: string): string => svg.querySelector(`path[stroke="${color}"]`)!.getAttribute('d')!;
    expect(path(OTHER)).toMatch(/^M\S+ L\S+$/);
    expect(path(OTHER).split(' ')[0]).toBe(path(WEST).split(' ')[0]);
    expect(draw({ type: 'line' }).querySelector(`path[stroke="${OTHER}"]`)!.getAttribute('d')).toMatch(
      /^M\S+$/,
    );
  });

  it('shows values next to bars, and in those of a stack that have room', () => {
    const shown = (spec: Partial<ChartSpec>, data = DATA): string[] =>
      textsOf(draw({ legend: 'none', dataLabels: true, ...spec }, data)).filter((text) =>
        ['30', '-20', '10', '60', '1'].includes(text),
      );
    expect(shown({ type: 'horizontalBar' })).toEqual(expect.arrayContaining(['30', '-20', '10', '60']));
    const small = {
      categories: ['Jan'],
      series: [
        { name: 'A', values: [1] },
        { name: 'B', values: [300] },
      ],
    };
    expect(shown({}, small)).toContain('1');
    expect(shown({ stacked: 'sum' }, small)).not.toContain('1');
  });
});

describe('round charts', () => {
  const whole = { ...DATA, series: DATA.series.slice(1) };

  it('draws one ring for each series of a doughnut, and only the first in a pie', () => {
    expect(tipsOf(draw({ type: 'pie' }, whole))).toEqual(['Jan = 10 (14.3%)', 'Feb = 60 (85.7%)']);
    const rings = draw({ type: 'doughnut' }, whole);
    expect(tipsOf(rings)).toEqual([
      'West: Jan = 10 (14.3%)',
      'West: Feb = 60 (85.7%)',
      'Series 2: Feb = 20 (100%)',
    ]);
    // A slice that is all of a ring still has the hole in it.
    expect(rings.querySelector('[data-tooltip^="Series 2"]')!.getAttribute('d')!.match(/Z/g)).toHaveLength(2);
    const one = draw({ type: 'doughnut' }, { ...DATA, series: DATA.series.slice(1, 2) });
    expect(tipsOf(one)).toEqual(['Jan = 10 (14.3%)', 'Feb = 60 (85.7%)']);
  });

  it('shows shares where the slices have room', () => {
    const shares = textsOf(draw({ type: 'doughnut', dataLabels: true, legend: 'none' }, whole));
    expect(shares).toEqual(['14.3%', '85.7%', '100%']);
  });
});

describe('the legend', () => {
  it('is at the side it is set to, and leaves the rest to the chart', () => {
    const at = (legend: ChartSpec['legend']) => {
      const svg = draw({ legend, title: 'Sales' });
      const bar = boxOf(svg, 'East: Jan = 30');
      return { ...placeOf(svg, 'East'), bar, title: placeOf(svg, 'Sales') };
    };
    const [right, left, top, bottom] = [at(undefined), at('left'), at('top'), at('bottom')];
    expect(right.x).toBeGreaterThan(right.bar.right);
    expect(left.x).toBeLessThan(left.bar.left);
    expect(top.y).toBeLessThan(top.bar.top);
    expect(top.y).toBeGreaterThan(top.title.y);
    expect(bottom.y).toBeGreaterThan(bottom.bar.bottom);
    expect(textsOf(draw({ legend: 'none' }))).not.toContain('East');
  });
});
