// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * What is set for the axes of a chart and the labels at its values: how they
 * are drawn, kept in `.rsf`, and set in the object list.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../src/app/i18n';
import type { NumberFormat } from '../../../src/core/workbook/cell/style';
import type { ChartAxis } from '../../../src/core/workbook/chart/axes';
import { RsfDocument } from '../../../src/core/rsf/document';
import { chartData } from '../../../src/core/workbook/chart/data';
import type { ChartData, ChartSpec } from '../../../src/core/workbook/sheet/charts';
import { axisLines, endsOf } from '../../../src/ui/chart/scale';
import { buildChartSvg } from '../../../src/ui/chart/view';
import { shimDialogElement } from '../../support/dialog-shim';
import { rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';
import { chartObject, openSettings, setup } from '../../support/sheet-charts';

const YEN: NumberFormat = { kind: 'currency', decimals: 0, thousands: true, currencySymbol: '¥' };
const PERCENT: NumberFormat = { kind: 'percent', decimals: 0, thousands: false };
const DAY: NumberFormat = { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy-mm-dd' };
const MONTH: NumberFormat = { ...DAY, dateFormat: 'yyyy/mm' };

describe('the ends of a value axis', () => {
  it('are a bit beyond the values, and at zero unless these are all far from it', () => {
    expect(endsOf([10, 100], false)).toEqual([0, 104.5]);
    expect(endsOf([-50, 50], false)).toEqual([-55, 55]);
    expect(endsOf([-100, -10], false)).toEqual([-104.5, 0]);
    expect(endsOf([95, 100], false)).toEqual([92.5, 100.25]);
    expect(endsOf([-100, -95], false)).toEqual([-100.25, -92.5]);
    expect(endsOf([95, 100], true)).toEqual([0, 100.25]);
  });

  it('are there for one value, and for none', () => {
    expect(endsOf([5], false)).toEqual([0, 5.25]);
    expect(endsOf([0], false)).toEqual([0, 0]);
    expect(endsOf([], false)).toEqual([0, 1]);
  });
});

describe('the lines of a value axis', () => {
  const lines = (low: number, high: number, axis: ChartAxis = {}) => axisLines([low, high], axis, 5, String);

  it('are at round values, from one to one, when nothing is set', () => {
    expect(lines(0, 45)).toEqual({ from: 0, to: 50, lines: [0, 10, 20, 30, 40, 50] });
    expect(lines(-3, 5).lines).toEqual([-4, -2, 0, 2, 4, 6]);
  });

  it('begin and end where that is set, and count from the lowest', () => {
    expect(lines(0, 45, { min: 15, max: 50 })).toEqual({ from: 15, to: 50, lines: [15, 25, 35, 45] });
    expect(lines(0, 45, { max: 20 })).toMatchObject({ from: 0, to: 20 });
    expect(lines(0, 45, { min: 5, step: 20 })).toEqual({ from: 5, to: 45, lines: [5, 25, 45] });
  });

  it('have something to show when a limit is past all values', () => {
    expect(lines(0, 45, { min: 100, step: 10 })).toMatchObject({ from: 100, to: 110 });
    expect(lines(10, 45, { max: -10 })).toMatchObject({ from: -11, to: -10 });
  });

  it('divide it in so many parts at most', () => {
    const divided = (most: number, parts: number): number[] => axisLines([0, most], {}, parts, String).lines;
    expect(divided(15.75, 10)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16]);
    expect(divided(104.5, 10)).toEqual([0, 20, 40, 60, 80, 100, 120]);
    expect(divided(104.5, 2)).toEqual([0, 100, 200]);
  });

  it('are not of a step that would be too many of them', () => {
    expect(lines(0, 45, { step: 0.01 }).lines).toHaveLength(6);
  });

  it('are never two of the same name, unless their step is set', () => {
    const whole = (value: number): string => value.toFixed(0);
    expect(axisLines([0, 2], {}, 5, whole).lines).toEqual([0, 1, 2]);
    expect(axisLines([0, 2], { step: 0.5 }, 5, whole).lines).toHaveLength(5);
  });
});

const DATA: ChartData = {
  categories: ['Jan', 'Feb', 'Mar'],
  series: [
    { name: 'Sales', values: [1000, 2000, 1500], format: YEN },
    { name: 'Cost', values: [500, 800, 700], format: YEN },
    { name: 'Rate', values: [0.5, 0.4, 0.45], format: PERCENT },
  ],
};
const draw = (spec: Partial<ChartSpec>, data = DATA): SVGElement =>
  buildChartSvg({ type: 'bar', data, ...spec }, data, 480, 300, 1, {
    series: (n) => `Series ${n}`,
    noData: 'Nothing',
    trend: (kind, name) => `${kind} ${name}`,
    unit: String,
    note: (text, note) => `${text} (${note})`,
  });
const textsOf = (svg: SVGElement): string[] =>
  [...svg.querySelectorAll('text')].map((own) => own.textContent!);
const markOf = (svg: SVGElement, tip: string): Element => svg.querySelector(`[data-tooltip="${tip}"]`)!;

describe('the axes of a chart', () => {
  it('write numbers as the cells do, until a format is set', () => {
    const mix: Partial<ChartSpec> = { seriesTypes: [null, null, 'line'], secondAxis: [2] };
    expect(textsOf(draw(mix))).toEqual(expect.arrayContaining(['¥0', '¥2,000', '0%', '50%']));
    const own = textsOf(draw({ ...mix, yAxis: { format: null }, y2Axis: { format: null } }));
    expect(own).toEqual(expect.arrayContaining(['0', '2,000', '0.5']));
    expect(own).not.toContain('¥2,000');
  });

  it('say the values as the cells write them', () => {
    expect(markOf(draw({}), 'Sales: Jan = ¥1,000')).not.toBeNull();
    expect(markOf(draw({}), 'Rate: Jan = 50%')).not.toBeNull();
  });

  it('show no numbers, names or lines when these are off', () => {
    const svg = draw({ xAxis: { hidden: true }, yAxis: { hidden: true, noLines: true } });
    expect(textsOf(svg)).toEqual(['Sales', 'Cost', 'Rate']);
    // Only the line the bars stand on is left.
    expect(svg.querySelectorAll('line')).toHaveLength(1);
  });

  it('cut off what is past their limits, and leave out marks there', () => {
    const svg = draw({ type: 'line', yAxis: { min: 600, max: 1600 } });
    expect(markOf(svg, 'Sales: Jan = ¥1,000')).not.toBeNull();
    expect(markOf(svg, 'Sales: Feb = ¥2,000')).toBeNull();
    expect(markOf(svg, 'Cost: Jan = ¥500')).toBeNull();
    // The lines go on to the edge, in a part of the picture that ends there.
    const part = svg.querySelector('svg')!;
    expect(part.getAttribute('overflow')).toBe('hidden');
    expect(part.querySelectorAll('path').length).toBeGreaterThan(0);
  });

  it('let a bar begin at the lowest value', () => {
    const bottomOf = (svg: SVGElement, tip: string): number =>
      Number(/^M[\d.]+,([\d.]+)/.exec(markOf(svg, tip).getAttribute('d')!)![1]);
    const svg = draw({ yAxis: { min: 600 } });
    expect(bottomOf(svg, 'Sales: Jan = ¥1,000')).toBeCloseTo(bottomOf(svg, 'Cost: Feb = ¥800'));
    expect(markOf(svg, 'Cost: Jan = ¥500')).toBeNull();
  });
});

describe('the labels of a chart', () => {
  it('are at the series and say the parts that are set', () => {
    const texts = textsOf(
      draw({ dataLabels: true, labels: { series: [1], parts: ['category', 'value'], format: null } }),
    );
    expect(texts.filter((text) => /800|2,000|45/.test(text))).toEqual(
      expect.arrayContaining([expect.stringMatching(/^Feb.*800$/)]),
    );
    expect(texts.some((text) => /Feb.*2,000/.test(text))).toBe(false);
  });

  it('say the name and the share of slices', () => {
    const svg = draw({
      type: 'pie',
      dataLabels: true,
      labels: { parts: ['category', 'percent'] },
      legend: 'none',
    });
    expect(textsOf(svg)).toEqual(['Jan', '22.2%', 'Feb', '44.4%', 'Mar', '33.3%']);
  });

  it('say the value where all that is set is a share, which a chart with axes has none of', () => {
    const texts = textsOf(draw({ dataLabels: true, labels: { series: [0], parts: ['percent'] } }));
    expect(texts).toEqual(expect.arrayContaining(['¥1,000', '¥2,000', '¥1,500']));
  });
});

describe('dates beside the numbers of a chart', () => {
  it('are the names of its categories, as their cells or the axis write them', () => {
    const { doc } = setup();
    const source = { sheetId: doc.activeSheetId, top: 1, left: 0, bottom: 2, right: 1 };
    const first = 46023; // 2026-01-01
    [first, first + 31].forEach((day, i) => {
      doc.setCell(1 + i, 0, String(day));
      doc.sheets[0].setStyle(1 + i, 0, { numberFormat: DAY });
      doc.setCell(1 + i, 1, String(5 + i));
    });
    const shown = chartData(doc, { type: 'line', source })!;
    expect(shown.categories).toEqual(['2026-01-01', '2026-02-01']);
    expect(shown.series.map(({ values }) => values)).toEqual([[5, 6]]);
    const own: ChartSpec = { type: 'line', source, xAxis: { format: MONTH } };
    expect(chartData(doc, own)!.categories).toEqual(['2026/01', '2026/02']);
    // Two columns of dates are two series.
    [0, 1].forEach((i) => doc.sheets[0].setStyle(1 + i, 1, { numberFormat: DAY }));
    expect(chartData(doc, { type: 'line', source })!.series).toHaveLength(2);
  });
});

const ALL: Partial<ChartSpec> = {
  dataLabels: true,
  labels: { series: [0, 1], parts: ['series', 'value'], format: YEN },
  xAxis: { format: MONTH, hidden: true },
  yAxis: { min: -5, max: 100, step: 12.5, format: null, noLines: true },
  y2Axis: { hidden: true, format: { ...PERCENT, code: '0.00%' } },
};

describe('the axes and labels of a chart in .rsf', () => {
  it('are kept as they are', () => {
    const { doc } = setup();
    const data: ChartData = { ...DATA, series: DATA.series.slice(0, 2) };
    const own = chartObject({ type: 'bar', data, ...ALL });
    doc.setObjectsOn(undefined, [own]);
    const { chart } = rsfTree(doc.toBytes()).sheets[0].objects[0];
    expect(chart).toMatchObject({ yAxis: { min: -5, max: 100, step: 12.5, format: null, noLines: true } });
    const back = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    expect(back.ok && back.doc.objects).toEqual([own]);
  });

  it('are refused when they cannot be', () => {
    const read = (own: object): string => {
      const data = { categories: ['1'], series: [{ values: [1] }] };
      const place = { at: 'A1', dx: 0, dy: 0, width: 10, height: 10 };
      const chart = { type: 'bar', data, ...own };
      const file = rsfFromTree({
        format: 'refrain-sheet',
        version: 1,
        sheets: [
          {
            id: 's1',
            name: 'Sheet1',
            rows: 1,
            cols: 1,
            cells: [['1']],
            objects: [{ id: 'o1', name: 'C', kind: 'chart', ...place, chart }],
          },
        ],
      });
      const result = RsfDocument.fromBytes(file, 't.rsf');
      return result.ok ? 'ok' : result.error;
    };
    expect(read({ yAxis: { min: 1, max: 2, step: 3 }, labels: { series: [3] } })).toBe('ok');
    // Limits say nothing for categories, but may for a type that comes later.
    expect(read({ xAxis: { min: 1, noLines: true } })).toBe('ok');
    for (const own of [
      { yAxis: 1 },
      { yAxis: null },
      { yAxis: { min: '1' } },
      { yAxis: { min: 2, max: 2 } },
      { y2Axis: { step: 0 } },
      { yAxis: { hidden: false } },
      { yAxis: { noLines: 1 } },
      { yAxis: { format: 'yen' } },
      { yAxis: { format: { kind: 'other', decimals: 0, thousands: false } } },
      { xAxis: { hidden: 1 } },
      { labels: [] },
      { labels: { series: [] } },
      { labels: { series: [1, 0] } },
      { labels: { series: [50] } },
      { labels: { parts: [] } },
      { labels: { parts: ['value', 'series'] } },
      { labels: { parts: ['name'] } },
      { labels: { format: 1 } },
      { data: { categories: ['1'], series: [{ values: [1], format: 'yen' }] } },
    ]) {
      expect([own, read(own)]).toEqual([own, 'bad-shape']);
    }
  });
});

describe('the axes and labels of a chart in the object list', () => {
  beforeEach(shimDialogElement);
  afterEach(() => {
    document.body.textContent = '';
  });
  const openChart = (own: Partial<ChartSpec> = {}) =>
    openSettings((sheetId) => ({
      type: 'bar',
      source: { sheetId, top: 0, left: 0, bottom: 3, right: 2 },
      ...own,
    }));

  it('set the limits and the step, and say what cannot be', async () => {
    const { field, set, problem, now, state, tab } = openChart();
    expect(field('chart:yAxis:min').placeholder).toBe(t('panel.objects.chart.auto'));
    await set('chart:yAxis:min', '5');
    await set('chart:yAxis:max', '25');
    await set('chart:yAxis:step', '2.5');
    expect(now().yAxis).toEqual({ min: 5, max: 25, step: 2.5 });
    for (const [key, value] of [
      ['min', '25'],
      ['max', '1'],
      ['step', '0'],
    ]) {
      const was = field(`chart:yAxis:${key}`).value;
      await set(`chart:yAxis:${key}`, value);
      expect(problem()).toBe(1);
      expect(field(`chart:yAxis:${key}`).getAttribute('aria-invalid')).toBe('true');
      await set(`chart:yAxis:${key}`, was);
      expect(problem()).toBe(0);
    }
    expect(now().yAxis).toEqual({ min: 5, max: 25, step: 2.5 });
    for (const key of ['min', 'max', 'step']) await set(`chart:yAxis:${key}`, '');
    expect(now()).not.toHaveProperty('yAxis');
    state.undo(tab);
    expect(now().yAxis).toEqual({ step: 2.5 });
  });

  it('take the limits of shares in percent', async () => {
    const { field, set, now } = openChart({ stacked: 'percent', yAxis: { max: 0.55 } });
    expect(field('chart:yAxis:max').value).toBe('55');
    await set('chart:yAxis:min', '7');
    expect(now().yAxis!.min).toBeCloseTo(0.07);
  });

  it('show and hide the names, numbers and lines', async () => {
    const { field, click, now } = openChart({ secondAxis: [1] });
    expect(field('chart:y2Axis:lines')).toBeNull();
    const keys = ['xAxis:names', 'yAxis:numbers', 'yAxis:lines', 'y2Axis:numbers'];
    for (const key of keys) await click(`chart:${key}`);
    expect(now()).toMatchObject({
      xAxis: { hidden: true },
      yAxis: { hidden: true, noLines: true },
      y2Axis: { hidden: true },
    });
    for (const key of keys) await click(`chart:${key}`);
    expect(Object.keys(now()).sort()).toEqual(['secondAxis', 'source', 'type']);
  });

  it('choose the number format of an axis, and go back to that of the cells', async () => {
    const { field, now } = openChart();
    const button = () => field('chart:yAxis:format');
    const press = async (label: string): Promise<void> => {
      button().click();
      const popover = document.querySelector<HTMLElement>('.number-format-popover')!;
      const kind = popover.querySelector<HTMLSelectElement>('#format-number-kind')!;
      kind.value = 'percent';
      kind.dispatchEvent(new Event('change'));
      [...popover.querySelectorAll('button')].find((own) => own.textContent === label)!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    expect(button().textContent).toBe(t('panel.objects.chart.format.cells'));
    await press(t('dialog.numberFormat.apply'));
    expect(now().yAxis!.format).toMatchObject({ kind: 'percent' });
    // The button shows the first value in that format.
    await vi.waitFor(() => expect(button().textContent).toMatch(/^1,?000(\.0+)?%$/));
    await press(t('dialog.numberFormat.clear'));
    expect(now()).not.toHaveProperty('yAxis');
  });

  it('say what the labels are, and at which series', async () => {
    const { field, click, now } = openChart();
    expect(field('chart:labels:parts:value')).toBeNull();
    await click('chart:dataLabels');
    // One part and one series always stay; bars have no shares.
    expect(field('chart:labels:parts:value').disabled).toBe(true);
    expect(field('chart:labels:parts:percent')).toBeNull();
    await click('chart:labels:parts:category');
    await click('chart:labels:series:0');
    expect(field('chart:labels:series:1').disabled).toBe(true);
    expect(now()).toMatchObject({
      dataLabels: true,
      labels: { parts: ['category', 'value'], series: [1] },
    });
    await click('chart:labels:parts:category');
    await click('chart:labels:series:0');
    expect(now()).not.toHaveProperty('labels');
  });

  it('has shares for the labels of slices', async () => {
    const { field, click, now } = openChart({ type: 'pie', dataLabels: true });
    expect(field('chart:labels:format').textContent).toBe('12.5%');
    await click('chart:labels:parts:value');
    await click('chart:labels:parts:percent');
    expect(now().labels).toEqual({ parts: ['value'] });
    expect(field('chart:labels:format').textContent).toBe(t('panel.objects.chart.format.cells'));
    expect(field('chart:yAxis:min')).toBeNull();
  });
});

describe('the number formats of the data a chart keeps', () => {
  it('stay when the data is edited, and go into the cells of a new sheet', () => {
    const { doc, commands, tab } = setup();
    doc.setObjectsOn(undefined, [chartObject({ type: 'bar', data: DATA })]);
    const kept = () => doc.objects[0].chart!.data!;
    expect(
      commands.objectActions.setChartData(tab, 'c1', [
        ['', 'Sales', 'Cost'],
        ['Apr', '3000', '900'],
      ]),
    ).toBe(true);
    expect(kept().series).toEqual([
      { name: 'Sales', values: [3000], format: YEN },
      { name: 'Cost', values: [900], format: YEN },
    ]);
    const shown = kept();
    const chartSheet = doc.activeSheetId;
    expect(commands.objectActions.chartDataToSheet(tab, 'c1')).not.toBeNull();
    expect(doc.getStyle(1, 1)).toEqual({ numberFormat: YEN });
    expect(doc.getStyle(0, 1)).toBeNull();
    expect(chartData(doc, doc.sheetById(chartSheet)!.objects[0].chart!)).toEqual(shown);
  });
});
