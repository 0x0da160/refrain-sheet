// SPDX-License-Identifier: MIT
/** Rows, columns and worksheets that changed places, saved back into an `.xlsx` file. */
import { describe, expect, it } from 'vitest';
import { setSheetsHidden } from '../../../../../src/app/state/hidden-lines';
import { formatValue } from '../../../../../src/core/formula';
import { OpenXlsx, SavedXlsx } from '../../../../support/xlsx-edits';
import {
  rowsXml,
  type TestBook,
  type TestSheet,
  xlsxFile,
  TYPES,
  typesXml,
  relsXml,
  WORKSHEET_TYPE,
} from '../../../../support/xlsx-files';

const BOOK = 'xl/workbook.xml';
const sheetXml = (n: number): string => `xl/worksheets/sheet${n}.xml`;

const open = async (book: TestBook): Promise<OpenXlsx> =>
  OpenXlsx.open(await xlsxFile({ ...book, parts: { [TYPES]: typesXml(book.sheets.length), ...book.parts } }));
const openSheet = (
  xml: string,
  more: Partial<TestSheet> = {},
  book: Partial<TestBook> = {},
): Promise<OpenXlsx> => open({ sheets: [{ name: 'S', xml, ...more }], ...book });

const text = (value: string): string => `<c t="inlineStr"><is><t>${value}</t></is></c>`;
const n = (value: number): string => `<c><v>${value}</v></c>`;
const f = (formula: string, value = 0): string => `<c><f>${formula}</f><v>${value}</v></c>`;

const insertRows = ({ state, tab }: OpenXlsx, at: number, count = 1): boolean =>
  state.insertRows(tab, at, count);
const deleteRows = ({ state, tab }: OpenXlsx, at: number, count = 1): boolean =>
  state.deleteRows(tab, at, count);
const insertCols = ({ state, tab }: OpenXlsx, at: number, count = 1): boolean =>
  state.insertCols(tab, at, count);
const deleteCols = ({ state, tab }: OpenXlsx, at: number, count = 1): boolean =>
  state.deleteCols(tab, at, count);
const moveRows = ({ state, tab }: OpenXlsx, from: number, count: number, to: number): boolean =>
  state.moveAxis(tab, 'row', from, count, to);
const moveCols = ({ state, tab }: OpenXlsx, from: number, count: number, to: number): boolean =>
  state.moveAxis(tab, 'col', from, count, to);

/** What is written, once `change` is made and nothing is lost by saving it. */
async function saved(book: OpenXlsx, ...changes: Array<(book: OpenXlsx) => unknown>): Promise<SavedXlsx> {
  for (const change of changes) {
    expect(change(book)).toBeTruthy();
  }
  expect(await book.losses()).toEqual([]);
  return book.save();
}

/** What `change` keeps from being written. */
async function blocked(book: OpenXlsx, change: (book: OpenXlsx) => unknown): Promise<string[]> {
  expect(change(book)).toBeTruthy();
  const [first, ...losses] = await book.losses();
  expect(first).toBe('blocked');
  await expect(book.save()).rejects.toThrow('nothing was written');
  book.state.undo(book.tab);
  expect(await book.losses()).toEqual([]);
  return losses;
}

/** The elements of the file after the cells, or the one of them with this name. */
const beside = (file: SavedXlsx, sheet = 1): string =>
  /<\/sheetData>(.*)<\/worksheet>/s.exec(file.sheet(sheet))![1];

