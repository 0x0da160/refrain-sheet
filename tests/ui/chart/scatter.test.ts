// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Scatter charts, whose points are at places that go by numbers along both
 * axes: what they show, how they are drawn, kept in `.rsf`, and set in the
 * object list.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NumberFormat } from '../../../src/core/workbook/cell/style';
import { pointRows } from '../../../src/core/workbook/chart/points';
import { RsfDocument } from '../../../src/core/rsf/document';
import {
  chartData,
  type ChartData,
  chartDataFromRows,
  chartDataToRows,
  type ChartSource,
  type ChartSpec,
  withKeptData,
} from '../../../src/core/workbook/sheet/charts';
import { buildChartSvg } from '../../../src/ui/chart/view';
import { shimDialogElement } from '../../support/dialog-shim';
import { rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';
import { chartObject, openSettings, setup } from '../../support/sheet-charts';

const YEN: NumberFormat = { kind: 'currency', decimals: 0, thousands: true, currencySymbol: '¥' };
const DATA: ChartData = {
  categories: ['1', '2', '3'],
  series: [
    { name: 'Trial', x: [2, 10, 6], values: [30, 10, 20] },
    { name: 'Check', x: [4, null, 8], values: [5, 15, -5] },
  ],
};
const draw = (spec: Partial<ChartSpec> = {}, data = DATA): SVGElement =>
  buildChartSvg({ type: 'scatter', data, ...spec }, data, 480, 300, 1, {
    series: (n) => `Series ${n}`,
    noData: 'Nothing',
  });
const tipsOf = (svg: SVGElement): string[] =>
  [...svg.querySelectorAll('[data-tooltip]')].map((own) => own.getAttribute('data-tooltip')!);
const textsOf = (svg: SVGElement): string[] =>
  [...svg.querySelectorAll('text')].map((own) => own.textContent!);
/** Where the mark `tip` is. */
const placeOf = (svg: SVGElement, tip: string): [x: number, y: number] => {
  const mark = svg.querySelector(`circle[data-tooltip="${tip}"]`)!;
  return [Number(mark.getAttribute('cx')), Number(mark.getAttribute('cy'))];
};
/** The lines through the points, without those in the legend. */
const pathsOf = (svg: SVGElement): string[] =>
  [...svg.querySelectorAll('path[fill="none"]:not([transform])')]
    .map((own) => own.getAttribute('d')!)
    .filter((d) => !d.includes('H'));

describe('the points of a scatter chart', () => {
  it('are where the numbers of both axes say, without lines, and say both', () => {
    const svg = draw();
    expect(tipsOf(svg)).toEqual([
      'Trial: (2, 30)',
      'Trial: (10, 10)',
      'Trial: (6, 20)',
      'Check: (4, 5)',
      'Check: (8, -5)',
    ]);
    const [low, high, middle] = tipsOf(svg)
      .slice(0, 3)
      .map((tip) => placeOf(svg, tip));
    expect(middle[0]).toBeCloseTo((low[0] + high[0]) / 2);
    expect(middle[1]).toBeCloseTo((low[1] + high[1]) / 2);
    expect(low[1]).toBeLessThan(high[1]);
    expect(pathsOf(svg)).toEqual([]);
    expect(textsOf(svg)).toEqual(expect.arrayContaining(['0', '10', '-10', '30', 'Trial', 'Check']));
  });

  it('have lines from one to the next where that is set, as far as there are any', () => {
    const lined = pathsOf(draw({ lines: [{ dash: 'solid' }, { dash: 'dot', smooth: true }] }));
    expect(lined).toHaveLength(2);
    const [xs] = [[...lined[0].matchAll(/[ML](-?[\d.]+)/g)].map(([, x]) => Number(x))];
    // In the order of the cells, not from left to right.
    expect(xs[0]).toBeLessThan(xs[2]);
    expect(xs[2]).toBeLessThan(xs[1]);
    // A point without a place makes a gap.
    expect(lined[1].match(/M/g)).toHaveLength(2);
  });

  it('are within the limits of the lower axis, which can go the other way', () => {
    const svg = draw({ xAxis: { min: 4, max: 9, step: 1 } });
    expect(tipsOf(svg)).toEqual(['Trial: (6, 20)', 'Check: (4, 5)', 'Check: (8, -5)']);
    expect(textsOf(svg)).toEqual(expect.arrayContaining(['4', '5', '6', '7', '8', '9']));
    const turned = draw({ reverse: true });
    expect(placeOf(turned, 'Trial: (2, 30)')[0]).toBeGreaterThan(placeOf(turned, 'Trial: (10, 10)')[0]);
  });

  it('have the lower axis written as their cells are, or as it is set', () => {
    const data: ChartData = { ...DATA, series: DATA.series.map((own) => ({ ...own, xFormat: YEN })) };
    expect(textsOf(draw({}, data))).toContain('¥10');
    expect(tipsOf(draw({}, data))[0]).toBe('Trial: (¥2, 30)');
    expect(textsOf(draw({ xAxis: { format: null } }, data))).not.toContain('¥10');
    const plain = draw({ xAxis: { hidden: true, noLines: true } }, data);
    expect(textsOf(plain)).not.toContain('¥10');
    expect(plain.querySelectorAll('line').length).toBeLessThan(
      draw({}, data).querySelectorAll('line').length,
    );
  });

  it('do not begin at zero when all are far from it', () => {
    const data: ChartData = {
      categories: ['1', '2'],
      series: [{ name: 'A', x: [1000, 1010], values: [-503, -501] }],
    };
    const texts = textsOf(draw({}, data));
    expect(texts).not.toContain('0');
    expect(texts).toEqual(expect.arrayContaining(['1,000', '-503']));
  });

  it('have labels with both numbers', () => {
    const svg = draw({ dataLabels: true, labels: { parts: ['category', 'value'], series: [1] } });
    expect(textsOf(svg)).toEqual(expect.arrayContaining(['4 5', '8 -5']));
  });

  it('go by the second value axis where that is set', () => {
    const svg = draw({ secondAxis: [1], y2Title: 'Right' });
    expect(textsOf(svg)).toContain('Right');
    // Both have a zero line of their own.
    expect(placeOf(svg, 'Check: (4, 5)')[1]).not.toBeCloseTo(placeOf(draw(), 'Check: (4, 5)')[1]);
  });

  it('are none without a place', () => {
    const data: ChartData = { categories: ['1'], series: [{ name: 'A', x: [null], values: [3] }] };
    expect(tipsOf(draw({}, data))).toEqual([]);
  });
});

describe('the cells of a scatter chart', () => {
  const range = (sheetId: string, top: number, left: number, bottom: number, right: number): ChartSource => ({
    sheetId,
    top,
    left,
    bottom,
    right,
  });

  it('have the places in the first column, whatever is in it', () => {
    const { doc } = setup();
    const id = doc.activeSheetId;
    const read = (own: Partial<ChartSpec>): ChartData =>
      chartData(doc, { type: 'scatter', ...own } as ChartSpec)!;
    expect(read({ source: range(id, 0, 1, 3, 2) }).series).toEqual([
      { name: 'West', x: [10, 20, 5], values: [4, null, -2] },
    ]);
    // Text has no place on an axis of numbers: the points are counted.
    const named = read({ source: range(id, 0, 0, 3, 2) }).series;
    expect(named.map(({ name, x }) => [name, x])).toEqual([
      ['East', [1, 2, 3]],
      ['West', [1, 2, 3]],
    ]);
    // One column has values only.
    expect(read({ source: range(id, 0, 1, 3, 1) }).series).toEqual([
      { name: 'East', x: [1, 2, 3], values: [10, 20, 5] },
    ]);
    // A chart of another type has a series there when it is numbers.
    expect(chartData(doc, { type: 'line', source: range(id, 0, 1, 3, 2) })!.series).toHaveLength(2);
  });

  it('have those of the first series when a series has none', () => {
    const { doc } = setup();
    const id = doc.activeSheetId;
    const series = [
      { categories: range(id, 1, 1, 3, 1), values: range(id, 1, 2, 3, 2) },
      { values: range(id, 1, 1, 2, 1) },
    ];
    expect(chartData(doc, { type: 'scatter', series })!.series.map(({ x }) => x)).toEqual([
      [10, 20, 5],
      [10, 20, 5],
    ]);
  });

  it('are kept with their places when the worksheet goes, and written as rows', () => {
    const { doc } = setup();
    const id = doc.activeSheetId;
    const spec: ChartSpec = { type: 'scatter', source: range(id, 0, 1, 3, 2) };
    const kept = withKeptData(spec, chartData(doc, spec));
    expect(kept.data!.series[0].x).toEqual([10, 20, 5]);
    const rows = chartDataToRows(kept.data!, 'scatter', (n) => `Series ${n}`);
    expect(rows).toEqual([
      ['', 'West'],
      ['10', '4'],
      ['20', ''],
      ['5', '-2'],
    ]);
    const back = chartData(doc, { type: 'scatter', data: chartDataFromRows(rows) });
    expect(back!.series).toEqual([{ name: 'West', x: [10, 20, 5], values: [4, null, -2] }]);
  });

  it('are in rows of their own for each series that has other places', () => {
    expect(pointRows(DATA)).toEqual([
      [2, 30, null],
      [10, 10, null],
      [6, 20, null],
      [4, null, 5],
      [null, null, 15],
      [8, null, -5],
    ]);
    const same: ChartData = { ...DATA, series: DATA.series.map((own) => ({ ...own, x: [1, 2, 3] })) };
    expect(pointRows(same)).toEqual([
      [1, 30, 5],
      [2, 10, 15],
      [3, 20, -5],
    ]);
  });
});

describe('a scatter chart in an .rsf file', () => {
  it('is a line chart for an app that does not know it, and keeps all it has', () => {
    const { doc } = setup();
    const chart: ChartSpec = {
      type: 'scatter',
      data: { ...DATA, series: DATA.series.map((own) => ({ ...own, xFormat: YEN })) },
      lines: [{ dash: 'solid' }],
      xAxis: { min: 1, max: 12, step: 2, noLines: true },
      reverse: true,
    };
    const own = chartObject(chart);
    doc.setObjectsOn(undefined, [own]);
    const bytes = doc.toBytes();
    const back = RsfDocument.fromBytes(bytes, 't.rsf');
    expect(back.ok && back.doc.objects).toEqual([own]);

    const tree = rsfTree(bytes) as { sheets: Array<{ objects: Array<{ chart: Record<string, unknown> }> }> };
    const stored = tree.sheets[0].objects[0].chart;
    expect(stored).toMatchObject({ type: 'line', variant: 'scatter' });
    const read = (data: unknown) => {
      stored.data = data;
      const result = RsfDocument.fromBytes(rsfFromTree(tree as never), 't.rsf');
      return result.ok ? result.doc.objects[0].chart!.data : result.error;
    };
    const [first] = DATA.series;
    for (const x of [[1, 2], ['1', '2', '3'], 'x', [1, 2, 3, 4]]) {
      expect([x, read({ ...DATA, series: [{ ...first, x }] })]).toEqual([x, 'bad-shape']);
    }
  });
});

describe('a scatter chart in the object list', () => {
  beforeEach(shimDialogElement);
  afterEach(() => {
    document.body.textContent = '';
  });
  const openChart = (own: Partial<ChartSpec> = {}) =>
    openSettings((sheetId) => ({
      type: 'scatter',
      source: { sheetId, top: 0, left: 1, bottom: 3, right: 2 },
      ...own,
    }));

  it('comes from a chart of another type, and goes back to it', async () => {
    const { set, field, now, doc } = openChart({ type: 'bar' });
    await set('chart:type', 'scatter');
    expect(now().type).toBe('scatter');
    expect(chartData(doc, now())!.series).toHaveLength(1);
    // Points are not in stacks.
    expect(field('chart:stacked').disabled).toBe(true);
    await set('chart:type', 'line');
    expect(chartData(doc, now())!.series).toHaveLength(2);
  });

  it('has limits and lines for both axes, and a direction for the lower one', async () => {
    const { field, set, click, now, problem } = openChart();
    await set('chart:xAxis:min', '-5');
    await set('chart:xAxis:step', '5');
    await click('chart:xAxis:lines');
    await set('chart:yAxis:max', '8');
    await click('chart:reverse');
    expect(now()).toMatchObject({
      xAxis: { min: -5, step: 5, noLines: true },
      yAxis: { max: 8 },
      reverse: true,
    });
    await set('chart:xAxis:max', '-6');
    expect(problem()).toBe(1);
    expect(field('chart:xAxis:names')).toBeNull();
  });

  it('has cells for the places and for the values of each series', async () => {
    const { field, set, now, id, doc } = openChart();
    await set('chart:range', 'B1:B4, C1:C4, A1:A4');
    expect(now().series).toHaveLength(2);
    expect(field('chart:places:0').value).toContain('B2:B4');
    expect(field('chart:cells:0').value).toContain('C2:C4');
    await set('chart:places:0', 'C2:C4');
    expect(now().series![0].categories).toEqual({ sheetId: id, top: 1, left: 2, bottom: 3, right: 2 });
    expect(chartData(doc, now())!.series[0].x).toEqual([4, null, -2]);
  });

  it('has lines, marks and an axis for each series', async () => {
    const { field, set, now } = openChart({ source: undefined, data: DATA });
    expect(field('chart:line:0:dash').value).toBe('none');
    expect(field('chart:type:0')).toBeNull();
    await set('chart:line:0:dash', 'solid');
    expect(now().lines).toEqual([{ dash: 'solid' }]);
    await set('chart:line:0:dash', 'none');
    expect(now()).not.toHaveProperty('lines');
    await set('chart:axis:1', 'right');
    expect(now().secondAxis).toEqual([1]);
  });

  it('has data that can be typed, the places first', async () => {
    const { field, set, now } = openChart({ source: undefined, data: DATA });
    expect(field('chart:data').value.split('\n')[1]).toBe('2\t30\t');
    await set('chart:data', '\tA\n1.5\t3\n2.5\t4');
    const { doc } = setup();
    expect(chartData(doc, now())!.series).toEqual([{ name: 'A', x: [1.5, 2.5], values: [3, 4] }]);
  });
});
