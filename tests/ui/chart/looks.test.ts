// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** How the parts of a chart look and are laid out as they are set, and the charts around a middle or of bubbles. */
import { describe, expect, it } from 'vitest';
import type { ChartData, ChartSpec } from '../../../src/core/workbook/sheet/charts';
import { boxOf, drawChart as draw, markOf, numberOf, textAt, textsOf, tipsOf } from '../../support/chart-svg';

const DATA: ChartData = {
  categories: ['Jan', 'Feb', 'Mar', 'Apr'],
  series: [
    { name: 'East', values: [10, 20, 30, 40] },
    { name: 'West', values: [40, 10, null, 20] },
  ],
};
const ONE: ChartData = { ...DATA, series: DATA.series.slice(0, 1) };
const [EAST, WEST] = ['#2a78d6', '#eb6834'];

const fillOf = (svg: SVGElement, tip: string): string | null => markOf(svg, tip).getAttribute('fill');

describe('a radar chart', () => {
  const spec: Partial<ChartSpec> = { type: 'radar' };

  it('has the first category at the top, the others clockwise, and lines around the middle', () => {
    const svg = draw(spec, ONE);
    const [jan, feb, mar, apr] = ['Jan', 'Feb', 'Mar', 'Apr'].map((name) => textAt(svg, name));
    expect(jan.y).toBeLessThan(feb.y);
    expect(feb.x).toBeGreaterThan(jan.x);
    expect(mar.y).toBeGreaterThan(feb.y);
    expect(apr.x).toBeLessThan(jan.x);
    // The value of April is as large as the axis: at the left end of its line.
    const [top, left] = ['East: Jan = 10', 'East: Apr = 40'].map((tip) => markOf(svg, tip));
    const [x, y] = [numberOf(top, 'cx'), numberOf(left, 'cy')];
    expect((x - numberOf(left, 'cx')) / (y - numberOf(top, 'cy'))).toBeCloseTo(4);
    const back = draw({ ...spec, reverse: true }, ONE);
    expect(textAt(back, 'Feb').x).toBeLessThan(textAt(back, 'Jan').x);
  });

  it('closes its lines, but for a value that is missing, and can be filled', () => {
    const lineOf = (own: Partial<ChartSpec>, color: string): string =>
      draw({ ...spec, legend: 'none', ...own }, DATA)
        .querySelector(`path[stroke="${color}"]`)!
        .getAttribute('d')!;
    expect(lineOf({}, EAST)).toMatch(/Z$/);
    expect(lineOf({}, WEST)).not.toContain('Z');
    // From April over January to February.
    expect(lineOf({}, WEST).match(/M/g)).toHaveLength(1);
    expect(lineOf({ blanks: 'span' }, WEST)).toMatch(/Z$/);
    const filled = draw({ ...spec, filled: true }, DATA);
    const own = filled.querySelector(`path[fill="${EAST}"]`)!;
    expect(own.getAttribute('fill-opacity')).toBe('0.5');
    expect(filled.querySelector(`path[stroke="${EAST}"]`)).toBeNull();
  });
});

describe('a bubble chart', () => {
  const BUBBLES: ChartData = {
    categories: ['1', '2', '3'],
    series: [{ name: 'A', x: [1, 2, 3], values: [5, 6, 7], sizes: [25, 100, -4] }],
  };
  const radii = (own: Partial<ChartSpec> = {}): number[] =>
    [...draw({ type: 'bubble', ...own }, BUBBLES).querySelectorAll('circle')].map((each) =>
      numberOf(each, 'r'),
    );

  it('has areas as large as its numbers say, the larger ones behind, and none below zero', () => {
    const [large, small, ...others] = radii();
    expect(others).toEqual([]);
    expect(large / small).toBeCloseTo(2);
    expect(tipsOf(draw({ type: 'bubble' }, BUBBLES))).toEqual(['A: (2, 6, 100)', 'A: (1, 5, 25)']);
  });

  it('has widths in place of areas, and another size, where that is set', () => {
    const [large, small] = radii({ bubbles: { byWidth: true, scale: 50 } });
    expect(large / small).toBeCloseTo(4);
    expect(large).toBeCloseTo(radii()[0] / 2);
  });

  it('keeps the bubbles within the axes', () => {
    const svg = draw({ type: 'bubble', bubbles: { scale: 300 } }, BUBBLES);
    const lines = [...svg.querySelectorAll('line')].map((own) => numberOf(own, 'x1'));
    for (const own of svg.querySelectorAll('circle')) {
      const [cx, r] = [numberOf(own, 'cx'), numberOf(own, 'r')];
      expect(cx - r).toBeGreaterThanOrEqual(Math.min(...lines) - 0.5);
      expect(cx + r).toBeLessThanOrEqual(480);
    }
  });
});