describe('rows and columns saved into an .xlsx file', () => {
  const xml = rowsXml([
    [text('a'), n(1), f('B1*2', 2)],
    [text('b'), n(2), f('B2*2', 4)],
    [text('c'), n(3), f('SUM(B1:B3)', 6)],
  ]);

  it('inserts, deletes and moves rows with their cells and formulas', async () => {
    const inserted = await saved(await openSheet(xml), (book) => insertRows(book, 1));
    expect(inserted.changed().sort()).toEqual([BOOK, sheetXml(1)]);
    expect(inserted.cells()).toBe(
      '<row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="B1"><v>1</v></c><c r="C1"><f>B1*2</f><v>2</v></c></row>' +
        '<row r="3"><c r="A3" t="inlineStr"><is><t>b</t></is></c><c r="B3"><v>2</v></c><c r="C3"><f>B3*2</f><v>4</v></c></row>' +
        '<row r="4"><c r="A4" t="inlineStr"><is><t>c</t></is></c><c r="B4"><v>3</v></c><c r="C4"><f>SUM(B1:B4)</f><v>6</v></c></row>',
    );
    const deleted = await saved(await openSheet(xml), (book) => deleteRows(book, 0));
    expect(deleted.cells()).toBe(
      '<row r="1"><c r="A1" t="inlineStr"><is><t>b</t></is></c><c r="B1"><v>2</v></c><c r="C1"><f>B1*2</f><v>4</v></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>c</t></is></c><c r="B2"><v>3</v></c><c r="C2"><f>SUM(B1:B2)</f><v>5</v></c></row>',
    );
    const moved = await saved(await openSheet(xml), (book) => moveRows(book, 1, 1, 0));
    expect(moved.cells()).toBe(
      '<row r="1"><c r="A1" t="inlineStr"><is><t>b</t></is></c><c r="B1"><v>2</v></c><c r="C1"><f>B1*2</f><v>4</v></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>a</t></is></c><c r="B2"><v>1</v></c><c r="C2"><f>B2*2</f><v>2</v></c></row>' +
        '<row r="3"><c r="A3" t="inlineStr"><is><t>c</t></is></c><c r="B3"><v>3</v></c><c r="C3"><f>SUM(B1:B3)</f><v>6</v></c></row>',
    );
  });

  it('inserts, deletes and moves columns, whose cells stay in order', async () => {
    const book = await openSheet(xml);
    const file = await saved(
      book,
      (now) => insertCols(now, 1),
      (now) => moveCols(now, 3, 1, 0),
      (now) => deleteCols(now, 1),
    );
    expect(file.cells()).toBe(
      '<row r="1"><c r="A1"><f>C1*2</f><v>2</v></c><c r="C1"><v>1</v></c></row>' +
        '<row r="2"><c r="A2"><f>C2*2</f><v>4</v></c><c r="C2"><v>2</v></c></row>' +
        '<row r="3"><c r="A3"><f>SUM(C1:C3)</f><v>6</v></c><c r="C3"><v>3</v></c></row>',
    );
  });

  it('writes what was typed into new rows, and goes on from what it saved', async () => {
    const book = await openSheet(xml);
    insertRows(book, 1);
    book.type({ A2: 'new', B2: '10', C2: '=B2+1' });
    const first = await saved(book);
    expect(first.cells()).toContain(
      '<row r="2"><c r="A2" t="inlineStr"><is><t>new</t></is></c><c r="B2"><v>10</v></c><c r="C2"><f>B2+1</f><v>11</v></c></row>',
    );
    expect(first.cells()).toContain('<f>SUM(B1:B4)</f><v>16</v>');
    const second = await saved(book, (now) => deleteRows(now, 2));
    expect((await second.back()).input('C3')).toBe('=SUM(B1:B3)');
    const third = await saved(book, (now) => insertRows(now, 2));
    expect((await third.back()).input('C4')).toBe('=SUM(B1:B4)');
  });

  it('writes the same bytes when a change of places is taken back', async () => {
    const book = await openSheet(xml);
    const before = book.original.bytes;
    insertRows(book, 1);
    moveRows(book, 0, 1, 3);
    book.state.undo(book.tab);
    book.state.undo(book.tab);
    expect((await saved(book)).bytes).toBe(before);
  });

  it('takes a deletion back after it was saved, with what had followed it', async () => {
    const rules =
      '<conditionalFormatting sqref="B1:B3"><cfRule type="expression" priority="1"><formula>B1&gt;2</formula></cfRule></conditionalFormatting>';
    const book = await openSheet(`${xml}${rules}`);
    const first = new SavedXlsx(book.original.bytes, book.original.bytes);
    // The last row of the sum and of the rule goes with the row deleted.
    const deleted = await saved(book, (book) => deleteRows(book, 0));
    expect(deleted.cells()).toContain('<f>SUM(B1:B2)</f>');
    expect(beside(deleted)).toContain('sqref="B1:B2"');
    const back = await saved(book, ({ state, tab }) => state.undo(tab));
    expect(back.cells()).toBe(first.cells());
    expect(beside(back)).toBe(beside(first));
  });

  it('keeps the settings of rows and columns with them', async () => {
    const book = await openSheet(
      '<dimension ref="A1:C4"/><sheetFormatPr defaultRowHeight="15"/>' +
        '<cols><col min="1" max="2" width="20" customWidth="1"/><col min="3" max="16384" width="9" style="0"/></cols>' +
        '<sheetData><row r="1" spans="1:3" ht="30" customHeight="1"><c r="A1"><v>1</v></c><c r="C1"><v>2</v></c></row>' +
        '<row r="3" outlineLevel="1"><c r="A3"><v>3</v></c></row><row r="4" outlineLevel="1"><c r="A4"><v>4</v></c></row></sheetData>',
    );
    const file = await saved(
      book,
      (now) => insertCols(now, 1),
      (now) => insertRows(now, 0),
      (now) => insertRows(now, 4),
    );
    expect(file.sheet()).toContain('<dimension ref="A2:D6"/>');
    expect(file.sheet()).toContain(
      '<cols><col min="1" max="1" width="20" customWidth="1"/><col min="3" max="3" width="20" customWidth="1"/>' +
        '<col min="4" max="16384" width="9" style="0"/></cols>',
    );
    // The new row inside the group is one of it.
    expect(file.cells()).toBe(
      '<row r="2" ht="30" customHeight="1"><c r="A2"><v>1</v></c><c r="D2"><v>2</v></c></row><row r="4" outlineLevel="1"><c r="A4"><v>3</v></c></row>' +
        '<row r="5" outlineLevel="1"/><row r="6" outlineLevel="1"><c r="A6"><v>4</v></c></row>',
    );
  });

  it('gives references to deleted cells up, with the results of the formulas', async () => {
    const book = await openSheet(rowsXml([[n(1), f('A2+1', 3)], [n(2)], [n(3)]]));
    const file = await saved(book, (now) => deleteRows(now, 1));
    expect(file.cells()).toContain('<c r="B1" t="e"><f>#REF!+1</f><v>#REF!</v></c>');
  });

  it('leaves a file alone whose cells have no place left', async () => {
    const book = await openSheet(
      '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="XFD1"><v>9</v></c></row></sheetData>',
    );
    expect(await blocked(book, (now) => insertCols(now, 0))).toEqual(['pushedOut: 1 at S!XFD1']);
  });
});

