// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The settings of a chart for its table, the sides of its axes, the labels of one series, and one color in place of a pattern. */
import { beforeEach, describe, expect, it } from 'vitest';
import type { ChartSpec } from '../../../src/core/workbook/sheet/charts';
import type { DrawnFill } from '../../../src/core/workbook/shape/fills';
import { openSettings } from '../../support/sheet-charts';

const STRIPES: DrawnFill = { pattern: 'dkHorz', back: '#ffffff' };
/** The settings of a chart of two series, with `own`. */
const open = (own: Partial<ChartSpec> = {}) =>
  openSettings((sheetId) => ({
    type: 'bar',
    source: { sheetId, top: 0, left: 0, bottom: 3, right: 2 },
    ...own,
  }));

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

describe('the settings of a chart', () => {
  it('put a table below it, with or without the keys of the legend, and take it away', async () => {
    const { click, now, field } = open();
    expect(field('chart:table:keys')).toBeNull();
    await click('chart:table');
    expect(now().table).toEqual({ rows: true, columns: true, outline: true, keys: true });
    await click('chart:table:keys');
    expect(now().table).toEqual({ rows: true, columns: true, outline: true });
    await click('chart:table');
    expect(now()).not.toHaveProperty('table');
  });

  it('have no table for a chart around a middle, or one of points', () => {
    expect(open({ type: 'pie' }).field('chart:table')).toBeNull();
    document.body.textContent = '';
    expect(open({ type: 'scatter' }).field('chart:table')).toBeNull();
  });

  it('put the axes at the other side, and the highest value first', async () => {
    const { click, now } = open();
    await click('chart:xAxis:opposite');
    await click('chart:yAxis:opposite');
    await click('chart:yAxis:reverse');
    expect(now()).toMatchObject({ xAxis: { opposite: true }, yAxis: { opposite: true, reverse: true } });
    await click('chart:yAxis:opposite');
    await click('chart:yAxis:reverse');
    await click('chart:xAxis:opposite');
    expect(now()).not.toHaveProperty('yAxis');
    expect(now()).not.toHaveProperty('xAxis');
  });

  it('leave the first value axis at its side next to a second one', () => {
    const { field } = open({ secondAxis: [1] });
    expect(field('chart:yAxis:opposite')).toBeNull();
    expect(field('chart:yAxis:reverse')).not.toBeNull();
    expect(field('chart:xAxis:opposite')).not.toBeNull();
  });

  it('are those of the labels of one series when it is chosen', async () => {
    const { set, click, now, field } = open({ dataLabels: true });
    await set('chart:labels:for', '1');
    await set('chart:labels:place', 'center');
    expect(now().labels).toEqual({ own: [null, { place: 'center' }] });
    // The other ones have not changed, and it can be like them again.
    await set('chart:labels:for', '');
    expect(field('chart:labels:place').value).toBe('outsideEnd');
    await set('chart:labels:for', '1');
    expect(field('chart:labels:place').value).toBe('center');
    await set('chart:labels:place', 'outsideEnd');
    expect(now().labels?.own).toBeUndefined();
    await click('chart:dataLabels');
    expect(now()).not.toHaveProperty('dataLabels');
  });

  it('give a series or the card one color in place of a pattern', async () => {
    const { set, now } = open({
      ...{ colors: ['#112233', '#445566'], fills: [STRIPES, STRIPES] },
      ...{ cardFill: STRIPES, plotFill: STRIPES, card: { fill: '#112233', plot: '#112233' } },
    });
    await set('chart:color:0', '#ff0000');
    expect(now()).toMatchObject({ colors: ['#ff0000', '#445566'], fills: [null, STRIPES] });
    await set('chart:card:fill', '#ff0000');
    expect(now()).not.toHaveProperty('cardFill');
    expect(now()).toMatchObject({ plotFill: STRIPES, card: { fill: '#ff0000' } });
  });
});
