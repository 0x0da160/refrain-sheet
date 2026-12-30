// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * How the lines of a chart look, and what a chart shows without the cells in
 * hidden rows and columns: drawn, kept in `.rsf`, and set in the object list.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hideLines, showLines } from '../../../src/app/state/hidden-lines';
import { type ChartLine, linesValid, linesFor, MARKERS } from '../../../src/core/workbook/chart/lines';
import { setFilteredRows, type SheetFilter } from '../../../src/core/workbook/filter';
import { RsfDocument } from '../../../src/core/rsf/document';
import { chartData } from '../../../src/core/workbook/chart/data';
import {
  type ChartData,
  type ChartSource,
  type ChartSpec,
  withKeptData,
} from '../../../src/core/workbook/sheet/charts';
import { pathThrough } from '../../../src/ui/chart/marks';
import { buildChartSvg } from '../../../src/ui/chart/view';
import { shimDialogElement } from '../../support/dialog-shim';
import { rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';
import { chartObject, openSettings, setup } from '../../support/sheet-charts';

const DATA: ChartData = {
  categories: ['Jan', 'Feb', 'Mar', 'Apr'],
  series: [
    { name: 'Sales', values: [10, 20, null, 15] },
    { name: 'Cost', values: [5, 8, 7, 6] },
  ],
};
const draw = (spec: Partial<ChartSpec>, data = DATA): SVGElement =>
  buildChartSvg({ type: 'line', data, ...spec }, data, 480, 300, 1, {
    series: (n) => `Series ${n}`,
    noData: 'Nothing',
    trend: (kind, name) => `${kind} ${name}`,
    unit: String,
    note: (text, note) => `${text} (${note})`,
  });
const markOf = (svg: SVGElement, tip: string): Element | null => svg.querySelector(`[data-tooltip="${tip}"]`);
/** The paths of the lines in the plot, one for each series that is drawn (not the pieces in the legend). */
const pathsOf = (svg: SVGElement): Element[] =>
  [...svg.querySelectorAll('path[fill="none"]:not([transform])')].filter(
    (own) => !own.getAttribute('d')!.includes('H'),
  );
const textsOf = (svg: SVGElement): string[] =>
  [...svg.querySelectorAll('text')].map((own) => own.textContent!);

describe('a line of a chart', () => {
  it('is straight, with circles, unless something is set', () => {
    const svg = draw({});
    const [path] = pathsOf(svg);
    expect(path.getAttribute('stroke-width')).toBe('2');
    expect(path.getAttribute('stroke-dasharray')).toBeNull();
    // The gap of the missing value: two pieces.
    expect(path.getAttribute('d')!.match(/M/g)).toHaveLength(2);
    expect(path.getAttribute('d')).not.toContain('C');
    expect(markOf(svg, 'Sales: Jan = 10')!.tagName).toBe('circle');
  });

  it('has gaps, a width and a curve of its own', () => {
    const [own, other] = pathsOf(draw({ lines: [{ dash: 'dot', width: 3 }, { smooth: true }] }));
    expect(own.getAttribute('stroke-width')).toBe('4');
    expect(own.getAttribute('stroke-dasharray')).toBe('4 8');
    expect(other.getAttribute('d')).toContain('C');
  });

  it('goes through all points when it is a curve, and does not turn at its ends', () => {
    const d = pathThrough(
      [
        [0, 0],
        [6, 6],
        [12, 0],
      ],
      true,
    );
    expect(d).toBe('M0,0 C1,1 4,6 6,6 C8,6 11,1 12,0');
    expect(pathThrough([[1, 2]], true)).toBe('M1,2');
  });

  it('is not drawn, or has no marks, where that is set; the values are still said', () => {
    const svg = draw({ lines: [{ dash: 'none', marker: 'square' }, { marker: 'none' }] });
    expect(pathsOf(svg)).toHaveLength(1);
    expect(markOf(svg, 'Sales: Jan = 10')!.tagName).toBe('path');
    expect(markOf(svg, 'Cost: Jan = 5')!.getAttribute('fill')).toBe('transparent');
  });

  it('has a mark of each kind that is not like another', () => {
    const looks = MARKERS.map((marker) => {
      const look = marker === 'circle' ? {} : { marker };
      const node = markOf(draw({ lines: [look] }), 'Sales: Jan = 10')!;
      return [node.tagName, node.getAttribute('d')].join();
    });
    expect(new Set(looks).size).toBe(MARKERS.length);
  });

  it('is in the legend as it looks, and all others too', () => {
    const legendOf = (svg: SVGElement): string[] =>
      [...svg.children].filter((own) => !own.matches('svg, g')).map((own) => own.tagName);
    const swatches = (spec: Partial<ChartSpec>): number =>
      legendOf(draw(spec)).filter((name) => name === 'rect').length;
    // The card is one of them.
    expect(swatches({})).toBe(3);
    expect(swatches({ lines: [null, { dash: 'dash' }] })).toBe(1);
    expect(swatches({ type: 'bar', lines: [null, { dash: 'dash' }] })).toBe(3);
  });
});

describe('the settings of lines', () => {
  it('are what is not as usual', () => {
    expect(linesFor('line', [{ width: 1.5 }, { marker: undefined, dash: 'dash' }, null, {}])).toEqual([
      null,
      { dash: 'dash' },
    ]);
    expect(linesFor('line', [{}, null])).toBeUndefined();
  });

  it('have to be known', () => {
    const isValid = (line: unknown): boolean => linesValid([line as ChartLine], 5);
    expect([null, {}, { marker: 'x', dash: 'none', width: 20, smooth: true }].every(isValid)).toBe(true);
    for (const own of [1, [], { marker: 'circle' }, { dash: 'long' }, { width: 0 }, { smooth: false }]) {
      expect([own, isValid(own)]).toEqual([own, false]);
    }
    expect(linesValid([null, null], 1)).toBe(false);
  });
});

describe('a chart without the cells in hidden rows and columns', () => {
  const source = (sheetId: string, own: Partial<ChartSource> = {}): ChartSource => ({
    ...{ sheetId, top: 0, left: 0, bottom: 3, right: 2 },
    ...own,
  });
  const shown = (doc: RsfDocument, spec: Partial<ChartSpec>) => {
    const data = chartData(doc, { type: 'bar', shownOnly: true, ...spec })!;
    return [data.categories.join(), ...data.series.map((s) => (s.isHidden ? 'hidden' : s.values.join()))];
  };

  it('shows the rest, and all of them unless that is set', () => {
    const { state, tab, doc } = setup();
    const own = { source: source(doc.activeSheetId) };
    hideLines(state, tab, 'row', [{ from: 1, to: 1 }]);
    expect(shown(doc, own)).toEqual(['Feb,Mar', '20,5', ',-2']);
    expect(shown(doc, { ...own, shownOnly: undefined })).toEqual(['Jan,Feb,Mar', '10,20,5', '4,,-2']);
    hideLines(state, tab, 'col', [{ from: 2, to: 2 }]);
    expect(shown(doc, own)).toEqual(['Feb,Mar', '20,5', 'hidden']);
    showLines(state, tab, 'row', [{ from: 1, to: 1 }]);
    expect(shown(doc, own)).toEqual(['Jan,Feb,Mar', '10,20,5', 'hidden']);
    // Its series are in the rows: the last one is that of March.
    expect(shown(doc, { ...own, seriesInRows: true })).toEqual(['East', '10', '20', '5']);
  });

  it('does so for each series that has cells of its own', () => {
    const { state, tab, doc } = setup();
    const at = (left: number): ChartSource => source(doc.activeSheetId, { top: 1, left, right: left });
    const all = [{ categories: at(0), values: at(1) }, { values: at(2) }];
    hideLines(state, tab, 'row', [{ from: 2, to: 2 }]);
    hideLines(state, tab, 'col', [{ from: 0, to: 1 }]);
    // Names count in a hidden column too.
    expect(shown(doc, { series: all })).toEqual(['Jan,Mar', 'hidden', '4,-2']);
  });

  it('goes by the rows a filter hides, worked out when nobody has', () => {
    const { doc } = setup();
    const own = { source: source(doc.activeSheetId) };
    const filter: SheetFilter = {
      ...{ top: 0, left: 0, bottom: 3, right: 2, headerRow: true },
      columns: [{ col: 0, join: 'and', conditions: [], values: ['Jan', 'Mar'] }],
    };
    doc.setFilterState(filter);
    expect(shown(doc, own)[0]).toBe('Jan,Mar');
    setFilteredRows(filter, new Set([1, 2]));
    expect(shown(doc, own)[0]).toBe('Mar');
  });

  it('keeps what it shows when its worksheet goes', () => {
    const { state, tab, doc } = setup();
    const spec: ChartSpec = { type: 'bar', source: source(doc.activeSheetId), shownOnly: true };
    hideLines(state, tab, 'col', [{ from: 1, to: 1 }]);
    const kept = withKeptData(spec, chartData(doc, spec));
    expect(kept).not.toHaveProperty('shownOnly');
    expect(kept.data!.series[0]).toEqual({ name: 'East', values: [null, null, null] });
  });

  it('draws no mark, no room and no name for a hidden series, and the others as they were', () => {
    const data: ChartData = {
      ...DATA,
      series: [{ name: 'Gone', values: [null, null, null, null], isHidden: true }, ...DATA.series],
    };
    const spec: Partial<ChartSpec> = {
      type: 'bar',
      seriesTypes: [null, null, 'line'],
      secondAxis: [2],
      lines: [null, null, { marker: 'x' }],
      labels: { series: [2] },
      dataLabels: true,
    };
    const svg = draw(spec, data);
    expect(textsOf(svg)).not.toContain('Gone');
    const bar = markOf(svg, 'Sales: Jan = 10')!;
    // Its color is that of the second series, and it has the room of the only bar.
    expect(bar.getAttribute('fill')).toBe('#eb6834');
    const alone = draw(
      {
        ...spec,
        ...{ seriesTypes: [null, 'line'], secondAxis: [1], labels: { series: [1] } },
        ...{ lines: [null, { marker: 'x' }], colors: ['#eb6834', '#1baf7a'] },
      },
      DATA,
    );
    expect(svg.outerHTML).toBe(alone.outerHTML);
    // Labels that only a hidden series has are not those of the others.
    const none = draw({ dataLabels: true, labels: { series: [0] } }, data);
    expect(textsOf(none).filter((text) => text === '20')).toHaveLength(1);
  });

  it('is drawn again when rows are hidden', () => {
    const { state, tab, doc, grid } = setup();
    const chart: ChartSpec = { type: 'bar', source: source(doc.activeSheetId), shownOnly: true };
    doc.setObjectsOn(undefined, [chartObject(chart, { row: 5 })]);
    grid.refresh();
    const marks = (): number => grid.element.querySelectorAll('.sheet-chart [data-tooltip]').length;
    expect(marks()).toBe(5);
    hideLines(state, tab, 'row', [{ from: 1, to: 1 }]);
    expect(marks()).toBe(3);
    state.undo(tab);
    expect(marks()).toBe(5);
  });
});

describe('the lines and hidden cells of a chart in an .rsf file', () => {
  it('are kept, and only what the app knows', () => {
    const { doc } = setup();
    const own = chartObject({
      type: 'line',
      source: { sheetId: doc.activeSheetId, top: 0, left: 0, bottom: 3, right: 2 },
      shownOnly: true,
      lines: [null, { marker: 'none', dash: 'dashDot', width: 2.25, smooth: true }],
    });
    doc.setObjectsOn(undefined, [own]);
    const bytes = doc.toBytes();
    const back = RsfDocument.fromBytes(bytes, 't.rsf');
    expect(back.ok && back.doc.objects).toEqual([own]);

    const tree = rsfTree(bytes) as { sheets: Array<{ objects: Array<{ chart: ChartSpec }> }> };
    const { chart } = tree.sheets[0].objects[0];
    expect(chart).toMatchObject({ shownOnly: true, lines: own.chart!.lines });
    const read = (lines: unknown) => {
      chart.lines = lines as ChartSpec['lines'];
      const result = RsfDocument.fromBytes(rsfFromTree(tree as never), 't.rsf');
      return result.ok ? result.doc.objects[0].chart!.lines : result.error;
    };
    expect(read([{ marker: 'x', glow: 3 }])).toEqual([{ marker: 'x' }]);
    expect(read([{ marker: 'x', dash: 'solid' }])).toEqual([{ marker: 'x', dash: 'solid' }]);
    for (const own of ['x', {}, [1], [{ marker: 'heart' }], [{ width: '2' }], [{ smooth: 1 }]]) {
      expect([own, read(own)]).toEqual([own, 'bad-shape']);
    }
  });
});

describe('the lines of a chart in the object list', () => {
  beforeEach(shimDialogElement);
  afterEach(() => {
    document.body.textContent = '';
  });
  const openChart = (own: Partial<ChartSpec> = {}) =>
    openSettings((sheetId) => ({
      type: 'bar',
      source: { sheetId, top: 0, left: 0, bottom: 3, right: 2 },
      seriesTypes: [null, 'line'],
      ...own,
    }));

  it('get gaps, a width, marks and a curve, and go back to what is usual', async () => {
    const { field, set, click, problem, now, state, tab } = openChart();
    // Bars have none.
    expect(field('chart:line:0:dash')).toBeNull();
    expect(field('chart:line:1:width').value).toBe('1.5');
    await set('chart:line:1:dash', 'dash');
    await set('chart:line:1:width', '2.25');
    await set('chart:line:1:marker', 'diamond');
    await click('chart:line:1:smooth');
    expect(now().lines).toEqual([null, { dash: 'dash', width: 2.25, marker: 'diamond', smooth: true }]);
    for (const value of ['0', '21', '-1']) {
      await set('chart:line:1:width', value);
      expect(problem()).toBe(1);
    }
    await set('chart:line:1:width', '');
    expect(problem()).toBe(0);
    await set('chart:line:1:dash', 'solid');
    await set('chart:line:1:marker', 'circle');
    await click('chart:line:1:smooth');
    expect(now()).not.toHaveProperty('lines');
    state.undo(tab);
    expect(now().lines).toEqual([null, { smooth: true }]);
  });

  it('have no width and no curve without a line', async () => {
    const { field, set } = openChart();
    await set('chart:line:1:dash', 'none');
    expect(field('chart:line:1:width').disabled).toBe(true);
    expect(field('chart:line:1:smooth').disabled).toBe(true);
    expect(field('chart:line:1:marker').disabled).toBe(false);
  });

  it('leave out hidden cells when that is checked, in charts that have cells', async () => {
    const { field, click, now } = openChart();
    await click('chart:shownOnly');
    expect(now().shownOnly).toBe(true);
    await click('chart:shownOnly');
    expect(now()).not.toHaveProperty('shownOnly');
    document.body.textContent = '';
    const kept = openChart({ source: undefined, data: DATA });
    expect(kept.field('chart:shownOnly')).toBeNull();
    expect(field('chart:shownOnly')).not.toBeNull();
  });
});