describe('formulas of several cells whose rows or columns moved', () => {
  const shared = (cells: ReadonlyArray<readonly [formula: string, value: number]>): string =>
    rowsXml(
      cells.map(([formula, value], i) => [
        n(i + 1),
        `<c><f t="shared" si="0"${i === 0 ? ` ref="B1:B${cells.length}"` : ''}>${formula}</f><v>${value}</v></c>`,
      ]),
    ).replace(/<f([^>]*)><\/f>/g, '<f$1/>');

  it('share one again on each side of a new row', async () => {
    const book = await openSheet(
      shared([
        ['A1*2', 2],
        ['', 4],
        ['', 6],
        ['', 8],
      ]),
    );
    const file = await saved(book, (now) => insertRows(now, 2));
    expect(file.cells()).toBe(
      '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><f t="shared" ref="B1:B5" si="0">A1*2</f><v>2</v></c></row>' +
        '<row r="2"><c r="A2"><v>2</v></c><c r="B2"><f t="shared" si="0"></f><v>4</v></c></row>' +
        '<row r="4"><c r="A4"><v>3</v></c><c r="B4"><f t="shared" si="0"></f><v>6</v></c></row>' +
        '<row r="5"><c r="A5"><v>4</v></c><c r="B5"><f t="shared" si="0"></f><v>8</v></c></row>',
    );
    expect((await file.back()).input('B5')).toBe('=A5*2');
  });

  it('get their own where they are no longer copies of each other', async () => {
    const book = await openSheet(
      shared([
        ['SUM(A1:A2)', 3],
        ['', 5],
        ['', 7],
        ['', 4],
      ]),
    );
    const file = await saved(book, (now) => insertRows(now, 2));
    const back = await file.back();
    expect(['B1', 'B2', 'B4', 'B5'].map((cell) => back.input(cell))).toEqual([
      '=SUM(A1:A2)',
      '=SUM(A2:A4)',
      '=SUM(A4:A5)',
      '=SUM(A5:A6)',
    ]);
    expect(book.doc.activeSheet.getValue(1, 1)).toBe('=SUM(A2:A4)');
  });

  it('keep an array of a fixed size whole or keep the file from being written', async () => {
    const xml = rowsXml([
      [n(1), '<c><f t="array" ref="B1:B2">A1:A2*2</f><v>2</v></c>'],
      [n(2), n(4)],
      [n(3)],
    ]);
    const book = await openSheet(xml);
    const file = await saved(book, (now) => insertRows(now, 0));
    expect(file.cells()).toContain('<c r="B2"><f t="array" ref="B2:B3">A2:A3*2</f>');
    expect(await blocked(await openSheet(xml), (now) => insertRows(now, 1))).toEqual([
      'arrayMoved: 1 at S!B1',
    ]);
    expect(await blocked(await openSheet(xml), (now) => deleteRows(now, 1))).toEqual([
      'arrayMoved: 1 at S!B1',
    ]);
  });

  it('fill an array that follows its result anew', async () => {
    const book = await openSheet(
      rowsXml([
        [n(3), '<c cm="1"><f t="array" ref="B1:B3">_xlfn._xlws.SORT(A1:A3)</f><v>1</v></c>'],
        [n(1), n(2)],
        [n(2), '<c s="0"><v>3</v></c>'],
      ]),
    );
    const file = await saved(book, (now) => insertRows(now, 1));
    const { doc } = await file.back();
    expect([0, 1, 2, 3, 4].map((row) => formatValue(doc.evaluateInSheet(doc.sheets[0], row, 1)))).toEqual(
      [0, 1, 2, 3, 4].map((row) => formatValue(book.doc.evaluateInSheet(book.doc.activeSheet, row, 1))),
    );
    expect(file.cells()).toContain('<c r="B1" cm="1"><f t="array" ref="B1:B4">_xlfn._xlws.SORT(A1:A4)</f>');
    // Moved away from where its result was, it leaves nothing there.
    const away = await saved(book, (now) => moveRows(now, 0, 1, 4));
    expect(away.cells()).toContain('<c r="B4" cm="1"><f t="array" ref="B4');
    expect(away.cells()).toContain('<row r="3"><c r="A3"><v>2</v></c><c r="B3"/></row>');
  });
});

