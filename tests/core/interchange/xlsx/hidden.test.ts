// SPDX-License-Identifier: MIT
/** Hidden rows, columns and worksheets of an `.xlsx` file: read, written into a new file, and saved back. */
import { describe, expect, it } from 'vitest';
import { hideLines, setSheetsHidden, showAllLines, showLines } from '../../../../src/app/state/hidden-lines';
import { exportWorkbook } from '../../../../src/core/interchange/xlsx/export';
import { type HiddenSpans, spanToText } from '../../../../src/core/workbook/hidden-lines';
import type { SheetFilter } from '../../../../src/core/workbook/filter';
import type { RsfDocument } from '../../../../src/core/rsf/document';
import type { Worksheet } from '../../../../src/core/workbook/worksheet';
import { numbers, OpenXlsx, type SavedXlsx } from '../../../support/xlsx-edits';
import {
  exportBothWays,
  importBothWays,
  opened,
  readBook,
  rowsXml,
  type TestBook,
  TYPES,
  typesXml,
  xlsxFile,
} from '../../../support/xlsx-files';

const BOOK = 'xl/workbook.xml';
const n = (value: number): string => `<c><v>${value}</v></c>`;
const grid = (rows: number, cols: number): string =>
  rowsXml(
    Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => n(r * cols + c + 1))),
  );
/** `<row>` elements with attributes of their own, and a number in each of their first columns. */
const rows = (attributes: Record<number, string>, cols = 1): string =>
  `<sheetData>${Object.entries(attributes)
    .map(
      ([r, own]) =>
        `<row r="${r}"${own}>${Array.from({ length: cols }, (_, c) => `<c r="${String.fromCharCode(65 + c)}${r}"><v>${r}</v></c>`).join('')}</row>`,
    )
    .join('')}</sheetData>`;
const cols = (...own: string[]): string => `<cols>${own.map((attrs) => `<col ${attrs}/>`).join('')}</cols>`;

const rowsOf = (sheet: Worksheet): string =>
  sheet.hiddenRows.map((span) => spanToText(span, 'row')).join(' ');
const colsOf = (sheet: Worksheet): string =>
  sheet.hiddenCols.map((span) => spanToText(span, 'col')).join(' ');

const openBook = async (book: TestBook): Promise<OpenXlsx> =>
  OpenXlsx.open(await xlsxFile({ ...book, parts: { [TYPES]: typesXml(book.sheets.length), ...book.parts } }));
const open = (xml: string): Promise<OpenXlsx> => openBook({ sheets: [{ name: 'S', xml }] });

const span = (from: number, to = from): HiddenSpans => [{ from: from - 1, to: to - 1 }];
/** Hide or show rows (numbers) of the open worksheet, or columns (counted from 1). */
const hideRows = ({ state, tab }: OpenXlsx, from: number, to?: number): boolean =>
  hideLines(state, tab, 'row', span(from, to));
const showRows = ({ state, tab }: OpenXlsx, from: number, to?: number): boolean =>
  showLines(state, tab, 'row', span(from, to));
const hideCols = ({ state, tab }: OpenXlsx, from: number, to?: number): boolean =>
  hideLines(state, tab, 'col', span(from, to));
const showCols = ({ state, tab }: OpenXlsx, from: number, to?: number): boolean =>
  showLines(state, tab, 'col', span(from, to));
const hideSheets = ({ state, tab, doc }: OpenXlsx, hidden: boolean, ...at: number[]): boolean =>
  setSheetsHidden(
    state,
    tab,
    at.map((i) => doc.sheets[i].id),
    hidden,
  );

const save = async (book: OpenXlsx): Promise<SavedXlsx> => {
  expect(await book.losses()).toEqual([]);
  return book.save();
};
const columnsIn = (file: SavedXlsx): string => /<cols>(.*)<\/cols>/.exec(file.sheet())?.[1] ?? '';
const sheetsIn = (file: SavedXlsx): string => /<sheets>(.*)<\/sheets>/.exec(file.part(BOOK))![1];

