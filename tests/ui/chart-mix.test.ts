// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Charts with series of several types, a second value axis, or cells in
 * several places: how they are drawn, kept in `.rsf`, set in the object list,
 * and what becomes of them when their cells move or go.
 */
import { describe, expect, it } from 'vitest';
import { copyObjects, pasteObjects } from '../../src/core/workbook/object-clipboard';
import { RsfDocument } from '../../src/core/workbook/rsf-document';
import {
  chartData,
  type ChartData,
  type ChartSeries,
  type ChartSource,
  type ChartSpec,
  chartSpecValid,
} from '../../src/core/workbook/sheet-charts';
import { buildChartSvg } from '../../src/ui/chart-view';
import { ObjectsPanel } from '../../src/ui/objects-panel';
import { rsfFromTree, rsfTree } from '../rsf-single-sheet';
import { chartObject, setup } from '../sheet-charts';

const DATA: ChartData = {
  categories: ['Jan', 'Feb', 'Mar'],
  series: [
    { name: 'Sales', values: [100, 200, 150] },
    { name: 'Cost', values: [50, 80, 70] },
    { name: 'Rate', values: [0.5, 0.4, 0.45] },
  ],
};
const [SALES, COST, RATE] = ['#2a78d6', '#eb6834', '#1baf7a'];

const draw = (spec: Partial<ChartSpec>, data = DATA): SVGElement =>
  buildChartSvg({ type: 'bar', data, ...spec }, data, 420, 300, 1, {
    series: (n) => `Series ${n}`,
    noData: 'Nothing',
  });
const markOf = (svg: SVGElement, tip: string): Element => svg.querySelector(`[data-tooltip="${tip}"]`)!;
const number = (own: Element, name: string): number => Number(own.getAttribute(name));
const textAt = (svg: SVGElement, text: string): Element[] =>
  [...svg.querySelectorAll('text')].filter((own) => own.textContent === text);
/** Where the first point of a bar is across the plot. */
const leftOf = (svg: SVGElement, tip: string): number =>
  Number(/^M([\d.]+),/.exec(markOf(svg, tip).getAttribute('d')!)![1]);

describe('charts of several types', () => {
  it('draw areas behind bars and lines before them', () => {
    const svg = draw({ seriesTypes: [null, 'area', 'line'] });
    const at = (color: string): number =>
      [...svg.querySelectorAll('path')].findIndex((own) =>
        [own.getAttribute('fill'), own.getAttribute('stroke')].includes(color),
      );
    expect(at(COST)).toBeLessThan(at(SALES));
    expect(at(SALES)).toBeLessThan(at(RATE));
    // With bars, the areas are in the middle of each category's band.
    expect(number(markOf(svg, 'Cost: Jan = 50'), 'cx')).toBeCloseTo(number(textAt(svg, 'Jan')[0], 'x'));
  });

  it('puts some of the series by an axis at the right, with its own values and title', () => {
    const svg = draw({ seriesTypes: [null, null, 'line'], secondAxis: [2], yTitle: 'Yen', y2Title: 'Share' });
    const [zero, other] = textAt(svg, '0');
    expect(number(other, 'x')).toBeGreaterThan(number(zero, 'x'));
    expect(number(other, 'y')).toBeCloseTo(number(zero, 'y'));
    // Half of a unit is as high as the axis goes, where 200 is by the other one.
    const top = number(textAt(svg, '0.5')[0], 'y');
    expect(number(textAt(svg, '200')[0], 'y')).toBeCloseTo(top);
    expect(number(markOf(svg, 'Rate: Jan = 0.5'), 'cy')).toBeCloseTo(top - 3.5);
    const turned = [...svg.querySelectorAll('text[transform]')].map((own) => own.textContent);
    expect(turned).toEqual(['Yen', 'Share']);
    // The lines across are those of the first axis.
    expect(svg.querySelectorAll('line')).toHaveLength(5);
  });

  it('has bars of both axes beside each other', () => {
    const svg = draw({ secondAxis: [2] });
    const at = ['Sales: Jan = 100', 'Cost: Jan = 50', 'Rate: Jan = 0.5'].map((tip) => leftOf(svg, tip));
    expect(at[1]).toBeGreaterThan(at[0] + 2);
    expect(at[2]).toBeGreaterThan(at[1] + 2);
  });

  it('stacks the series of its own type only, one stack for each axis', () => {
    const svg = draw({ stacked: 'sum', seriesTypes: [null, null, 'line'] });
    expect(leftOf(svg, 'Cost: Jan = 50')).toBeCloseTo(leftOf(svg, 'Sales: Jan = 100'));
    expect(textAt(svg, '300')).toHaveLength(1);
    const two = draw({ stacked: 'sum', secondAxis: [2] });
    expect(leftOf(two, 'Rate: Jan = 0.5')).toBeGreaterThan(leftOf(two, 'Sales: Jan = 100') + 2);
  });

  it('shows 1 as all of it beside shares', () => {
    const svg = draw({ stacked: 'percent', seriesTypes: [null, null, 'line'] });
    const [zero, all] = ['0%', '100%'].map((text) => number(textAt(svg, text)[0], 'y'));
    expect(number(markOf(svg, 'Rate: Jan = 0.5'), 'cy')).toBeCloseTo((zero + all) / 2 - 3.5);
  });

  it('has one axis when all series would go by the second', () => {
    const texts = (own: Partial<ChartSpec>) => draw(own).textContent;
    expect(texts({ secondAxis: [0, 1, 2], y2Title: 'No' })).toBe(texts({}));
  });
});