describe('what lies over the cells, when their rows and columns move', () => {
  const grid = rowsXml(
    Array.from({ length: 6 }, (_, r) => Array.from({ length: 4 }, (_, c) => n(r * 4 + c))),
  );

  it('keeps merged cells, unless they would come apart', async () => {
    const book = await openSheet(
      `${grid}<mergeCells count="3"><mergeCell ref="A1:B1"/><mergeCell ref="A3:A4"/><mergeCell ref="C5:D6"/></mergeCells>`,
    );
    expect(moveRows(book, 2, 1, 0)).toBe(false);
    const file = await saved(
      book,
      (now) => insertRows(now, 3),
      (now) => insertCols(now, 0),
      (now) => deleteCols(now, 2),
      (now) => moveRows(now, 5, 2, 0),
    );
    // A1:B1 has one cell left, which is not merged.
    expect(beside(file)).toBe(
      '<mergeCells count="2"><mergeCell ref="B5:B7"/><mergeCell ref="C1:D2"/></mergeCells>',
    );
  });

  it('writes nothing while merged cells the app does not show come apart', async () => {
    // The format does not allow blocks that overlap, so only the first is one in the app.
    const book = await openSheet(
      `${grid}<mergeCells count="2"><mergeCell ref="A1:B2"/><mergeCell ref="B2:C3"/></mergeCells>`,
    );
    expect(book.doc.activeSheet.merges).toHaveLength(1);
    expect(await blocked(book, (now) => moveRows(now, 2, 1, 5))).toEqual(['mergedMoved: 1 at S!B2']);
  });

  it('keeps rules over their cells, with the formulas for the first of them', async () => {
    const book = await openSheet(
      `${grid}<conditionalFormatting sqref="A2:A4 C1"><cfRule type="expression" priority="1"><formula>A2&gt;$B$1</formula></cfRule>` +
        '<cfRule type="colorScale" priority="2"><colorScale><cfvo type="formula" val="$B$1"/><cfvo type="max"/><color rgb="FFFFFFFF"/><color rgb="FF00FF00"/></colorScale></cfRule></conditionalFormatting>' +
        '<dataValidations count="2"><dataValidation type="whole" sqref="B2"><formula1>A2</formula1><formula2>10</formula2></dataValidation>' +
        '<dataValidation type="list" sqref="D1:D6"><formula1>$A$1:$A$3</formula1></dataValidation></dataValidations>',
    );
    const file = await saved(
      book,
      (now) => insertRows(now, 0),
      (now) => deleteRows(now, 2),
    );
    expect(beside(file)).toBe(
      '<conditionalFormatting sqref="A3:A4 C2"><cfRule type="expression" priority="1"><formula>A3&gt;$B$2</formula></cfRule>' +
        '<cfRule type="colorScale" priority="2"><colorScale><cfvo type="formula" val="$B$2"/><cfvo type="max"/><color rgb="FFFFFFFF"/><color rgb="FF00FF00"/></colorScale></cfRule></conditionalFormatting>' +
        '<dataValidations count="1"><dataValidation type="list" sqref="D2:D6"><formula1>$A$2:$A$3</formula1></dataValidation></dataValidations>',
    );
  });

  it('keeps a filter with its columns until its first row goes', async () => {
    const filter =
      '<autoFilter ref="A1:D6"><filterColumn colId="1"><filters><filter val="5"/></filters></filterColumn><filterColumn colId="3"><top10 val="2"/></filterColumn>' +
      '<sortState ref="A2:D6"><sortCondition ref="B2:B6"/></sortState></autoFilter>';
    const names =
      '<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">S!$A$1:$D$6</definedName></definedNames>';
    const cells = `<sheetPr filterMode="1"/>${grid.replace('<row r="3">', '<row r="3" hidden="1">')}`;
    const book = await openSheet(`${cells}${filter}`, {}, { after: names });
    const file = await saved(
      book,
      (now) => insertRows(now, 0),
      (now) => insertCols(now, 1),
      (now) => deleteCols(now, 4),
    );
    expect(beside(file)).toBe(
      '<autoFilter ref="A2:D7"><filterColumn colId="2"><filters><filter val="5"/></filters></filterColumn>' +
        '<sortState ref="A3:D7"><sortCondition ref="C3:C7"/></sortState></autoFilter>',
    );
    expect(file.part(BOOK)).toContain('hidden="1">S!$A$2:$D$7</definedName>');
    const gone = await openSheet(`${cells}${filter}`, {}, { after: names });
    deleteRows(gone, 0);
    const without = await gone.save();
    expect(beside(without)).toBe('');
    expect(without.sheet()).toContain('<sheetPr/>');
    expect(without.cells()).not.toContain('hidden');
    expect(without.part(BOOK)).not.toContain('definedName');
  });

  it('keeps links, page breaks, sparklines and what is selected with their cells', async () => {
    const book = await openSheet(
      '<sheetViews><sheetView workbookViewId="0"><selection activeCell="B2" sqref="A1:C3"/></sheetView></sheetViews>' +
        `${grid}<hyperlinks><hyperlink ref="A2" location="S!A4"/><hyperlink ref="B4" location="T!A1"/></hyperlinks>` +
        '<rowBreaks count="2" manualBreakCount="2"><brk id="3" max="16383" man="1"/><brk id="4" max="16383" man="1"/></rowBreaks>' +
        '<ignoredErrors><ignoredError sqref="A1:A6 C2" numberStoredAsText="1"/></ignoredErrors>' +
        '<extLst><ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}"><x14:sparklineGroups xmlns:x14="x" xmlns:xm="m"><x14:sparklineGroup><x14:sparklines>' +
        '<x14:sparkline><xm:f>S!A2:C2</xm:f><xm:sqref>D2</xm:sqref></x14:sparkline><x14:sparkline><xm:f>S!A4:C4</xm:f><xm:sqref>D4</xm:sqref></x14:sparkline>' +
        '</x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>',
    );
    const file = await saved(
      book,
      (now) => deleteRows(now, 3),
      (now) => insertRows(now, 0),
    );
    expect(file.sheet()).toContain('<selection activeCell="B3" sqref="A2:C4"/>');
    expect(beside(file)).toBe(
      // The link led to the row below the deleted one from then on, which the insertion moved down.
      '<hyperlinks><hyperlink ref="A3" location="S!A5"/></hyperlinks>' +
        '<rowBreaks count="1" manualBreakCount="1"><brk id="4" max="16383" man="1"/></rowBreaks>' +
        '<ignoredErrors><ignoredError sqref="A2:A6 C3" numberStoredAsText="1"/></ignoredErrors>' +
        '<extLst><ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}"><x14:sparklineGroups xmlns:x14="x" xmlns:xm="m"><x14:sparklineGroup><x14:sparklines>' +
        '<x14:sparkline><xm:f>S!A3:C3</xm:f><xm:sqref>D3</xm:sqref></x14:sparkline>' +
        '</x14:sparklines></x14:sparklineGroup></x14:sparklineGroups></ext></extLst>',
    );
  });

  it('keeps names, the print area and titles about the same cells', async () => {
    const names = (area: string, titles: string, total: string): string =>
      `<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">${area}</definedName>` +
      `<definedName name="_xlnm.Print_Titles" localSheetId="0">${titles}</definedName><definedName name="Total">${total}</definedName></definedNames>`;
    const book = await openSheet(
      rowsXml([[n(1), n(0)], [n(2)], [n(3)], [f('Total+1', 4)]]),
      {},
      { after: names('S!$A$1:$C$3', 'S!$A:$A,S!$1:$1', 'S!$A$3') },
    );
    const file = await saved(book, (now) => insertRows(now, 0));
    expect(file.part(BOOK)).toContain(names('S!$A$2:$C$4', 'S!$A:$A,S!$2:$2', 'S!$A$4'));
    expect(file.cells()).toContain('<c r="A5"><f>Total+1</f><v>4</v></c>');
    const gone = await saved(book, (now) => deleteCols(now, 0));
    expect(gone.part(BOOK)).toContain(names('S!$A$2:$B$4', 'S!$2:$2', '#REF!'));
  });
});

