// SPDX-License-Identifier: MIT
/** Sheets of an `.xlsx` file that are a chart and nothing else. */
import { describe, expect, it } from 'vitest';
import { setSheetsHidden } from '../../../../src/app/state/hidden-lines';
import {
  CELLS,
  chartFrame,
  chartPart,
  DRAWING,
  drawingXml,
  DRAWING_RELS,
  px,
  setObject,
  setObjects,
} from '../../../support/xlsx-drawings';
import { OpenXlsx, type SavedXlsx } from '../../../support/xlsx-edits';
import {
  REL_NS,
  relsXml,
  SHEET_NS,
  type TestSheet,
  TYPES,
  typesXml,
  WORKSHEET_TYPE,
  xlsxFile,
} from '../../../support/xlsx-files';

const CHART_SHEET = 'xl/chartsheets/sheet1.xml';
const CHART_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.chartsheet+xml';
const BOOK_RELS = 'xl/_rels/workbook.xml.rels';
const VIEWS = '<sheetViews><sheetView zoomScale="87" workbookViewId="0" zoomToFit="1"/></sheetViews>';
const DRAWN = '<drawing r:id="rId1"/>';
const MARGINS = '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>';

const chartSheet = (content: string, name = 'chartsheet'): string =>
  `<${name} xmlns="${SHEET_NS}" xmlns:r="${REL_NS}">${content}</${name}>`;

/** A file with the worksheets `S` and `T`, and between them the chart sheet `C`. */
async function open(content = VIEWS + MARGINS + DRAWN): Promise<OpenXlsx> {
  const empty: TestSheet = { name: 'C', xml: '' };
  const at = `<xdr:absoluteAnchor><xdr:pos x="0" y="0"/><xdr:ext cx="${px(900)}" cy="${px(600)}"/>`;
  return OpenXlsx.open(
    await xlsxFile({
      sheets: [{ name: 'S', xml: CELLS }, empty, { name: 'T', xml: CELLS }],
      parts: {
        [TYPES]: typesXml(3, {
          [`/${CHART_SHEET}`]: CHART_TYPE,
          [`/${DRAWING}`]: 'application/vnd.openxmlformats-officedocument.drawing+xml',
          '/xl/charts/chart1.xml': 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
        }),
        [BOOK_RELS]: relsXml([
          ['rId1', 'worksheet', 'worksheets/sheet1.xml'],
          ['rId2', 'chartsheet', 'chartsheets/sheet1.xml'],
          ['rId3', 'worksheet', 'worksheets/sheet3.xml'],
          ['rId99', 'styles', 'styles.xml'],
        ]),
        [CHART_SHEET]: chartSheet(content),
        'xl/chartsheets/_rels/sheet1.xml.rels': relsXml([['rId1', 'drawing', '../drawings/drawing1.xml']]),
        [DRAWING]: drawingXml(`${at}${chartFrame('Chart', 'rId1')}<xdr:clientData/></xdr:absoluteAnchor>`),
        [DRAWING_RELS]: relsXml([['rId1', 'chart', '../charts/chart1.xml']]),
        'xl/charts/chart1.xml': chartPart(),
      },
    }),
  );
}

/** The file with a worksheet in place of the chart sheet, and what it says now. */
async function converted(book: OpenXlsx): Promise<string> {
  expect(await book.losses()).toEqual(['chartSheet: 1 at C']);
  const file = await book.save();
  expect(file.part(TYPES)).toContain(`PartName="/${CHART_SHEET}" ContentType="${WORKSHEET_TYPE}"`);
  expect(file.part(BOOK_RELS)).toContain(
    `<Relationship Id="rId2" Type="${REL_NS}/worksheet" Target="chartsheets/sheet1.xml"/>`,
  );
  // It is a worksheet from now on, and nothing is special about changing it again.
  book.type({ B2: 'more' });
  expect(await book.losses()).toEqual([]);
  expect((await (await book.save()).back()).doc.sheets.map(({ name }) => name)).toEqual(['S', 'C', 'T']);
  return file.part(CHART_SHEET);
}