const strip = (sheetId: string, col: number, top = 1, bottom = 3): ChartSource => ({
  sheetId,
  top,
  bottom,
  left: col,
  right: col,
});
/** The two series of the test sheet, each with its own cells. */
const seriesOf = (id: string): ChartSeries[] =>
  [1, 2].map((col) => ({ name: strip(id, col, 0, 0), categories: strip(id, 0), values: strip(id, col) }));

describe('charts with cells of each series', () => {
  it('show them as one range would, the shorter ones with gaps', () => {
    const { doc } = setup();
    const id = doc.activeSheetId;
    const whole = chartData(doc, {
      type: 'bar',
      source: { sheetId: id, top: 0, left: 0, bottom: 3, right: 2 },
    });
    expect(chartData(doc, { type: 'bar', series: seriesOf(id) })).toEqual(whole);
    const mixed: ChartSeries[] = [
      { name: strip(id, 0, 1, 3), values: strip(id, 1, 1, 2) },
      { values: [1, null, 3] },
    ];
    expect(chartData(doc, { type: 'line', series: mixed })).toEqual({
      categories: ['1', '2', '3'],
      series: [
        { name: 'Jan Feb Mar', values: [10, 20, null] },
        { name: null, values: [1, null, 3] },
      ],
    });
  });

  it('keep the values for other releases beside them in .rsf, as they are when it is saved', () => {
    const { doc } = setup();
    const id = doc.activeSheetId;
    const mix: Partial<ChartSpec> = { seriesTypes: [null, 'line'], secondAxis: [1], y2Title: 'Rate' };
    const own = chartObject({
      type: 'bar',
      series: [...seriesOf(id), { name: 'Own', values: [1, null] }],
      ...mix,
    });
    doc.setObjectsOn(undefined, [own]);
    doc.setCell(1, 1, '11');
    const { chart } = rsfTree(doc.toBytes()).sheets[0].objects[0];
    const data = chartData(doc, own.chart!);
    expect(chart).toEqual({
      type: 'bar',
      series: [
        ...['B', 'C'].map((col) => ({
          name: { sheet: id, range: `${col}1:${col}1` },
          categories: { sheet: id, range: 'A2:A4' },
          values: { sheet: id, range: `${col}2:${col}4` },
        })),
        { name: 'Own', values: [1, null] },
      ],
      data: { ...data, series: expect.any(Array) },
      ...mix,
    });
    expect(chart.data.series[0].values).toEqual([11, 22, 5]);
    const back = RsfDocument.fromBytes(doc.toBytes(), 't.rsf');
    expect(back.ok && back.doc.objects).toEqual([{ ...own, chart: { ...own.chart!, data } }]);
    // Another release has the values, and nothing it does not know.
    const older = { ...chart, series: undefined };
    expect(chartSpecValid(JSON.parse(JSON.stringify(older)))).toBe(true);
  });

  it('are refused when a range is not in the file, or not a part of one row or column', () => {
    const good = { values: { sheet: 's1', range: 'A1:A3' } };
    const read = (chart: object): string => {
      const file = rsfFromTree({
        format: 'refrain-sheet',
        version: 1,
        sheets: [
          {
            id: 's1',
            name: 'Sheet1',
            rows: 3,
            cols: 3,
            cells: [['a']],
            objects: [
              { id: 'o1', name: 'C', kind: 'chart', at: 'A1', dx: 0, dy: 0, width: 10, height: 10, chart },
            ],
          },
        ],
      });
      const result = RsfDocument.fromBytes(file, 't.rsf');
      return result.ok ? 'ok' : result.error;
    };
    const data = { categories: ['1'], series: [{ values: [1] }] };
    expect(read({ type: 'bar', data, series: [good] })).toBe('ok');
    for (const own of [
      { series: [good] },
      { data, series: 'A1:A3' },
      { data, series: [{}] },
      { data, series: [{ values: { sheet: 's2', range: 'A1:A3' } }] },
      { data, series: [{ values: { sheet: 's1', range: 'A1:A4' } }] },
      { data, series: [{ values: { sheet: 's1', range: 'A1:B3' } }] },
      { data, series: [{ values: ['1'] }] },
      { data, series: [{ ...good, name: 1 }] },
      { data, series: [{ ...good, categories: [1] }] },
      { data, source: { sheet: 's1', range: 'A1:C3' }, series: [good] },
      { data, seriesTypes: ['pie'] },
      { data, seriesTypes: 'line' },
      { data, secondAxis: [1, 0] },
      { data, secondAxis: [-1] },
      { data, y2Title: 1 },
    ]) {
      expect(read({ type: 'bar', ...own })).toBe('bad-shape');
    }
  });

  it('follow their cells, and keep the data when one of their worksheets goes', async () => {
    const { doc, tab, state, commands, confirmDeleteSheet } = setup();
    const data = doc.activeSheetId;
    const other = state.addSheet(tab, 'Charts')!;
    doc.setCell(0, 0, '5');
    const series = [...seriesOf(data), { values: strip(other.id, 0, 0, 0) }];
    doc.setObjectsOn(other.id, [chartObject({ type: 'bar', series })]);
    const on = () => doc.sheetById(other.id)!.objects[0].chart!;
    state.setActiveSheet(tab, data);
    expect(state.insertRows(tab, 2, 1)).toBe(true);
    expect(on().series!.map(({ values }) => (values as ChartSource).bottom)).toEqual([4, 4, 0]);
    state.undo(tab);
    expect(on().series).toEqual(series);
    const shown = chartData(doc, on());
    await commands.run('worksheet.delete');
    expect(confirmDeleteSheet).toHaveBeenCalledWith('Sheet1', 0, 1);
    expect(on()).toEqual({ type: 'bar', data: shown });
    state.undo(tab);
    expect(on()).toEqual({ type: 'bar', series });
  });

  it('are pasted with their cells into the same file, and with the data into another', () => {
    const { doc } = setup();
    const id = doc.activeSheetId;
    const chart: ChartSpec = { type: 'bar', series: seriesOf(id) };
    doc.setObjectsOn(undefined, [chartObject(chart)]);
    const clip = copyObjects(doc, id, doc.objects);
    const pastedInto = (book: RsfDocument) =>
      pasteObjects(clip, {
        book,
        sheetId: book.activeSheetId,
        rowCount: 8,
        columnCount: 5,
        objects: [],
        images: book.images,
        gridSheet: (sheetId) => book.sheetById(sheetId),
      })[0].chart;
    expect(pastedInto(doc)).toEqual(chart);
    expect(pastedInto(RsfDocument.empty('o.rsf', 8, 5))).toEqual({
      type: 'bar',
      data: chartData(doc, chart),
    });
  });
});