describe('tables whose rows and columns move', () => {
  const TABLE = 'xl/tables/table1.xml';
  const tableXml = (ref: string, inside: string, attrs = ''): string =>
    `<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="Sales" displayName="Sales" ref="${ref}"${attrs}>${inside}</table>`;
  const COLUMNS =
    '<autoFilter ref="A2:C4"/><tableColumns count="3"><tableColumn id="1" name="Item"/><tableColumn id="2" name="Qty"/>' +
    '<tableColumn id="3" name="Twice"><calculatedColumnFormula>Sales[[#This Row],[Qty]]*2</calculatedColumnFormula></tableColumn></tableColumns>';
  const table = (inside = COLUMNS, attrs = ''): Promise<OpenXlsx> =>
    openSheet(
      rowsXml([
        [f('SUM(Sales[Qty])', 3)],
        [text('Item'), text('Qty'), text('Twice')],
        [text('a'), n(1), f('Sales[[#This Row],[Qty]]*2', 2)],
        [text('b'), n(2), f('Sales[[#This Row],[Qty]]*2', 4)],
        [n(9)],
      ]) + '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>',
      { rels: [['rId1', 'table', '../tables/table1.xml']] },
      { parts: { [TABLE]: tableXml('A2:C4', inside, attrs) } },
    );

  it('grows by the rows inserted in it, and goes with its cells', async () => {
    const book = await table();
    insertRows(book, 3);
    insertRows(book, 0);
    book.type({ A5: 'new', B5: '5' });
    const file = await saved(book);
    expect(file.part(TABLE)).toBe(tableXml('A3:C6', COLUMNS.replace('A2:C4', 'A3:C6')));
    expect(file.cells()).toContain('<c r="A2"><f>SUM(Sales[Qty])</f><v>8</v></c>');
    expect(book.doc.activeSheet.getValue(1, 0)).toBe('=SUM($B$4:$B$6)');
  });

  it('names new columns after their header cells, and gives them one', async () => {
    const book = await table();
    insertCols(book, 1, 2);
    book.type({ B2: 'Price' });
    const file = await saved(book);
    expect(file.part(TABLE)).toBe(
      tableXml(
        'A2:E4',
        COLUMNS.replace('A2:C4', 'A2:E4')
          .replace('count="3"', 'count="5"')
          .replace(
            '<tableColumn id="2"',
            '<tableColumn id="4" name="Price"/><tableColumn id="5" name="列1"/><tableColumn id="2"',
          ),
      ),
    );
    const back = await file.back();
    expect(['A2', 'B2', 'C2', 'D2', 'E2'].map((cell) => back.input(cell))).toEqual([
      'Item',
      'Price',
      '列1',
      'Qty',
      'Twice',
    ]);
  });

  it('says so when a header cell of a new column holds what a table cannot be given', async () => {
    const book = await table();
    insertCols(book, 1, 2);
    book.type({ B2: 'qty', C2: '=1+1' });
    expect(await book.losses()).toEqual(['formula: 1 at S!C2', 'tableHeader: 1 at S!B2']);
    expect((await book.save()).part(TABLE)).toContain(
      '<tableColumn id="4" name="qty2"/><tableColumn id="5" name="2"/>',
    );
  });

  it('gives up references to columns that are gone, and goes when nothing of it is left', async () => {
    const file = await saved(await table(), (now) => deleteCols(now, 1));
    expect(file.part(TABLE)).toBe(
      tableXml(
        'A2:B4',
        '<autoFilter ref="A2:B4"/><tableColumns count="2"><tableColumn id="1" name="Item"/><tableColumn id="3" name="Twice">' +
          '<calculatedColumnFormula>#REF!*2</calculatedColumnFormula></tableColumn></tableColumns>',
      ),
    );
    expect(file.cells()).toContain('<f>SUM(#REF!)</f>');
    const none = await saved(await table(), (now) => deleteRows(now, 1, 3));
    expect(none.part(TABLE)).toBeUndefined();
    expect(beside(none)).toBe('');
    expect(none.part('xl/worksheets/_rels/sheet1.xml.rels')).not.toContain('<Relationship ');
    expect(none.cells()).toContain('<f>SUM(#REF!)</f>');
  });

  it('is moved whole, and by rows and columns inside it', async () => {
    const away = await saved(await table(), (now) => moveRows(now, 1, 3, 0));
    expect(away.part(TABLE)).toContain('ref="A1:C3"><autoFilter ref="A1:C3"/>');
    const inside = await saved(
      await table(),
      (now) => moveRows(now, 3, 1, 2),
      (now) => moveCols(now, 1, 1, 3),
    );
    expect(inside.part(TABLE)).toContain(
      'ref="A2:C4"><autoFilter ref="A2:C4"/><tableColumns count="3"><tableColumn id="1" name="Item"/><tableColumn id="3"',
    );
    expect((await inside.back()).input('B3')).toBe('=$C3*2');
  });

  it('goes on without the header, the totals or the data that were deleted', async () => {
    const headless = await saved(await table(), (now) => deleteRows(now, 1));
    expect(headless.part(TABLE)).toBe(
      tableXml('A2:C3', COLUMNS.replace('<autoFilter ref="A2:C4"/>', ''), ' headerRowCount="0"'),
    );
    // A header row that is moved away is no header.
    const away = await saved(await table(), (now) => moveRows(now, 1, 1, 5));
    expect(away.part(TABLE)).toContain(' ref="A2:C3" headerRowCount="0"><tableColumns');
    expect((await away.back()).input('A1')).toBe('=SUM($B$2:$B$3)');
    const totals = await table(COLUMNS.replace('A2:C4', 'A2:C3'), ' totalsRowCount="1"');
    const summed = await saved(totals, (now) => deleteRows(now, 3));
    expect(summed.part(TABLE)).toBe(tableXml('A2:C3', COLUMNS.replace('A2:C4', 'A2:C3')));
  });

  it('is only its cells when no row is left for its data', async () => {
    const book = await table();
    deleteRows(book, 2, 2);
    expect(await book.losses()).toEqual(['table: 1 at S!A2']);
    const file = await book.save();
    expect(file.part(TABLE)).toBeUndefined();
    expect(beside(file)).toBe('');
    expect(file.cells()).toContain('<f>SUM(#REF!)</f>');
  });

  it('keeps the file from being written when its columns come from a query', async () => {
    const query = (): Promise<OpenXlsx> => table(COLUMNS, ' tableType="queryTable"');
    expect(await blocked(await query(), (now) => insertCols(now, 1))).toEqual(['tableMoved: 1 at S!A2']);
    expect(await blocked(await query(), (now) => deleteRows(now, 1))).toEqual(['tableMoved: 1 at S!A2']);
    expect((await saved(await query(), (now) => insertRows(now, 0))).part(TABLE)).toContain('ref="A3:C5"');
  });
});

