// SPDX-License-Identifier: MIT
/** Cells that charts of an `.xlsx` file show, changed in the app and saved back into it. */
import { describe, expect, it } from 'vitest';
import { hideLines, showLines } from '../../../../../src/app/state/hidden-lines';
import { chartData } from '../../../../../src/core/workbook/chart/data';
import { type ChartSource, MAX_CHART_SERIES, without } from '../../../../../src/core/workbook/sheet/charts';
import {
  axes,
  bars,
  chartFrame,
  chartPart,
  oneCell,
  openDrawing,
  sameObjects,
  series,
  setObjects,
} from '../../../../support/xlsx-drawings';
import type { OpenXlsx, SavedXlsx } from '../../../../support/xlsx-edits';

const CHART = 'xl/charts/chart1.xml';

const openChart = (part: string): Promise<OpenXlsx> =>
  openDrawing(oneCell(chartFrame('Chart', 'rId2'), 5, 1, 300, 200), { [CHART]: part }, [
    ['rId2', 'chart', '../charts/chart1.xml'],
  ]);

async function saved(book: OpenXlsx): Promise<SavedXlsx> {
  expect(await book.losses()).toEqual([]);
  const file = await book.save();
  await sameObjects(book, file);
  return file;
}

/** The references in a chart part, each with the values stored for it: nothing for a cell without one. */
function stored(xml: string): string[] {
  const refs = xml.matchAll(/<c:f>([^<]*)<\/c:f><c:(?:str|num)Cache>(.*?)<\/c:(?:str|num)Cache>/g);
  return [...refs].map(([, formula, cache]) => {
    const count = Number(/ptCount val="(\d+)"/.exec(cache)![1]);
    const values = Array.from({ length: count }, () => '');
    for (const [, at, value] of cache.matchAll(/idx="(\d+)"[^>]*><c:v>([^<]*)</g)) {
      values[Number(at)] = value;
    }
    return `${formula} ${values.join('|')}`;
  });
}

const ref = (formula: string, format: string, values: readonly number[]): string =>
  `<c:numRef><c:f>${formula}</c:f><c:numCache><c:formatCode>${format}</c:formatCode><c:ptCount val="${values.length}"/>` +
  `${values.map((value, i) => `<c:pt idx="${i}"><c:v>${value}</c:v></c:pt>`).join('')}</c:numCache></c:numRef>`;

const ser = (cells: string): string => `<c:ser><c:idx val="0"/><c:order val="0"/>${cells}</c:ser>`;