describe('the settings of such charts in the object list', () => {
  function open(chart: (id: string) => ChartSpec) {
    const app = setup();
    const { state, commands, grid, tab, doc } = app;
    doc.setObjectsOn(undefined, [chartObject(chart(doc.activeSheetId))]);
    const panel = new ObjectsPanel(state, commands, grid);
    document.body.append(panel.element);
    state.subscribe(() => panel.render());
    panel.open();
    state.objectSelection.select(tab, ['c1']);
    const field = (key: string) =>
      panel.element.querySelector<HTMLInputElement>(`[data-focus-key="${key}"]`)!;
    const set = async (key: string, value: string) => {
      field(key).value = value;
      field(key).dispatchEvent(new Event('change'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    const problem = () =>
      [...panel.element.querySelectorAll<HTMLElement>('.dialog-error')].filter((own) => !own.hidden).length;
    return { ...app, id: doc.activeSheetId, field, set, problem, now: () => doc.objects[0].chart! };
  }

  it('take several ranges, and say when they do not go together', async () => {
    const { id, field, set, problem, now } = open((sheetId) => ({
      type: 'bar',
      source: { sheetId, top: 0, left: 0, bottom: 3, right: 2 },
      seriesInRows: true,
    }));
    await set('chart:range', 'A1:A4,C1:C4');
    expect(now()).toEqual({ type: 'bar', series: seriesOf(id).slice(1) });
    expect(field('chart:range').value).toBe('A1:A4,C1:C4');
    expect(problem()).toBe(0);
    await set('chart:range', 'A1:A4,C1:D2');
    expect(problem()).toBe(1);
    expect(field('chart:range').getAttribute('aria-invalid')).toBe('true');
    expect(now()).toEqual({ type: 'bar', series: seriesOf(id).slice(1) });
    await set('chart:range', 'A1:C4');
    expect(now()).toEqual({ type: 'bar', source: { sheetId: id, top: 0, left: 0, bottom: 3, right: 2 } });
  });

  it('change the cells of one series', async () => {
    const { id, field, set, problem, now } = open((sheetId) => ({
      type: 'line',
      series: [{ values: strip(sheetId, 1) }, { values: strip(sheetId, 2, 2, 3) }],
    }));
    // They are not one block, which the field for all of them says.
    expect(field('chart:range').value).toBe('');
    expect(field('chart:cells:1').value).toBe('C3:C4');
    await set('chart:cells:1', 'B1:C2');
    expect(problem()).toBe(1);
    await set('chart:cells:1', 'C2:C4');
    expect(now().series).toEqual([{ values: strip(id, 1) }, { values: strip(id, 2) }]);
    expect(field('chart:range').value).toBe('B2:C4');
  });

  it('set the type and the axis of one series, and leave one on the left', async () => {
    const { field, set, now } = open((sheetId) => ({
      type: 'bar',
      source: { sheetId, top: 0, left: 0, bottom: 3, right: 2 },
    }));
    expect(field('chart:y2Title')).toBeNull();
    await set('chart:type:1', 'line');
    await set('chart:axis:1', 'right');
    await set('chart:y2Title', 'Rate');
    expect(now()).toMatchObject({
      type: 'bar',
      seriesTypes: [null, 'line'],
      secondAxis: [1],
      y2Title: 'Rate',
    });
    expect([0, 1].map((i) => field(`chart:axis:${i}`).disabled)).toEqual([true, false]);
    // Without a series of its own type, the chart is of the type of the others.
    await set('chart:type:0', 'line');
    expect(now()).toMatchObject({ type: 'line' });
    expect(now().seriesTypes).toBeUndefined();
    await set('chart:axis:1', 'left');
    expect(now().secondAxis).toBeUndefined();
    await set('chart:type', 'pie');
    expect(field('chart:type:0')).toBeNull();
  });
});