const isSame = (file: SavedXlsx): boolean => !file.changed().includes(CHART_SHEET);

describe('chart sheets', () => {
  it('are read as worksheets with the chart on them, without gridlines and at full size', async () => {
    const { doc } = await open(
      `<sheetPr><tabColor rgb="FFFF0000"/></sheetPr>${VIEWS}<sheetProtection content="1" objects="1"/>${DRAWN}`,
    );
    const [, sheet] = doc.sheets;
    expect(sheet).toMatchObject({ name: 'C', tabColor: '#ff0000', locked: true });
    expect(sheet.displayLook).toEqual({ gridlines: false });
    expect(sheet.displayZoom).toBeUndefined();
    expect(sheet.objects).toHaveLength(1);
    expect(sheet.objects[0]).toMatchObject({ kind: 'chart', row: 0, col: 0, width: 900, height: 600 });
  });

  it('stay as they are when the cells of the chart, the chart or the name of the sheet change', async () => {
    const book = await open();
    book.type({ B2: '77' });
    book.select(1);
    setObject(book, 'Chart', { chart: { ...book.doc.objects[0].chart!, title: 'New' } });
    book.state.renameSheet(book.tab, book.doc.sheets[1].id, 'Renamed');
    book.state.moveSheet(book.tab, book.doc.sheets[1].id, 2);
    expect(await book.losses()).toEqual([]);
    const file = await book.save();
    expect(isSame(file)).toBe(true);
    expect(file.changed()).not.toContain(BOOK_RELS);
    expect(file.part('xl/workbook.xml')).toMatch(
      /name="S".*name="T".*name="Renamed" sheetId="2" r:id="rId2"/,
    );
    const chart = file.part('xl/charts/chart1.xml');
    expect(chart).toContain('<a:t>New</a:t>');
    expect(chart).toContain('<c:v>77</c:v>');
  });

  it('get another color of their tab, and can be hidden and deleted', async () => {
    const book = await open();
    const [, { id }] = book.doc.sheets;
    book.state.setSheetTabColor(book.tab, id, '#00ff00');
    expect(await book.losses()).toEqual([]);
    const colored = await book.save();
    expect(colored.part(CHART_SHEET)).toBe(
      chartSheet(`<sheetPr><tabColor rgb="FF00FF00"/></sheetPr>${VIEWS}${MARGINS}${DRAWN}`),
    );
    expect(setSheetsHidden(book.state, book.tab, [id], true)).toBeTruthy();
    const hidden = await book.save();
    expect(isSame(hidden)).toBe(true);
    expect(hidden.part('xl/workbook.xml')).toMatch(/<sheet name="C" [^>]*state="hidden"/);
    book.state.deleteSheet(book.tab, id);
    const deleted = await book.save();
    const parts = [CHART_SHEET, DRAWING, 'xl/charts/chart1.xml'].map((path) => deleted.part(path));
    expect(parts).toEqual([undefined, undefined, undefined]);
  });

  it('become worksheets when a cell gets something', async () => {
    const book = await open();
    book.select(1).type({ A1: '5' });
    expect(await converted(book)).toContain(
      '<worksheet xmlns="' +
        `${SHEET_NS}" xmlns:r="${REL_NS}"><sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>` +
        `<sheetData><row r="1"><c r="A1"><v>5</v></c></row></sheetData>${MARGINS}${DRAWN}</worksheet>`,
    );
  });

  it('become worksheets when the chart is no longer the one thing on them', async () => {
    const more = await open(DRAWN);
    more.select(1);
    setObjects(more, (all) => [...all, { ...all[0], id: 'o9', name: 'Copy', col: 2 }]);
    expect(await converted(more)).toMatch(/<sheetData\/><drawing r:id="rId1"\/><\/worksheet>$/);
    const none = await open(DRAWN);
    none.select(1);
    setObjects(none, () => []);
    expect(await converted(none)).toMatch(/<sheetData\/><\/worksheet>$/);
  });
});