describe('the values a chart stores of its cells', () => {
  it('are those the cells have now', async () => {
    const book = await openChart(chartPart());
    book.type({ B3: '7.5', C2: 'none', A4: 'x & y', B1: 'New', E9: '1' });
    expect(stored((await saved(book)).part(CHART))).toEqual([
      'S!$B$1 New',
      'S!$A$2:$A$5 n1|n2|x &amp; y|n4',
      'S!$B$2:$B$5 10|7.5|30|40',
      'S!$C$1 Second',
      'S!$A$2:$A$5 n1|n2|x &amp; y|n4',
      'S!$C$2:$C$5 |40|35|30',
    ]);
    book.type({ C2: '=B2*2' });
    book.type({ B2: '11' });
    expect(stored((await saved(book)).part(CHART))[5]).toBe('S!$C$2:$C$5 22|40|35|30');
    // Nothing the chart shows.
    book.type({ E9: '2' });
    expect((await saved(book)).changed()).toEqual(['xl/worksheets/sheet1.xml']);
  });

  it('keep the format of the values, and what is stored with each', async () => {
    const values = ref('S!$B$2:$B$5', '#,##0', [10, 20, 30, 40]).replace(
      '<c:pt idx="1">',
      '<c:pt idx="1" formatCode="0.0">',
    );
    const own = chartPart(bars(ser(`<c:val>${values}</c:val>`)) + axes());
    const book = await openChart(own);
    book.type({ B3: '21' });
    expect((await saved(book)).part(CHART)).toBe(own.replace('<c:v>20<', '<c:v>21<'));
  });

  it('are all that changes in a chart written without prefixes, which are declared where they are used', async () => {
    const own = chartPart()
      .replace(/<(\/?)c:/g, '<$1')
      .replace('xmlns:c=', 'xmlns=')
      .replace(/ xmlns:a="[^"]*"/, '')
      .replace(/<a:ln>/g, '<a:ln xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">');
    const book = await openChart(own);
    book.type({ B3: '21' });
    expect((await saved(book)).part(CHART)).toBe(own.replace('<v>20<', '<v>21<'));
  });

  it('are there for rows and columns put between the cells', async () => {
    const book = await openChart(chartPart());
    book.state.insertRows(book.tab, 3, 1);
    book.type({ A4: 'new', B4: '1', C4: '2' });
    expect(stored((await saved(book)).part(CHART)).slice(0, 3)).toEqual([
      'S!$B$1 First',
      'S!$A$2:$A$6 n1|n2|new|n3|n4',
      'S!$B$2:$B$6 10|20|1|30|40',
    ]);
    book.state.deleteRows(book.tab, 1, 2);
    expect(stored((await saved(book)).part(CHART))[2]).toBe('S!$B$2:$B$4 1|30|40');
  });

  it('go with the cells the app shows when a row or column comes before the first one', async () => {
    const book = await openChart(chartPart());
    book.state.insertRows(book.tab, 1, 1);
    book.state.insertCols(book.tab, 1, 1);
    book.type({ A2: 'n0', C2: '5', B1: 'Zero', B3: '6' });
    const now = stored((await saved(book)).part(CHART));
    expect(now).toHaveLength(9);
    expect(now.slice(0, 3).map((own) => own.replace(/^'S'|^S/, ''))).toEqual([
      '!$B$1 Zero',
      '!$A$2:$A$6 n0|n1|n2|n3|n4',
      '!$B$2:$B$6 |6|||',
    ]);
  });

  it('are those of the app when the only series has a name that is in no cell', async () => {
    const name = '<c:tx><c:v>Own</c:v></c:tx>';
    const own = chartPart(`<c:pieChart>${series(0).replace(/<c:tx>.*?<\/c:tx>/, name)}</c:pieChart>`);
    const book = await openChart(own);
    expect(book.doc.objects[0].chart).toMatchObject({
      title: 'Own',
      source: { top: 1, left: 0, bottom: 4, right: 1 },
    });
    book.type({ B2: '11' });
    book.state.insertRows(book.tab, 1, 1);
    book.type({ A2: 'n0', B2: '5' });
    const now = (await saved(book)).part(CHART);
    expect(now).toContain(name);
    expect(stored(now).map((ref) => ref.split('!')[1])).toEqual([
      '$A$3:$A$6 n1|n2|n3|n4',
      '$B$3:$B$6 11|20|30|40',
    ]);
  });

  describe('without the cells in hidden rows', () => {
    const valued = (cells: string, values: readonly number[]): string =>
      chartPart(bars(ser(`<c:val>${ref(cells, 'General', values)}</c:val>`)) + axes());
    const shows = ({ doc }: OpenXlsx): Array<number | null> =>
      chartData(doc, doc.objects[0].chart!)!.series[0].values;
    /** Hide the third and the fourth row, or show them again. */
    const middle = [{ from: 2, to: 3 }];

    it('have those that are shown now', async () => {
      const book = await openChart(valued('S!$B$2:$B$5', [10, 20, 30, 40]));
      expect(book.doc.objects[0].chart).toMatchObject({ source: { top: 1, bottom: 4 }, shownOnly: true });
      hideLines(book.state, book.tab, 'row', middle);
      expect(shows(book)).toEqual([10, 40]);
      expect((await saved(book)).part(CHART)).toBe(valued('S!$B$2:$B$5', [10, 40]));

      book.type({ B2: '11', B3: '21' });
      expect((await saved(book)).part(CHART)).toBe(valued('S!$B$2:$B$5', [11, 40]));

      // The new row is above the hidden ones.
      book.state.insertRows(book.tab, 2, 1);
      book.type({ B3: '15' });
      expect((await saved(book)).part(CHART)).toBe(valued('S!$B$2:$B$6', [11, 15, 40]));

      showLines(book.state, book.tab, 'row', [{ from: 3, to: 4 }]);
      expect((await saved(book)).part(CHART)).toBe(valued('S!$B$2:$B$6', [11, 15, 21, 30, 40]));
    });

    it('have them all again when the chart shows hidden cells', async () => {
      const book = await openChart(valued('S!$B$2:$B$5', [10, 20, 30, 40]));
      hideLines(book.state, book.tab, 'row', middle);
      await saved(book);
      setObjects(book, ([own]) => [{ ...own, chart: without(own.chart!, 'shownOnly') }]);
      const part = (await saved(book)).part(CHART);
      expect(stored(part)).toEqual(['S!$B$2:$B$5 10|20|30|40']);
      expect(part).toContain('<c:plotVisOnly val="0"/>');
    });

    it('stay when nothing the chart shows changes, whatever they are', async () => {
      const own = valued('S!$B$2:$B$5', [1, 2]);
      const book = await openChart(own);
      expect(shows(book)).toEqual([10, 20, 30, 40]);
      book.type({ E9: '1' });
      expect((await saved(book)).part(CHART)).toBe(own);
    });
  });

  it('change in charts of kinds the app does not have, and in those on other worksheets', async () => {
    const bubbles = (second: number): string =>
      `<c:bubbleChart>${ser(
        `<c:xVal>${ref('T!$B$2:$B$5', 'General', [10, 20, 30, 40])}</c:xVal>` +
          `<c:yVal>${ref('T!$C$2:$C$5', 'General', [45, second, 35, 30])}</c:yVal>`,
      )}</c:bubbleChart>`;
    const book = await openChart(chartPart(bubbles(40)));
    book.select(1);
    book.type({ C3: '41' });
    const file = await book.save();
    expect(file.part(CHART)).toBe(chartPart(bubbles(41)));
    expect(file.changed()).toEqual(['xl/worksheets/sheet2.xml', CHART]);
  });
});