describe('looks and comments of cells that are deleted', () => {
  it('go with the cells, and are not counted as changes of their own', async () => {
    const styles =
      '<fonts count="2"><font/><font><b/></font></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs>';
    const book = await openSheet(
      '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="B1" s="1"><v>2</v></c></row><row r="2"><c r="A2" s="1"><v>3</v></c><c r="B2"><v>4</v></c></row></sheetData>',
      { rels: [['rId1', 'comments', '../comments1.xml']] },
      {
        styles,
        parts: {
          'xl/comments1.xml':
            '<comments><authors/><commentList><comment ref="A2" authorId="0"><text><t>hi</t></text></comment></commentList></comments>',
        },
      },
    );
    expect(book.doc.activeSheet.getStyle(1, 0)).toEqual({ bold: true });
    for (const change of [deleteRows, deleteCols]) {
      expect(change(book, 1)).toBe(true);
      expect(await book.losses()).toEqual([]);
      book.state.undo(book.tab);
      expect(await book.losses()).toEqual([]);
      expect((await book.save()).changed()).toEqual([]);
    }
    const file = await saved(book, (now) => deleteRows(now, 1));
    expect(file.changed()).toEqual(expect.arrayContaining([sheetXml(1), 'xl/comments1.xml']));
    expect(file.changed()).not.toContain('xl/styles.xml');
    expect(file.cells()).toBe('<row r="1"><c r="A1"><v>1</v></c><c r="B1" s="1"><v>2</v></c></row>');
  });
});

