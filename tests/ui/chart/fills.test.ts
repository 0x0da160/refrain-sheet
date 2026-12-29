// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Charts with patterns and colors that go over into each other, with a table of their values, and with axes at the other side. */
import { describe, expect, it } from 'vitest';
import type { ChartData, ChartSpec } from '../../../src/core/workbook/sheet/charts';
import type { DrawnFill } from '../../../src/core/workbook/shape/fills';
import { boxOf, drawChart as draw, markOf, numberOf, textAt, textsOf } from '../../support/chart-svg';

const DATA: ChartData = {
  categories: ['Jan', 'Feb', 'Mar'],
  series: [
    { name: 'East', values: [10, 20, 30] },
    { name: 'West', values: [40, 5, null] },
  ],
};
const STRIPES: DrawnFill = { pattern: 'dkHorz', back: '#ffeedd' };
const FADE: DrawnFill = {
  angle: 90,
  stops: [
    { at: 0, color: '#ff0000' },
    { at: 1, color: '#0000ff' },
  ],
};

/** The node that the `fill` of `mark` refers to, or its color. */
function paintOf(svg: SVGElement, mark: Element): Element | string {
  const fill = mark.getAttribute('fill')!;
  const id = /^url\(#(.+)\)$/.exec(fill)?.[1];
  return id === undefined ? fill : svg.querySelector(`[id="${id}"]`)!;
}
const paint = (spec: Partial<ChartSpec>, tip: string): Element => {
  const svg = draw(spec, DATA);
  return paintOf(svg, markOf(svg, tip)) as Element;
};

describe('the fills of a chart', () => {
  it('are patterns in the color of the series, on another one', () => {
    const own = paint({ colors: ['#112233'], fills: [STRIPES] }, 'East: Jan = 10');
    expect(own.tagName).toBe('pattern');
    expect([numberOf(own, 'width'), numberOf(own, 'height')]).toEqual([8, 8]);
    const [back, front] = own.children;
    expect(back.getAttribute('fill')).toBe('#ffeedd');
    expect(front.getAttribute('fill')).toBe('#112233');
    // Two rows of each four are drawn.
    expect(front.getAttribute('d')).toBe('M0,0h8v1h-8zM0,1h8v1h-8zM0,4h8v1h-8zM0,5h8v1h-8z');
  });

  it('are colors from one side of each mark to the other', () => {
    const own = paint({ fills: [null, FADE] }, 'West: Jan = 40');
    expect(own.tagName).toBe('linearGradient');
    expect(['x1', 'y1', 'x2', 'y2'].map((name) => Math.round(numberOf(own, name) * 100) / 100)).toEqual([
      0.5, 0, 0.5, 1,
    ]);
    expect([...own.children].map((stop) => stop.getAttribute('stop-color'))).toEqual(['#ff0000', '#0000ff']);
  });

  it('are those of one value, of a slice, and of the legend', () => {
    const points = [[{ at: 1, color: '#010203', fill: STRIPES }]];
    const svg = draw({ points }, DATA);
    expect((paintOf(svg, markOf(svg, 'East: Feb = 20')) as Element).tagName).toBe('pattern');
    expect(typeof paintOf(svg, markOf(svg, 'East: Jan = 10'))).toBe('string');
    const pie = draw({ type: 'pie', fills: [null, STRIPES] }, DATA);
    expect(pie.querySelectorAll('pattern').length).toBeGreaterThan(0);
    const patterned = [...draw({ fills: [STRIPES] }, DATA).querySelectorAll('[fill^="url"]')];
    // Three bars and what the legend shows.
    expect(patterned).toHaveLength(4);
  });

  it('are behind the marks and behind it all', () => {
    const svg = draw({ plotFill: FADE, cardFill: STRIPES, card: { fill: '#112233' } }, DATA);
    const [card, plot] = [...svg.querySelectorAll('rect[fill^="url"]')];
    expect((paintOf(svg, card) as Element).tagName).toBe('pattern');
    expect((paintOf(svg, plot) as Element).tagName).toBe('linearGradient');
    expect(numberOf(card, 'width')).toBeGreaterThan(numberOf(plot, 'width'));
  });

  it('have names of their own in every picture on the page', () => {
    const ids = [1, 2].map(() => draw({ fills: [STRIPES] }, DATA).querySelector('pattern')!.id);
    expect(new Set(ids).size).toBe(2);
  });
});

describe('the table of a chart', () => {
  const TABLE = { rows: true, columns: true, outline: true } as const;

  it('has a column below each category, with its name once, and a row for each series', () => {
    const svg = draw({ table: TABLE, legend: 'none' }, DATA);
    expect(textsOf(svg).filter((text) => text === 'Feb')).toHaveLength(1);
    const [name, feb, west] = ['Feb', '20', 'West'].map((text) => {
      const all = [...svg.querySelectorAll('text')].filter((own) => own.textContent === text);
      const lowest = all.reduce((a, b) => (numberOf(a, 'y') > numberOf(b, 'y') ? a : b));
      return { x: numberOf(lowest, 'x'), y: numberOf(lowest, 'y') };
    });
    expect(feb.x).toBeCloseTo(name.x);
    expect(feb.y).toBeGreaterThan(name.y);
    expect(west.y).toBeGreaterThan(feb.y);
    expect(west.x).toBeLessThan(name.x);
    const bar = boxOf(markOf(svg, 'East: Feb = 20'));
    expect(bar.bottom).toBeLessThan(name.y);
    // The two bars of a category stand beside the middle of its column.
    expect(Math.abs(bar.right - name.x)).toBeLessThan(2);
  });

  it('has the lines that are set, and none otherwise', () => {
    const linesOf = (table: ChartSpec['table']): string => {
      const own = [...draw({ table, legend: 'none' }, DATA).querySelectorAll('path[fill="none"]')];
      return own.map((path) => path.getAttribute('d')).join('');
    };
    expect(linesOf({})).toBe('');
    expect(linesOf({ rows: true }).match(/M/g)).toHaveLength(2);
    expect(linesOf({ columns: true }).match(/M/g)).toHaveLength(3);
    expect(linesOf({ outline: true })).toMatch(/Z$/);
  });

  it('has what the legend has when that is set', () => {
    const colored = (table: ChartSpec['table']): number =>
      draw({ table, legend: 'none', colors: ['#112233'] }, DATA).querySelectorAll('[fill="#112233"]').length;
    expect(colored({ keys: true })).toBe(colored({}) + 1);
  });

  it('runs like the categories, and is not there for a chart around a middle', () => {
    const back = draw({ table: TABLE, reverse: true, legend: 'none' }, DATA);
    expect(textAt(back, 'Feb').x).toBeLessThan(textAt(back, 'Jan').x);
    expect(textsOf(draw({ type: 'pie', table: TABLE }, DATA))).toEqual(textsOf(draw({ type: 'pie' }, DATA)));
  });
});

describe('the axes of a chart', () => {
  const topOf = (spec: Partial<ChartSpec>, tip: string): ReturnType<typeof boxOf> =>
    boxOf(markOf(draw(spec, DATA), tip));

  it('have the highest value at the bottom, and bars that hang from the top', () => {
    const [small, large] = ['East: Jan = 10', 'West: Jan = 40'].map((tip) =>
      topOf({ yAxis: { reverse: true } }, tip),
    );
    expect(small.top).toBeCloseTo(large.top);
    expect(large.bottom).toBeGreaterThan(small.bottom);
    const svg = draw({ yAxis: { reverse: true } }, DATA);
    expect(textAt(svg, '40').y).toBeGreaterThan(textAt(svg, '0').y);
  });

  it('are at the right, or on top, with their titles', () => {
    const usual = draw({ yTitle: 'Sales', xTitle: 'Month' }, DATA);
    const other = draw(
      { yTitle: 'Sales', xTitle: 'Month', xAxis: { opposite: true }, yAxis: { opposite: true } },
      DATA,
    );
    const mark = 'East: Mar = 30';
    expect(textAt(usual, '40').x).toBeLessThan(boxOf(markOf(usual, mark)).left);
    expect(textAt(other, '40').x).toBeGreaterThan(boxOf(markOf(other, mark)).right);
    expect(textAt(usual, 'Jan').y).toBeGreaterThan(boxOf(markOf(usual, mark)).bottom);
    expect(textAt(other, 'Jan').y).toBeLessThan(boxOf(markOf(other, mark)).top);
    expect(textAt(other, 'Month').y).toBeLessThan(textAt(other, 'Jan').y);
  });

  it('stay where they are next to a second one', () => {
    const svg = draw({ secondAxis: [1], yAxis: { opposite: true } }, DATA);
    const [left] = [...svg.querySelectorAll('text')].filter((own) => own.textContent === '0');
    expect(numberOf(left, 'x')).toBeLessThan(boxOf(markOf(svg, 'East: Jan = 10')).left);
  });

  it('change sides for bars that lie', () => {
    const svg = draw({ type: 'horizontalBar', xAxis: { opposite: true }, yAxis: { opposite: true } }, DATA);
    const bar = boxOf(markOf(svg, 'West: Jan = 40'));
    expect(textAt(svg, 'Jan').x).toBeGreaterThan(bar.right);
    expect(textAt(svg, '40').y).toBeLessThan(bar.top);
  });
});

describe('the labels of one series', () => {
  it('say what is set for it, and those of the others what they said', () => {
    const svg = draw(
      {
        ...{ dataLabels: true, legend: 'none' },
        labels: { own: [null, { parts: ['series', 'value'] }] },
      },
      DATA,
    );
    expect(textsOf(svg).filter((text) => text.includes('West')).length).toBe(2);
    expect(textsOf(svg).some((text) => text.includes('East'))).toBe(false);
  });
});
