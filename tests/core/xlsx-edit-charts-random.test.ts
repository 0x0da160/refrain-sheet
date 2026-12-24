// SPDX-License-Identifier: MIT
/**
 * Many changes of charts in a row, picked by a fixed sequence of numbers and
 * saved into an `.xlsx` file: opened again, it has to have the same charts.
 */
import { describe, expect, it } from 'vitest';
import { cellLabel } from '../../src/core/formula';
import { CHART_LEGENDS, CHART_TYPES, type ChartSpec } from '../../src/core/workbook/sheet-charts';
import {
  axes,
  bars,
  chartFrame,
  chartPart,
  DRAWING_NS,
  oneCell,
  openDrawing,
  RED,
  sameObjects,
  series,
  setObjects,
} from '../xlsx-drawings';
import { numbers, type OpenXlsx } from '../xlsx-edits';

const FILL = `<c:spPr>${RED}</c:spPr>`;
const TITLE =
  '<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:rPr sz="1800"/><a:t>Sales</a:t></a:r></a:p></c:rich></c:tx></c:title>';
const LEGEND = '<c:legend><c:legendPos val="r"/></c:legend>';
const LABELS = '<c:dLbls><c:showVal val="1"/></c:dLbls>';
const other = (name: string, own: string): string =>
  `<c:${name}><c:grouping val="standard"/>${own}<c:axId val="1"/><c:axId val="2"/></c:${name}>`;
const slice = (i: number): string => `<c:dPt><c:idx val="${i}"/>${FILL}</c:dPt>`;
const NAME = /<c:tx>.*?<\/c:tx>/;

const PARTS = [
  chartPart(bars(series(0, FILL) + series(1)) + axes(TITLE), { before: TITLE, after: LEGEND }),
  chartPart(bars(series(0)) + axes()),
  chartPart(bars(series(0, LABELS)) + other('lineChart', series(1, FILL)) + axes('', TITLE), {
    after: LEGEND,
  }),
  chartPart(other('areaChart', series(0) + series(1, FILL)) + axes()),
  chartPart(`<c:pieChart>${series(0, slice(1) + slice(3))}</c:pieChart>`, { after: LEGEND }),
  chartPart(`<c:doughnutChart>${series(0)}${series(1)}<c:holeSize val="50"/></c:doughnutChart>`),
  // Bars that lie in stacks, from the bottom up, with their axes where they are then.
  chartPart(
    bars(series(0, FILL) + series(1))
      .replace('"col"', '"bar"')
      .replace('"clustered"', '"percentStacked"')
      .replace('<c:axId', '<c:overlap val="100"/>$&') +
      axes(TITLE, TITLE).replace('"b"', '"L"').replace('"l"', '"b"').replace('"L"', '"l"'),
    { after: LEGEND.replace('"r"', '"t"') },
  ),
  // The names of charts without a prefix.
  chartPart(bars(series(0, FILL + LABELS)) + axes(TITLE), { before: TITLE })
    .replace(/<(\/?)c:/g, '<$1')
    .replace('xmlns:c=', 'xmlns='),
  // Each name with the namespace it is of.
  chartPart(bars(series(0, FILL + LABELS) + series(1)) + axes(TITLE), { before: TITLE, after: LEGEND })
    .replace(/ xmlns:a="[^"]*"/, '')
    .replace(/<a:\w+/g, `$& xmlns:a="${DRAWING_NS}/main"`),
  // A name that is in no cell.
  chartPart(`<c:pieChart>${series(0, slice(0)).replace(NAME, '<c:tx><c:v>Own</c:v></c:tx>')}</c:pieChart>`),
  chartPart(bars(series(0, FILL).replace(NAME, '<c:tx><c:v>Own</c:v></c:tx>')) + axes(), { after: LEGEND }),
];

const TEXTS = [undefined, 'One', 'A & B', 'First'];
const COLORS = ['#4472c4', '#ff0000', '#123456', '#00ff00'];

function change(book: OpenXlsx, next: (below: number) => number, step: number): void {
  const { state, tab, doc } = book;
  const all = doc.objects;
  const at = next(Math.max(1, all.length));
  const { chart } = all[at] ?? {};
  const set = (own: Partial<ChartSpec>): void =>
    setObjects(book, (list) =>
      list.map((object, i) => {
        const now = Object.entries({ ...object.chart, ...own }).filter(([, value]) => value !== undefined);
        return i === at ? { ...object, chart: Object.fromEntries(now) as unknown as ChartSpec } : object;
      }),
    );
  const from = (): { top: number; left: number } => ({ top: next(2), left: next(2) });
  const typed = (): void => {
    const [row, col] = [next(6), 1 + next(2)];
    // A name stays or goes: the title a chart takes from its only series follows the name in the file only.
    const isNumber = /^\d+$/.test(doc.getValue(row, col));
    book.type({ [cellLabel(row, col)]: isNumber && next(3) === 0 ? 'text' : String(next(100)) });
  };
  const changes: Array<() => unknown> = [
    () => set({ title: TEXTS[next(4)] }),
    () => set({ xTitle: TEXTS[next(4)] }),
    () => set({ yTitle: TEXTS[next(4)] }),
    () => {
      const legend = CHART_LEGENDS[next(CHART_LEGENDS.length)];
      set({ legend: legend === 'right' ? undefined : legend });
    },
    () => set({ dataLabels: next(2) === 0 ? undefined : true }),
    () => set({ type: CHART_TYPES[next(CHART_TYPES.length)] }),
    () => set({ stacked: ([undefined, 'sum', 'percent'] as const)[next(3)] }),
    () => set({ reverse: next(2) === 0 ? undefined : true }),
    () => set({ colors: Array.from({ length: next(5) }, () => COLORS[next(4)]) }),
    () =>
      chart?.source &&
      set({ source: { ...chart.source, ...from(), bottom: 3 + next(3), right: 2 + next(2) } }),
    () => chart?.source && set({ seriesInRows: next(2) === 0 ? undefined : true }),
    typed,
    () => state.insertRows(tab, next(4), 1),
    () => state.renameSheet(tab, doc.activeSheetId, `Name ${step}`),
    () => chart && setObjects(book, (list) => [...list, { ...list[at], id: `n${step}`, row: next(9) }]),
    () => setObjects(book, (list) => list.filter((_, i) => i !== at)),
    () => state.undo(tab),
  ];
  changes[next(changes.length)]();
}

describe('changes of charts in any order saved into an .xlsx file', () => {
  it.each(Array.from({ length: 48 }, (_, i) => i))('shows the same again (%i)', async (seed) => {
    const next = numbers(seed);
    const book = await openDrawing(
      oneCell(chartFrame('Chart', 'rId2'), 5, 1, 300, 200),
      { 'xl/charts/chart1.xml': PARTS[seed % PARTS.length] },
      [['rId2', 'chart', '../charts/chart1.xml']],
    );
    // Cells that are never empty: opened again, a worksheet ends with the last one that has something in it.
    book.type({ D1: 'Third', D2: '5', D3: '6', D4: '7', D5: '8', A6: 'n5', D6: '9', A7: 'n6', D7: '1' });
    for (let save = 0; save < 3; save++) {
      for (let step = 1; step <= 5; step++) {
        change(book, next, save * 10 + step);
      }
      expect(await book.losses()).toEqual([]);
      await sameObjects(book, await book.save());
    }
  });
});