describe('the bars of a chart', () => {
  it('are as wide and as far apart as their gap and overlap say', () => {
    const boxes = (spec: Partial<ChartSpec>): Array<ReturnType<typeof boxOf>> => {
      const svg = draw(spec, DATA);
      return ['East: Jan = 10', 'West: Jan = 40', 'East: Feb = 20'].map((tip) => boxOf(markOf(svg, tip)));
    };
    const [east, west, next] = boxes({ bars: { gap: 100 } });
    const wide = east.right - east.left;
    expect(west.left).toBeCloseTo(east.right);
    expect(next.left - west.right).toBeCloseTo(wide);
    const [first, second] = boxes({ bars: { gap: 0, overlap: 50 } });
    expect(first.right - second.left).toBeCloseTo((first.right - first.left) / 2);
  });

  it('are bodies with three sides, unless lines are among them', () => {
    const svg = draw({ depth: true }, DATA);
    expect(markOf(svg, 'East: Jan = 10').tagName).toBe('g');
    expect(markOf(svg, 'East: Jan = 10').querySelectorAll('path')).toHaveLength(3);
    expect(markOf(draw({ depth: true, type: 'horizontalBar' }, DATA), 'East: Jan = 10').tagName).toBe('g');
    const mixed = draw({ depth: true, seriesTypes: [null, 'line'] }, DATA);
    expect(markOf(mixed, 'East: Jan = 10').tagName).toBe('path');
  });

  it('have a color of their own where the only series is varied, or the value has one', () => {
    const svg = draw({ varied: true, points: [[{ at: 1, color: '#123456' }]] }, ONE);
    const fills = tipsOf(svg).map((tip) => fillOf(svg, tip));
    expect(new Set(fills).size).toBe(4);
    expect(fills[1]).toBe('#123456');
    expect(
      textsOf(draw({ varied: true, legendAlways: true }, ONE)).filter((text) => text === 'Mar'),
    ).toHaveLength(2);
  });

  it('keep their place without being filled, and are not in the color of another when one is hidden', () => {
    const svg = draw({ unpainted: [0] }, DATA);
    expect([fillOf(svg, 'East: Jan = 10'), fillOf(svg, 'West: Jan = 40')]).toEqual(['none', WEST]);
    const [first, second] = DATA.series;
    const hidden = { ...DATA, series: [{ ...first, isHidden: true as const }, second] };
    expect(fillOf(draw({ unpainted: [0] }, hidden), 'West: Jan = 40')).toBe(WEST);
    expect(fillOf(draw({ unpainted: [1] }, hidden), 'West: Jan = 40')).toBe('none');
  });
});