describe('worksheets saved into an .xlsx file', () => {
  const names =
    '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">One!$A$1</definedName><definedName name="_xlnm.Print_Area" localSheetId="2">Three!$A$1</definedName><definedName name="Rate">Two!$A$1</definedName></definedNames>';
  const three = (more: Partial<TestBook> = {}): Promise<OpenXlsx> =>
    open({
      sheets: [
        { name: 'One', xml: rowsXml([[n(1), f('Two!A1+Rate', 4)]]) },
        { name: 'Two', xml: rowsXml([[n(2)]]) },
        { name: 'Three', xml: rowsXml([[n(3), f('One!A1', 1)]]) },
      ],
      before: '<bookViews><workbookView activeTab="1"/></bookViews>',
      after: names,
      ...more,
    });
  const listed = (file: SavedXlsx): string => /<sheets>(.*)<\/sheets>/s.exec(file.part(BOOK))![1];
  const add = ({ state, tab }: OpenXlsx, name: string): unknown => state.addSheet(tab, name);
  const remove = ({ state, tab, doc }: OpenXlsx, at: number): boolean =>
    state.deleteSheet(tab, doc.sheets[at].id);
  const rename = ({ state, tab, doc }: OpenXlsx, at: number, name: string): boolean =>
    state.renameSheet(tab, doc.sheets[at].id, name);
  const moveSheet = ({ state, tab, doc }: OpenXlsx, at: number, to: number): boolean =>
    state.moveSheet(tab, doc.sheets[at].id, to);

  it('adds one, with its cells, to every list of them', async () => {
    const book = await three();
    add(book, 'New & "old"');
    book.type({ B2: '=One!A1+1', A1: 'x' });
    const file = await saved(book);
    expect(file.changed().sort()).toEqual([TYPES, 'xl/_rels/workbook.xml.rels', BOOK, sheetXml(4)]);
    expect(file.part(TYPES)).toContain(
      `<Override PartName="/${sheetXml(4)}" ContentType="${WORKSHEET_TYPE}"/></Types>`,
    );
    expect(listed(file)).toContain(
      '<sheet name="New &amp; &quot;old&quot;" sheetId="4" r:id="rId6"/><sheet name="Three"',
    );
    expect(file.sheet(4)).toMatch(
      /^<\?xml [^>]*>\s*<worksheet xmlns="[^"]*main"><dimension ref="A1:B2"\/><sheetFormatPr defaultColWidth="[\d.]+" defaultRowHeight="15"\/>/,
    );
    expect(file.cells(4)).toBe(
      `<row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c></row><row r="2"><c r="B2"><f>'One'!A1+1</f><v>2</v></c></row>`,
    );
    // The next save finds it in the file.
    book.type({ A1: 'y' });
    const next = await saved(book);
    expect(next.changed()).toEqual([sheetXml(4)]);
    expect((await next.back()).doc.sheets.map(({ name }) => name)).toEqual([
      'One',
      'Two',
      'New & "old"',
      'Three',
    ]);
  });

  it('gives a new one a part of its own where the file still lists some that are gone', async () => {
    const sheets = ['One', 'Two', 'Three'].map((name) => ({ name, xml: rowsXml([[n(1)]]) }));
    const gone = { [`/${sheetXml(4)}`]: WORKSHEET_TYPE, '/xl/worksheets/Sheet5.xml': WORKSHEET_TYPE };
    const book = await open({
      sheets,
      parts: { [TYPES]: typesXml(3, gone), 'xl/worksheets/_rels/sheet4.xml.rels': relsXml([]) },
    });
    add(book, 'New');
    const file = await saved(book);
    // The fourth has relationships that would be the new one's, and the fifth is listed once.
    expect(file.changed()).toContain(sheetXml(5));
    expect(file.part(TYPES).match(/sheet5\.xml/gi)).toHaveLength(1);
    expect((await file.back()).doc.sheets.map(({ name }) => name)).toContain('New');
  });

  it('writes a copy of one with its looks', async () => {
    const book = await three();
    const { state, tab, doc } = book;
    const style = { bold: true, backgroundColor: '#ffff00' };
    state.pushEntry(tab, {
      label: 'x',
      ops: [{ type: 'styles', changes: [{ row: 0, col: 0, before: null, after: style }] }],
    });
    const file = await saved(book, () => state.duplicateSheet(tab, doc.sheets[1].id, 'Copy'));
    const { doc: back } = await file.back();
    expect(back.sheets.map(({ name }) => name)).toEqual(['One', 'Two', 'Copy', 'Three']);
    expect(back.sheets[2].getStyle(0, 0)).toEqual(back.sheets[1].getStyle(0, 0));
    expect(back.sheets[2].getValue(0, 0)).toBe('2');
  });

  it('takes one away with what only it had, and gives up what named it', async () => {
    const comments = 'xl/comments1.xml';
    const book = await three({
      sheets: [
        { name: 'One', xml: rowsXml([[n(1), f('Two!A1+Rate', 4)]]) },
        { name: 'Two', xml: rowsXml([[n(2)]]), rels: [['rId1', 'comments', '../comments1.xml']] },
        { name: 'Three', xml: rowsXml([[n(3), f('One!A1', 1)]]) },
      ],
      parts: {
        [TYPES]: typesXml(3, { [`/${comments}`]: 'application/comments' }),
        [comments]: '<comments><authors/><commentList/></comments>',
      },
    });
    const file = await saved(book, (now) => remove(now, 1));
    expect(file.changed()).toEqual(
      expect.arrayContaining([sheetXml(2), comments, 'xl/worksheets/_rels/sheet2.xml.rels']),
    );
    expect([file.sheet(2), file.part(comments)]).toEqual([undefined, undefined]);
    expect(file.part(TYPES)).toBe(typesXml(3).replace(/<Override PartName="[^"]*sheet2[^>]*>/, ''));
    expect(listed(file)).toBe(
      '<sheet name="One" sheetId="1" r:id="rId1"/><sheet name="Three" sheetId="3" r:id="rId3"/>',
    );
    expect(file.part(BOOK)).toContain('<workbookView activeTab="1"/>'); // the one after it
    expect(file.part(BOOK)).toContain(
      '<definedName name="_xlnm.Print_Area" localSheetId="1">Three!$A$1</definedName><definedName name="Rate">#REF!</definedName>',
    );
    expect(file.cells()).toContain('<c r="B1" t="e"><f>#REF!+Rate</f><v>#REF!</v></c>');
  });

  it('renames them wherever they are named', async () => {
    const file = await saved(
      await three(),
      (now) => rename(now, 1, "Year's end"),
      (now) => rename(now, 0, 'Uno'),
    );
    expect(file.changed().sort()).toEqual([BOOK, sheetXml(1), sheetXml(3)]);
    expect(listed(file)).toContain(
      '<sheet name="Uno" sheetId="1" r:id="rId1"/><sheet name="Year\'s end" sheetId="2"',
    );
    expect(file.part(BOOK)).toContain('localSheetId="0">Uno!$A$1</definedName>');
    expect(file.part(BOOK)).toContain("<definedName name=\"Rate\">'Year''s end'!$A$1</definedName>");
    expect(file.cells()).toContain("<f>'Year''s end'!A1+Rate</f>");
    expect(file.cells(3)).toContain('<f>Uno!A1</f>');
  });

  it('takes two that change their names with each other for what they are', async () => {
    const file = await saved(
      await three(),
      (now) => rename(now, 0, 'x'),
      (now) => rename(now, 1, 'One'),
      (now) => rename(now, 0, 'Two'),
    );
    expect(listed(file)).toContain(
      '<sheet name="Two" sheetId="1" r:id="rId1"/><sheet name="One" sheetId="2" r:id="rId2"/>',
    );
    expect([file.cells(), file.cells(3)].map((cells) => /<f>.*<\/f>/.exec(cells)![0])).toEqual([
      '<f>One!A1+Rate</f>',
      '<f>Two!A1</f>',
    ]);
  });

  it('lists them in another order, which the settings by their place follow', async () => {
    const file = await saved(await three(), (now) => moveSheet(now, 2, 0));
    expect(file.changed()).toEqual([BOOK]);
    expect(listed(file)).toBe(
      '<sheet name="Three" sheetId="3" r:id="rId3"/><sheet name="One" sheetId="1" r:id="rId1"/><sheet name="Two" sheetId="2" r:id="rId2"/>',
    );
    expect(file.part(BOOK)).toContain('<workbookView activeTab="2"/>');
    expect(file.part(BOOK)).toContain('localSheetId="1">One!$A$1<');
    expect(file.part(BOOK)).toContain('localSheetId="0">Three!$A$1<');
  });

  it('has no place for folders, but for the order they put worksheets in', async () => {
    const book = await three();
    const { state, tab, doc } = book;
    const [first, second, third] = doc.sheets.map(({ id }) => id);
    // Dropping a worksheet's tab next to another one goes through the folders, though there are none.
    const file = await saved(book, () => state.folders.placeSheet(tab, third, first, true));
    expect(listed(file).match(/name="\w+"/g)).toEqual(['name="Three"', 'name="One"', 'name="Two"']);
    state.folders.createFolder(tab, second, 'F');
    expect(await book.losses()).toEqual(['folder: 1']);
  });

  it('writes a name the format does not allow as one it does, and says so', async () => {
    const book = await three();
    expect(rename(book, 0, 'a/b')).toBe(true);
    expect(await book.losses()).toEqual(['sheetName: 1 at a/b']);
    const file = await book.save();
    const name = /<sheet name="([^"]*)" sheetId="1"/.exec(file.part(BOOK))![1];
    expect(name).not.toMatch(/[\\/?*[\]:]/);
    // Asked once: the name in the file stays as it was written.
    book.type({ A1: '5' });
    expect(await book.losses()).toEqual([]);
    expect(listed(await book.save())).toContain(`<sheet name="${name}" sheetId="1"`);
  });

  it('keeps sheets that are no worksheets behind the ones they followed', async () => {
    const dialog = 'xl/dialogsheets/sheet1.xml';
    const book = await three({
      parts: {
        [dialog]: '<dialogsheet><sheetViews/></dialogsheet>',
        'xl/_rels/workbook.xml.rels':
          '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
          [1, 2, 3]
            .map(
              (id) =>
                `<Relationship Id="rId${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${id}.xml"/>`,
            )
            .join('') +
          '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/dialogsheet" Target="dialogsheets/sheet1.xml"/></Relationships>',
        [BOOK]:
          '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
          '<bookViews><workbookView firstSheet="1"/></bookViews><sheets><sheet name="One" sheetId="1" r:id="rId1"/><sheet name="Dialog" sheetId="9" r:id="rId9"/>' +
          '<sheet name="Two" sheetId="2" r:id="rId2"/><sheet name="Three" sheetId="3" state="hidden" r:id="rId3"/></sheets></workbook>',
      },
    });
    moveSheet(book, 0, 1);
    add(book, 'dialog');
    expect(await book.losses()).toEqual(['sheetName: 1 at dialog']);
    const file = await book.save();
    const order = [...listed(file).matchAll(/name="([^"]*)"/g)].map((match) => match[1]);
    expect(order).toEqual(['Two', 'One', 'Dialog', 'dialog (2)', 'Three']);
    expect(file.part(BOOK)).toContain('activeTab="1"');
    expect(file.part(BOOK)).toContain('firstSheet="2"');
  });

  it('shows the last one that is left', async () => {
    const book = await open({
      sheets: [
        { name: 'One', xml: rowsXml([[n(1)]]) },
        { name: 'Two', xml: rowsXml([[n(2)]]), state: 'veryHidden' },
      ],
    });
    expect(remove(book, 0)).toBe(false); // the other one is hidden
    const file = await saved(
      book,
      ({ state, tab, doc }) => setSheetsHidden(state, tab, [doc.sheets[1].id], false),
      (now) => remove(now, 0),
    );
    expect(listed(file)).toBe('<sheet name="Two" sheetId="2" r:id="rId2"/>');
  });
});