describe('a chart with values that are not those of its cells', () => {
  it('shows the cells, and goes on following them', async () => {
    const book = await openChart(chartPart().replace(/<c:v>\d+<\/c:v>/g, '<c:v>1</c:v>'));
    const { chart } = book.doc.objects[0];
    expect(chart).toMatchObject({ source: { top: 0, left: 0, bottom: 4, right: 2 } });
    expect(chart?.data).toBeUndefined();
  });
});

describe('a chart that comes to show other cells', () => {
  it('keeps the format of its values', async () => {
    const own = chartPart(
      bars(
        ser(
          `<c:cat>${ref('S!$B$2:$B$5', 'yyyy/m/d', [10, 20, 30, 40])}</c:cat>` +
            `<c:val>${ref('S!$C$2:$C$5', '#,##0', [45, 40, 35, 30])}</c:val>`,
        ),
      ) + axes(),
    );
    const book = await openChart(own);
    book.type({ B2: 'a', B3: 'b' });
    const source = { sheetId: book.doc.activeSheetId, top: 1, left: 1, bottom: 3, right: 2 };
    setObjects(book, ([object]) => [{ ...object, chart: { type: 'bar', source } }]);
    const xml = (await saved(book)).part(CHART);
    expect(xml).toContain('<c:formatCode>#,##0</c:formatCode><c:ptCount val="3"/>');
    expect(stored(xml)[0]).toBe("'S'!$B$2:$B$4 a|b|30");
  });

  it('keeps the series past those the app has', async () => {
    const many = Array.from({ length: MAX_CHART_SERIES + 2 }, (_, i) =>
      ser(`<c:val>${ref(`T!$B$2:$B$${i + 2}`, 'General', [i])}</c:val>`),
    );
    const book = await openChart(chartPart(bars(many.join('')) + axes()));
    const data = { categories: ['a'], series: [] };
    setObjects(book, ([object]) => [{ ...object, chart: { type: 'bar', data } }]);
    const xml = (await book.save()).part(CHART);
    expect(xml.match(/<c:ser>/g)).toHaveLength(2);
    expect(xml).toContain(many.slice(MAX_CHART_SERIES).join(''));
  });

  it('changes the cells of each ring on its own', async () => {
    const other = ser(`<c:val>${ref('T!$C$2:$C$5', 'General', [45, 40, 35, 30])}</c:val>`);
    const rings = `<c:doughnutChart>${series(0)}${other}<c:holeSize val="50"/></c:doughnutChart>`;
    const book = await openChart(chartPart(rings));
    const { chart } = book.doc.sheets[0].objects[0];
    const [first, second] = chart!.series!;
    const values = { ...(first.values as ChartSource), bottom: 3 };
    const own = { ...chart!, series: [{ ...first, values }, second] };
    setObjects(book, ([object]) => [{ ...object, chart: own }]);
    const xml = (await saved(book)).part(CHART);
    expect(stored(xml)).toContain("'S'!$B$2:$B$4 10|20|30");
    // The names of the categories are those of the first ring, which this one had none of.
    expect(xml).toContain(other.slice(other.indexOf('<c:val>'), -'</c:ser>'.length));
  });
});