describe('what an .xlsx file hides', () => {
  const read = async (
    xml: string,
  ): Promise<{ rows: string; cols: string; losses: string[]; sheet: Worksheet }> => {
    const { first, losses } = await readBook({ sheets: [{ name: 'S', xml }] });
    return { rows: rowsOf(first), cols: colsOf(first), losses, sheet: first };
  };

  it('is hidden in the app: rows, columns, and those with no size at all', async () => {
    const xml =
      cols(
        'min="2" max="3" width="10" hidden="1" customWidth="1"',
        'min="5" max="5" width="0" customWidth="1"',
      ) +
      rows({ 1: '', 2: ' hidden="1"', 3: ' ht="0" customHeight="1"', 4: '', 6: ' hidden="true"', 7: '' }, 6);
    const { sheet, ...read1 } = await read(xml);
    expect(read1).toEqual({ rows: '2:3 6:6', cols: 'B:C E:E', losses: [] });
    // One hidden by having no width has the usual one once it is shown.
    expect(sheet.view.colWidths[4]).toBe(sheet.view.colWidths[0]);
    expect(sheet.rowHeights.size).toBe(0);
  });

  it('ends with the cells the worksheet has', async () => {
    const xml =
      cols('min="3" max="16384" width="0" hidden="1" customWidth="1"') +
      rows({ 1: '', 2: '', 9: ' hidden="1"' }, 2).replace('<c r="A9"><v>9</v></c><c r="B9"><v>9</v></c>', '');
    expect(await read(xml)).toMatchObject({ rows: '', cols: '', losses: [] });
  });

  it('is every row the file does not list where it says so', async () => {
    const xml =
      '<sheetFormatPr defaultRowHeight="15" zeroHeight="1"/>' +
      rows({ 1: '', 3: '', 4: ' hidden="1"', 6: '' });
    expect(await read(xml)).toMatchObject({ rows: '2:2 4:5', cols: '', losses: [] });
  });

  it('is shown, and reported, where nothing would be left to see', async () => {
    const xml = cols('min="1" max="2" hidden="1"') + rows({ 1: ' hidden="1"', 2: ' hidden="1"' }, 2);
    expect(await read(xml)).toMatchObject({
      rows: '',
      cols: '',
      losses: ['hiddenRow: 2 at S!A1', 'hiddenColumn: 2 at S!A1'],
    });
  });

  it('is by hand or by the filter, whichever accounts for a row', async () => {
    const list = rows({ 1: '', 2: ' hidden="1"', 3: '', 4: ' hidden="1"', 5: '', 6: ' hidden="1"' });
    const filter = (criteria: string): string => `<autoFilter ref="A1:A5">${criteria}</autoFilter>`;
    const all = await read(list + filter(''));
    expect(all).toMatchObject({ rows: '2:2 4:4 6:6', losses: [] });
    expect(all.sheet.filter).toMatchObject({ columns: [] });
    const some = await read(
      list +
        filter(
          '<filterColumn colId="0"><filters><filter val="1"/><filter val="3"/><filter val="5"/></filters></filterColumn>',
        ),
    );
    expect(some).toMatchObject({ rows: '6:6', losses: [] });
    expect(some.sheet.filter?.columns).toHaveLength(1);
    // A rule the app has no like of still hides what it hid.
    const other = await read(
      list + filter('<filterColumn colId="0"><colorFilter dxfId="0"/></filterColumn>'),
    );
    expect(other).toMatchObject({ rows: '2:2 4:4 6:6', losses: ['filter: 1 at S!A1'] });
  });

  it('is by hand where the filter allows the row, and reported where that is not certain', async () => {
    const list = rows({ 1: '', 2: ' hidden="1"', 3: '', 4: ' hidden="1"', 5: '' });
    const read1 = (criteria: string): ReturnType<typeof read> =>
      read(`${list}<autoFilter ref="A1:A5"><filterColumn colId="0">${criteria}</filterColumn></autoFilter>`);
    const listed = '<filter val="3"/><filter val="4"/><filter val="5"/>';
    expect(await read1(`<filters>${listed}</filters>`)).toMatchObject({ rows: '4:4', losses: [] });
    const lost = ['filter: 1 at S!A1'];
    const dates = '<dateGroupItem year="2026" dateTimeGrouping="year"/>';
    expect(await read1(`<filters>${listed}${dates}</filters>`)).toMatchObject({ rows: '4:4', losses: lost });
    const above = '<customFilters><customFilter operator="greaterThan" val="2"/></customFilters>';
    expect(await read1(above)).toMatchObject({ rows: '4:4', losses: lost });
    // The rows of another day are the filter's, or none would be left to see.
    expect(await read1('<dynamicFilter type="today"/>')).toMatchObject({ rows: '', losses: lost });
  });

  it('holds for worksheets, and the file opens on one that is shown', async () => {
    const sheet = (name: string, state?: string): TestBook['sheets'][number] => ({
      name,
      xml: grid(1, 1),
      ...(state ? { state } : {}),
    });
    const active = (at: number): string => `<bookViews><workbookView activeTab="${at}"/></bookViews>`;
    const { doc, losses } = await readBook({
      sheets: [sheet('One'), sheet('Two', 'hidden'), sheet('Three'), sheet('Four', 'veryHidden')],
      before: active(1),
    });
    expect(doc.sheets.map(({ hidden }) => hidden)).toEqual([false, true, false, true]);
    expect([doc.activeSheet.name, losses]).toEqual(['Three', []]);
    const none = await readBook({ sheets: [sheet('One', 'hidden'), sheet('Two', 'hidden')] });
    expect(none.doc.sheets.map(({ hidden }) => hidden)).toEqual([false, true]);
    expect(none.losses).toEqual(['hiddenSheet: 1 at One']);
  });

  it('takes no room under an object', async () => {
    const drawing =
      `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
      '<xdr:twoCellAnchor><xdr:from><xdr:col>1</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>' +
      '<xdr:to><xdr:col>5</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>9</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>' +
      '<xdr:sp><xdr:nvSpPr><xdr:cNvPr id="2" name="Box"/><xdr:cNvSpPr/></xdr:nvSpPr><xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:sp><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>';
    const box = async (head: string, own: Record<number, string>): Promise<[number, number]> => {
      const { first } = await readBook({
        sheets: [
          {
            name: 'S',
            xml: `${head}${rows(own)}<drawing r:id="rId1"/>`,
            rels: [['rId1', 'drawing', '../drawings/drawing1.xml']],
          },
        ],
        parts: { 'xl/drawings/drawing1.xml': drawing },
      });
      return [first.objects[0].width, first.objects[0].height];
    };
    const plain = { 1: '', 2: '', 3: '', 4: '' };
    const [width, height] = await box('', plain);
    expect(height).toBe(160);
    const hidden = { ...plain, 3: ' hidden="1"', 4: ' ht="30" customHeight="1" hidden="1"' };
    expect(await box(cols('min="3" max="3" hidden="1"'), hidden)).toEqual([(width / 4) * 3, 120]);
    // Every row but the ones the file lists.
    expect(await box('<sheetFormatPr defaultRowHeight="15" zeroHeight="1"/>', plain)).toEqual([width, 60]);
  });
});

describe('what is hidden, in a new .xlsx file', () => {
  const written = async (doc: RsfDocument): Promise<ReturnType<typeof opened>> => {
    const made = await exportBothWays(() =>
      exportWorkbook(doc, {
        font: 'Arial',
        values: false,
        look: () => ({ wrap: false, gridlines: true, font: null }),
      }),
    );
    expect(made!.losses).toEqual([]);
    return opened(await importBothWays(made!.bytes, 'book.rsf', 'ja'));
  };

  it('is hidden there too', async () => {
    const { doc } = await readBook({
      sheets: [
        {
          name: 'One',
          xml: cols('min="2" max="2" hidden="1"') + rows({ 1: '', 2: ' hidden="1"', 3: '' }, 3),
        },
        { name: 'Two', xml: grid(1, 1), state: 'hidden' },
        { name: 'Three', xml: grid(1, 1) },
      ],
    });
    const again = await written(doc);
    expect([rowsOf(again.first), colsOf(again.first), again.losses]).toEqual(['2:2', 'B:B', []]);
    expect(again.doc.sheets.map(({ hidden }) => hidden)).toEqual([false, true, false]);
    // One that is open although it is hidden is not what the file opens on.
    doc.setActiveSheetId(doc.sheets[1].id);
    expect((await written(doc)).doc.activeSheet.name).toBe('Three');
  });
});

describe('rows and columns hidden and shown in an .xlsx file', () => {
  it('changes only the rows and columns it is about', async () => {
    const book = await open(
      cols(
        'min="1" max="4" width="12" customWidth="1"',
        'min="6" max="6" width="0" hidden="1" customWidth="1"',
      ) +
        rows({ 1: '', 2: ' spans="1:6"', 3: ' ht="0" hidden="1" customHeight="1"', 4: ' hidden="true"' }, 6),
    );
    hideRows(book, 2);
    showRows(book, 3);
    hideCols(book, 2, 3);
    showCols(book, 6);
    const file = await save(book);
    expect(file.changed()).toEqual(['xl/worksheets/sheet1.xml']);
    expect([...file.cells().matchAll(/<row [^>]*>/g)].map(([tag]) => tag)).toEqual([
      '<row r="1">',
      '<row r="2" spans="1:6" hidden="1">',
      '<row r="3">',
      '<row r="4" hidden="true">',
    ]);
    expect(columnsIn(file)).toBe(
      '<col min="1" max="1" width="12" customWidth="1"/>' +
        '<col min="2" max="3" width="12" customWidth="1" hidden="1"/>' +
        '<col min="4" max="4" width="12" customWidth="1"/>',
    );
    showAllLines(book.state, book.tab);
    const all = await save(book);
    expect(all.sheet()).not.toContain('hidden');
    expect(
      [...columnsIn(all).matchAll(/min="(\d)" max="(\d)" (.*?)\/>/g)].map((match) => match.slice(1)),
    ).toEqual([
      ['1', '1', 'width="12" customWidth="1"'],
      ['2', '3', 'width="12" customWidth="1"'],
      ['4', '4', 'width="12" customWidth="1"'],
    ]);
  });

  it('writes nothing for what was taken back', async () => {
    const book = await open(cols('min="2" max="2" hidden="1"') + rows({ 1: '', 2: ' hidden="1"', 3: '' }, 3));
    showRows(book, 2);
    hideCols(book, 3);
    showCols(book, 2, 3);
    book.state.undo(book.tab);
    book.state.undo(book.tab);
    book.state.undo(book.tab);
    expect((await save(book)).changed()).toEqual([]);
    showRows(book, 2);
    hideRows(book, 2);
    expect((await save(book)).changed()).toEqual([]);
  });

  it('gives rows the file has nothing of what they need', async () => {
    const book = await open(rows({ 1: '', 5: '' }));
    hideRows(book, 2, 3);
    expect((await save(book)).cells()).toContain(
      '</row><row r="2" hidden="1"/><row r="3" hidden="1"/><row r="5">',
    );
    const other = await open(
      `<sheetFormatPr defaultRowHeight="15" zeroHeight="1"/>${rows({ 1: '', 5: '' })}`,
    );
    expect(rowsOf(other.doc.activeSheet)).toBe('2:4');
    showRows(other, 3);
    other.type({ A4: '7' }).state.insertRows(other.tab, 1, 1);
    const file = await save(other);
    expect(file.cells()).toBe(
      '<row r="1"><c r="A1"><v>1</v></c></row><row r="2"/><row r="4"/><row r="5" hidden="1"><c r="A5"><v>7</v></c></row>' +
        '<row r="6"><c r="A6"><v>5</v></c></row>',
    );
    expect(rowsOf((await file.back()).first)).toBe('3:3 5:5');
  });

  it('shows rows and columns that are new, where the file hid everything after the last one', async () => {
    const book = await open(
      cols('min="3" max="16384" width="0" hidden="1" customWidth="1"') +
        rows({ 1: '', 2: '', 3: ' hidden="1"', 4: ' hidden="1"' }, 2).replace(
          /<c r="[AB][34]"><v>.<\/v><\/c>/g,
          '',
        ),
    );
    expect([book.doc.rowCount, book.doc.columnCount]).toEqual([2, 2]);
    book.type({ C3: '9' });
    const file = await save(book);
    expect(file.cells()).toContain('<row r="3"><c r="C3"><v>9</v></c></row><row r="4" hidden="1"></row>');
    expect(columnsIn(file)).toBe('<col min="4" max="16384" width="0" hidden="1" customWidth="1"/>');
    hideCols(book, 3);
    expect(columnsIn(await save(book))).toBe(
      '<col min="3" max="3" hidden="1" width="9.144285714285713"/><col min="4" max="16384" width="0" hidden="1" customWidth="1"/>',
    );
  });

  it('goes with a filter over the same rows', async () => {
    const filter = (values: string[]): SheetFilter => ({
      ...{ top: 0, left: 0, bottom: 4, right: 0, headerRow: true },
      columns: values.length === 0 ? [] : [{ col: 0, join: 'and', conditions: [], values }],
    });
    const book = await open(rows({ 1: '', 2: '', 3: '', 4: '', 5: '', 6: ' hidden="1"' }));
    const { state, tab } = book;
    const hidden = (file: SavedXlsx): string[] =>
      [...file.cells().matchAll(/<row r="(\d+)" hidden="1">/g)].map(([, r]) => r);
    hideRows(book, 2);
    state.setFilter(tab, filter(['2', '3', '5']));
    const file = await save(book);
    expect(hidden(file)).toEqual(['2', '4', '6']);
    // Read again, the row the filter allows is one that was hidden by hand.
    const back = await file.back();
    expect([rowsOf(back.first), back.losses]).toEqual(['2:2 6:6', []]);
    // One the filter hides stays so when it is no longer hidden by hand, and the other way round.
    hideRows(book, 4);
    showRows(book, 4);
    expect(hidden(await save(book))).toEqual(['2', '4', '6']);
    state.setFilter(tab, filter([]));
    expect(hidden(await save(book))).toEqual(['2', '6']);
    state.setFilter(tab, null);
    showRows(book, 1, 6);
    expect(hidden(await save(book))).toEqual([]);
  });
});

describe('worksheets hidden and shown in an .xlsx file', () => {
  const book = (): Promise<OpenXlsx> =>
    openBook({
      sheets: [
        {
          name: 'One',
          xml: `<sheetViews><sheetView showGridLines="0" tabSelected="1" workbookViewId="0"/></sheetViews>${grid(1, 1)}`,
        },
        { name: 'Two', xml: grid(1, 1), state: 'hidden' },
        { name: 'Three', xml: grid(1, 1), state: 'veryHidden' },
        { name: 'Four', xml: grid(1, 1) },
      ],
      before: '<bookViews><workbookView xWindow="5" activeTab="0"/></bookViews>',
    });
  const states = (file: SavedXlsx): string[] =>
    [...sheetsIn(file).matchAll(/<sheet [^>]*>/g)].map(
      ([tag]) => `${/name="(\w+)"/.exec(tag)![1]} ${/state="(\w+)"/.exec(tag)?.[1] ?? 'shown'}`,
    );

  it('says so in the workbook part alone, and opens on one that is shown', async () => {
    const open = await book();
    hideSheets(open, false, 1);
    const shown = await save(open);
    expect(shown.changed()).toEqual([BOOK]);
    expect(states(shown)).toEqual(['One shown', 'Two shown', 'Three veryHidden', 'Four shown']);
    expect(shown.part(BOOK)).toContain('<workbookView xWindow="5" activeTab="0"/>');
    hideSheets(open, true, 0, 1);
    const hidden = await save(open);
    expect(hidden.changed().sort()).toEqual([BOOK, 'xl/worksheets/sheet1.xml']);
    expect(states(hidden)).toEqual(['One hidden', 'Two hidden', 'Three veryHidden', 'Four shown']);
    expect(hidden.part(BOOK)).toContain('<workbookView xWindow="5" activeTab="3"/>');
    // One that is selected would be changed along with the one that is open.
    expect(hidden.sheet()).toContain('<sheetView showGridLines="0" workbookViewId="0"/>');
    hideSheets(open, false, 0, 1, 2);
    const all = await save(open);
    expect(states(all)).toEqual(['One shown', 'Two shown', 'Three shown', 'Four shown']);
    expect((await save(open)).changed()).toEqual([]);
  });

  it('goes by the app when worksheets are added, moved and deleted too', async () => {
    const open = await book();
    const { state, tab, doc } = open;
    hideSheets(open, false, 2);
    state.duplicateSheet(tab, doc.sheets[3].id, 'Copy');
    hideSheets(open, true, 4);
    expect(state.deleteSheet(tab, doc.sheets[0].id)).toBeTruthy();
    expect(state.deleteSheet(tab, doc.sheets[2].id)).toBeTruthy();
    expect(doc.sheets.map(({ name }) => name)).toEqual(['Two', 'Three', 'Copy']);
    const file = await save(open);
    expect(states(file)).toEqual(['Two hidden', 'Three shown', 'Copy hidden']);
    expect((await file.back()).doc.activeSheet.name).toBe('Three');
  });
});

describe('hidden rows and columns after any changes', () => {
  it('come to the same in the file as in the app', async () => {
    for (let seed = 1; seed <= 30; seed++) {
      const next = numbers(seed);
      const book = await open(
        (seed % 3 === 0 ? '<sheetFormatPr defaultRowHeight="15" zeroHeight="1"/>' : '') +
          cols('min="2" max="3" width="0" hidden="1" customWidth="1"', 'min="8" max="16384" hidden="1"') +
          rows({ 1: '', 2: ' hidden="1"', 3: '', 5: '', 6: ' hidden="1"', 7: ' ht="0"', 8: '', 9: '' }, 7),
      );
      const { state, tab, doc } = book;
      for (let round = 0; round < 3; round++) {
        for (let step = 0; step < 12; step++) {
          const [row, col] = [next(doc.rowCount), next(doc.columnCount)];
          const [lastRow, lastCol] = [
            Math.min(row + next(3), doc.rowCount - 1),
            Math.min(col + next(2), doc.columnCount - 1),
          ];
          switch (next(11)) {
            case 0:
              state.insertRows(tab, next(doc.rowCount + 1), 1 + next(2));
              break;
            case 1:
              if (doc.rowCount > 4) state.deleteRows(tab, row, 1);
              break;
            case 2:
              if (doc.columnCount < 14) state.insertCols(tab, next(doc.columnCount + 1), 1);
              break;
            case 3:
              if (doc.columnCount > 4) state.deleteCols(tab, col, 1);
              break;
            case 4:
              state.moveAxis(tab, 'row', row, 1, next(doc.rowCount + 1));
              break;
            case 5:
              state.moveAxis(tab, 'col', col, 1, next(doc.columnCount + 1));
              break;
            case 6:
              state.undo(tab);
              break;
            case 7:
              hideRows(book, row + 1, lastRow + 1);
              break;
            case 8:
              hideCols(book, col + 1, lastCol + 1);
              break;
            case 9:
              showRows(book, row + 1, lastRow + 1);
              break;
            default:
              showCols(book, col + 1, lastCol + 1);
          }
        }
        // A cell in the last row and column, so that the file read again is as large.
        state.editCell(tab, doc.rowCount - 1, doc.columnCount - 1, String(round));
        expect(await book.losses()).toEqual([]);
        const { first } = await (await book.save()).back();
        const sheet = doc.activeSheet;
        expect(
          [first.rowCount, first.columnCount, rowsOf(first), colsOf(first)],
          `seed ${seed}.${round}`,
        ).toEqual([sheet.rowCount, sheet.columnCount, rowsOf(sheet), colsOf(sheet)]);
      }
    }
  });
});
