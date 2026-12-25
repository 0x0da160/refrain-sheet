// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** What the chart settings in the object list offer beside the axes and lines, and what they make of the chart. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NumberFormat } from '../../../src/core/workbook/cell/style';
import { chartSpecValid, type ChartSpec } from '../../../src/core/workbook/sheet/charts';
import { shimDialogElement } from '../../support/dialog-shim';
import { openSettings } from '../../support/sheet-charts';

const DAY: NumberFormat = { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy-mm-dd' };

/** The settings of a chart of `A1:C4`: East and West by month. */
const open = (spec: Partial<ChartSpec> = {}) =>
  openSettings((sheetId) => ({
    type: 'bar',
    source: { sheetId, top: 0, left: 0, bottom: 3, right: 2 },
    ...spec,
  }));

/** The settings beside the type and the cells. */
function own({ now }: Pick<ReturnType<typeof open>, 'now'>): Partial<ChartSpec> {
  expect(chartSpecValid(now())).toBe(true);
  return Object.fromEntries(Object.entries(now()).filter(([key]) => key !== 'type' && key !== 'source'));
}

beforeEach(shimDialogElement);
afterEach(() => document.body.replaceChildren());

describe('trend lines in the settings of a chart', () => {
  it('are added, one after the other, and go again', async () => {
    const app = open();
    await app.set('chart:trend:0:0:kind', 'linear');
    expect(own(app).trends).toEqual([[{ kind: 'linear', dash: 'dash' }]]);
    await app.click('chart:trend:0:add');
    await app.set('chart:trend:0:1:kind', 'polynomial');
    await app.set('chart:trend:0:1:order', '3');
    await app.set('chart:trend:0:1:forward', '1.5');
    await app.click('chart:trend:0:1:equation');
    expect(own(app).trends![0]![1]).toEqual({
      kind: 'polynomial',
      dash: 'dash',
      order: 3,
      forward: 1.5,
      equation: true,
    });
    await app.set('chart:trend:0:0:kind', 'none');
    expect(own(app).trends).toHaveLength(1);
    await app.set('chart:trend:0:0:kind', 'none');
    expect(own(app)).toEqual({});
  });

  it('have the settings of their kind, and those of the one before go', async () => {
    const app = open({ trends: [null, [{ kind: 'average', period: 3, name: 'Mean' }]] });
    expect(app.field('chart:trend:1:0:forward')).toBeNull();
    await app.set('chart:trend:1:0:kind', 'exponential');
    expect(own(app).trends).toEqual([null, [{ kind: 'exponential', name: 'Mean' }]]);
    expect(app.field('chart:trend:1:0:period')).toBeNull();
    await app.set('chart:trend:1:0:start', '2');
    await app.set('chart:trend:1:0:name', ' ');
    await app.set('chart:trend:1:0:color', '#ff0000');
    expect(own(app).trends![1]).toEqual([{ kind: 'exponential', start: 2, color: '#ff0000' }]);
    await app.set('chart:trend:1:0:color', 'none');
    expect(own(app).trends![1]).toEqual([{ kind: 'exponential', start: 2 }]);
  });

  it('are not there for stacks and round charts', () => {
    expect(open({ stacked: 'sum' }).field('chart:trend:0:0:kind')).toBeNull();
    expect(open({ type: 'pie' }).field('chart:trend:0:0:kind')).toBeNull();
  });
});

describe('errors in the settings of a chart', () => {
  it('have an amount, a side and ends', async () => {
    const app = open();
    await app.set('chart:errors:1:y:kind', 'percent');
    expect(own(app).errors).toEqual([null, [{ kind: 'percent', amount: 5 }]]);
    await app.set('chart:errors:1:y:amount', '-1');
    expect(app.problem()).toBe(1);
    await app.set('chart:errors:1:y:amount', '12');
    await app.set('chart:errors:1:y:side', 'plus');
    await app.click('chart:errors:1:y:caps');
    expect(own(app).errors![1]).toEqual([{ kind: 'percent', amount: 12, side: 'plus', noCaps: true }]);
    await app.set('chart:errors:1:y:kind', 'none');
    expect(own(app)).toEqual({});
  });

  it('are what cells say, or numbers', async () => {
    const app = open();
    await app.set('chart:errors:0:y:kind', 'own');
    await app.set('chart:errors:0:y:plus', 'C2:C4');
    await app.set('chart:errors:0:y:minus', '1, 2.5、3');
    const cells = { sheetId: app.id, top: 1, left: 2, bottom: 3, right: 2 };
    expect(own(app).errors).toEqual([[{ kind: 'own', plus: cells, minus: [1, 2.5, 3] }]]);
    for (const wrong of ['A1:C4', 'a, b', '1,,2']) {
      await app.set('chart:errors:0:y:plus', wrong);
      expect(app.problem()).toBe(1);
      expect(own(app).errors![0]![0].plus).toEqual(cells);
    }
  });

  it('are along both axes of points', async () => {
    const app = open({ type: 'scatter' });
    await app.set('chart:errors:0:x:kind', 'deviation');
    await app.set('chart:errors:0:y:kind', 'error');
    expect(own(app).errors).toEqual([[{ kind: 'error' }, { along: 'x', kind: 'deviation', amount: 1 }]]);
  });
});

describe('how the marks of a chart are drawn', () => {
  it('is the widths of bars, and bodies', async () => {
    const app = open();
    await app.set('chart:bars:gap', '50');
    await app.set('chart:bars:overlap', '-10');
    await app.click('chart:depth');
    expect(own(app)).toEqual({ bars: { gap: 50, overlap: -10 }, depth: true });
    await app.set('chart:bars:overlap', '101');
    expect(app.problem()).toBe(1);
    // Bars of a stack lie on each other.
    await app.set('chart:stacked', 'sum');
    expect(own(app).bars).toEqual({ gap: 50 });
  });

  it('is where slices begin, how far they are apart, and the hole', async () => {
    const app = open({ type: 'doughnut' });
    await app.set('chart:slices:start', '90');
    await app.set('chart:slices:hole', '70');
    await app.set('chart:slices:apart:1', '20');
    expect(own(app).slices).toEqual({ start: 90, hole: 70, apart: [0, 20, 0] });
    await app.set('chart:slices:apart:1', '');
    await app.set('chart:slices:start', '0');
    expect(own(app).slices).toEqual({ hole: 70 });
  });

  it('is what lines do in gaps and what joins them', async () => {
    const app = open({ type: 'line' });
    await app.set('chart:blanks', 'span');
    await app.click('chart:links:highLow');
    await app.click('chart:links:upDown');
    await app.set('chart:links:up', '#00ff00');
    expect(own(app)).toEqual({ blanks: 'span', links: { highLow: true, upDown: true, up: '#00ff00' } });
    await app.click('chart:links:upDown');
    expect(own(app).links).toEqual({ highLow: true });
  });

  it('is how much shows through areas', async () => {
    const app = open({ type: 'area' });
    expect(app.field('chart:clear').placeholder).toBe('75');
    await app.set('chart:clear', '0');
    expect(own(app)).toEqual({ clear: 0 });
  });

  it('is no color for some of the series', async () => {
    const app = open();
    await app.set('chart:color:0', 'none');
    expect(own(app)).toEqual({ unpainted: [0] });
    await app.set('chart:color:0', '#ff0000');
    expect(own(app)).toEqual({ colors: ['#ff0000'] });
  });
});

describe('the types around a middle and of bubbles', () => {
  it('take the cells of a chart of another type', async () => {
    const app = open({ bars: { gap: 20 }, depth: true });
    await app.set('chart:type', 'radar');
    await app.click('chart:filled');
    expect(app.now()).toMatchObject({ type: 'radar', filled: true });
    expect(app.field('chart:line:0:dash')).toBeNull();
    await app.set('chart:type', 'bubble');
    expect(app.now().type).toBe('bubble');
    expect(chartSpecValid(app.now())).toBe(true);
    await app.set('chart:bubbles:scale', '150');
    await app.click('chart:bubbles:byWidth');
    expect(app.now().bubbles).toEqual({ scale: 150, byWidth: true });
  });

  it('have cells for the sizes of the bubbles', async () => {
    const app = openSettings((sheetId) => {
      const strip = (left: number) => ({ sheetId, top: 1, left, bottom: 3, right: left });
      return { type: 'bubble', series: [{ categories: strip(0), values: strip(1), sizes: strip(2) }] };
    });
    const sizes = app.field('chart:sizes:0');
    expect(sizes.value).toBe('C2:C4');
    await app.set('chart:sizes:0', 'B2:B4');
    expect(app.now().series![0].sizes).toEqual({ sheetId: app.id, top: 1, left: 1, bottom: 3, right: 1 });
  });
});

describe('a single value of a chart', () => {
  it('has a color and a label of its own', async () => {
    const app = open();
    await app.set('chart:point:series', '1');
    await app.set('chart:point:at', '2');
    await app.set('chart:point:color', '#123456');
    await app.set('chart:point:label', 'text');
    await app.set('chart:point:text', 'Low');
    expect(own(app)).toEqual({ points: [null, [{ at: 2, color: '#123456', label: 'Low' }]] });
    await app.set('chart:point:label', 'shown');
    expect(own(app).points![1]).toEqual([{ at: 2, color: '#123456', label: true }]);
    await app.set('chart:point:label', 'usual');
    await app.set('chart:point:color', 'none');
    expect(own(app)).toEqual({});
  });
});

describe('the axes in the settings of a chart', () => {
  it('have powers, units and thinner lines', async () => {
    const app = open();
    await app.set('chart:yAxis:log', '10');
    await app.set('chart:yAxis:unit', '1000');
    await app.click('chart:yAxis:minorLines');
    await app.click('chart:xAxis:lines');
    expect(own(app)).toEqual({ yAxis: { log: 10, unit: 1000, minorLines: true }, xAxis: { lines: true } });
    await app.set('chart:yAxis:log', '1');
    expect(app.problem()).toBe(1);
  });

  it('have labels somewhere else', async () => {
    const app = open({ dataLabels: true });
    await app.set('chart:labels:place', 'insideEnd');
    expect(own(app).labels).toEqual({ place: 'insideEnd' });
    await app.set('chart:labels:place', 'outsideEnd');
    expect(own(app)).toEqual({ dataLabels: true });
  });

  it('offer places in time only where the names are days', async () => {
    const app = open();
    expect(app.field('chart:xAxis:dates')).toBeNull();
    ['46023', '46024', '46027'].forEach((day, i) => app.doc.setCell(i + 1, 0, day));
    app.doc.sheets[0].setStyle(1, 0, { numberFormat: DAY });
    await app.set('chart:title', 'Days');
    expect(app.field('chart:xAxis:dates')).not.toBeNull();
    await app.click('chart:xAxis:dates');
    expect(own(app)).toEqual({ title: 'Days', xAxis: { dates: true } });
  });
});

describe('the card and the legend in the settings of a chart', () => {
  it('have colors and sizes, and the usual ones are none', async () => {
    const app = open();
    await app.set('chart:card:fill', '#102030');
    await app.set('chart:card:line', 'none');
    await app.set('chart:card:text', '12');
    expect(own(app).card).toEqual({ fill: '#102030', line: 'none', text: 12 });
    await app.set('chart:card:fill', '#ffffff');
    await app.set('chart:card:line', '#d0d0d0');
    await app.set('chart:card:text', '9');
    expect(own(app)).toEqual({});
  });

  it('leave names out of the legend, but one', async () => {
    const app = open();
    await app.click('chart:legend:1');
    expect(own(app)).toEqual({ unlisted: [1] });
    expect(app.field('chart:legend:0').disabled).toBe(true);
    await app.click('chart:legend:1');
    expect(own(app)).toEqual({});
  });
});