describe('the slices of a round chart', () => {
  const PARTS: ChartData = {
    categories: ['a', 'b', 'c', 'd'],
    series: [{ name: 'A', values: [1, 1, 1, 1] }],
  };

  it('begin where they are set to, and are moved out of the middle', () => {
    const middleOf = (spec: Partial<ChartSpec>, tip = 'a = 1 (25%)'): number[] => {
      const own = /^M([\d.]+),([\d.]+)/.exec(
        markOf(draw({ type: 'pie', legend: 'none', ...spec }, PARTS), tip).getAttribute('d')!,
      )!;
      return [Number(own[1]), Number(own[2])];
    };
    const [x, y] = middleOf({});
    expect(boxOf(markOf(draw({ type: 'pie', legend: 'none' }, PARTS), 'a = 1 (25%)')).left).toBeCloseTo(x);
    const turned = markOf(draw({ type: 'pie', legend: 'none', slices: { start: 90 } }, PARTS), 'a = 1 (25%)');
    expect(boxOf(turned).top).toBeCloseTo(y);
    const [ax, ay] = middleOf({ slices: { apart: [50] } });
    expect([ax > x, ay < y]).toEqual([true, true]);
    expect(middleOf({ slices: { apart: [50] } }, 'c = 1 (25%)')).toEqual([x, y]);
  });

  it('leave a hole as wide as it is set to', () => {
    const inner = (hole: number): number => {
      const d = markOf(draw({ type: 'doughnut', slices: { hole } }, PARTS), 'a = 1 (25%)').getAttribute('d')!;
      const [outer, own] = [...d.matchAll(/A([\d.]+)/g)].map(([, r]) => Number(r));
      return own / outer;
    };
    expect(inner(20)).toBeCloseTo(0.2);
    expect(inner(80)).toBeCloseTo(0.8);
  });

  it('are bodies where a pie is one', () => {
    const svg = draw({ type: 'pie', depth: true }, PARTS);
    expect(markOf(svg, 'b = 1 (25%)').tagName).toBe('g');
    // Only the slices at the front show their rim.
    expect(['a', 'b'].map((name) => markOf(svg, `${name} = 1 (25%)`).children.length)).toEqual([1, 2]);
  });
});

describe('the labels at values', () => {
  it('are where they are set to be', () => {
    const at = (place: NonNullable<ChartSpec['labels']>['place'], type: ChartSpec['type'] = 'bar') => {
      const svg = draw(
        { type, dataLabels: true, labels: { series: [0], place }, yAxis: { hidden: true } },
        ONE,
      );
      return { ...textAt(svg, '40'), mark: markOf(svg, 'East: Apr = 40') };
    };
    expect(at('outsideEnd').y).toBeLessThan(boxOf(at('outsideEnd').mark).top);
    expect(at('insideEnd').y).toBeGreaterThan(boxOf(at('insideEnd').mark).top);
    expect(at('insideBase').y).toBeGreaterThan(at('center').y);
    const [left, right] = [at('left', 'line'), at('right', 'line')];
    expect(left.x).toBeLessThan(numberOf(left.mark, 'cx'));
    expect(right.x).toBeGreaterThan(numberOf(right.mark, 'cx'));
    expect(at('below', 'line').y).toBeGreaterThan(at('above', 'line').y);
  });

  it('are of one value only, are left out for it, or have a text of its own', () => {
    const labels = (spec: Partial<ChartSpec>): string[] =>
      textsOf(draw({ yAxis: { hidden: true }, xAxis: { hidden: true }, ...spec }, ONE));
    expect(labels({ points: [[{ at: 1, label: true }]] })).toEqual(['20']);
    expect(labels({ dataLabels: true, points: [[{ at: 1, label: false }]] })).toEqual(['10', '30', '40']);
    expect(labels({ points: [[{ at: 3, label: 'Record' }]] })).toEqual(['Record']);
  });

  it('stand beside a pie where they have no room in it', () => {
    const data = { categories: ['Most of all', 'Rest'], series: [{ name: 'A', values: [98, 2] }] };
    const labels = { parts: ['category' as const] };
    const svg = draw({ type: 'pie', legend: 'none', dataLabels: true, labels }, data);
    const box = boxOf(markOf(svg, 'Rest = 2 (2%)'));
    expect(textAt(svg, 'Rest').y).toBeLessThan(box.top);
    expect(textAt(svg, 'Most of all').y).toBeGreaterThan(box.bottom - 1);
  });
});

describe('the card of a chart', () => {
  it('has its colors, and lines and texts that stand out from a dark one', () => {
    const svg = draw({ title: 'Sales', card: { fill: '#102030', line: 'none', plot: '#203040' } }, DATA);
    const [card, plot] = [...svg.querySelectorAll('rect')].filter(
      (own) => !own.getAttribute('rx') || own === svg.firstChild,
    );
    expect([card.getAttribute('fill'), card.getAttribute('stroke')]).toEqual(['#102030', 'none']);
    expect(plot.getAttribute('fill')).toBe('#203040');
    expect(textAt(svg, 'Sales').own.getAttribute('fill')).toBe('#ffffff');
    expect(svg.querySelector('[stroke="#e6e6e6"]')).toBeNull();
    const inked = draw({ title: 'Sales', card: { ink: '#aa0000' } }, DATA);
    expect(textAt(inked, 'Sales').own.getAttribute('fill')).toBe('#aa0000');
    expect(textAt(inked, 'Jan').own.getAttribute('fill')).toBe('#aa0000');
  });

  it('has titles of several lines where they are long, all of which are within the chart', () => {
    const long = 'Applications by residents and visitors of every age, by month and by the way they came in';
    const side = 'Applications by residents and visitors of every age';
    const svg = draw({ title: long, xTitle: long, yTitle: side }, DATA);
    const lines = [...svg.querySelectorAll('text')].filter((own) => own.textContent.includes(' '));
    const [turned, level] = [true, false].map((is) =>
      lines.filter((own) => own.hasAttribute('transform') === is),
    );
    expect(turned.map((own) => own.textContent).join(' ')).toBe(side);
    expect(level.map((own) => own.textContent).join(' ')).toBe(`${long} ${long}`);
    expect(turned.length).toBeGreaterThan(1);
    for (const own of lines) {
      expect(numberOf(own, 'x')).toBeGreaterThan(0);
      expect(numberOf(own, 'x')).toBeLessThan(480);
      expect(numberOf(own, 'y')).toBeLessThanOrEqual(300);
    }
    // They take their room from the plot.
    const short = draw({ title: 'T', xTitle: 'X', yTitle: 'Y' }, DATA);
    expect(textAt(svg, 'Jan').y).toBeLessThan(textAt(short, 'Jan').y);
    expect(textAt(svg, 'Jan').x).toBeGreaterThan(textAt(short, 'Jan').x);
  });

  it('has the font it is set to', () => {
    expect(draw({ card: { font: 'Meiryo UI' } }, DATA).style.fontFamily).toContain('meiryo');
    expect(draw({}, DATA).style.fontFamily).toBe('');
  });

  it('has texts and a title as large as they are set to', () => {
    const svg = draw({ title: 'Sales', card: { text: 12, heading: 24 } }, DATA);
    expect(numberOf(textAt(svg, 'Jan').own, 'font-size')).toBe(16);
    expect(numberOf(textAt(svg, 'Sales').own, 'font-size')).toBe(32);
  });
});

describe('the legend', () => {
  const names = (spec: Partial<ChartSpec>): string[] =>
    textsOf(draw({ xAxis: { hidden: true }, yAxis: { hidden: true }, ...spec }, DATA));

  it('is in the order in which the series are on top of each other', () => {
    expect(names({})).toEqual(['East', 'West']);
    expect(names({ stacked: 'sum' })).toEqual(['West', 'East']);
    expect(names({ stacked: 'sum', legend: 'bottom' })).toEqual(['East', 'West']);
    expect(names({ seriesTypes: ['line', null] })).toEqual(['West', 'East']);
  });

  it('leaves out names, and is there for a single one where that is set', () => {
    expect(names({ unlisted: [0] })).toEqual(['West']);
    const one = (spec: Partial<ChartSpec>): string[] => textsOf(draw(spec, ONE));
    expect(one({})).not.toContain('East');
    expect(one({ legendAlways: true })).toContain('East');
  });
});
