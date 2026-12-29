// SPDX-License-Identifier: MIT
/** Tables of an `.xlsx` file that the user made, changed, moved or took away, saved into the file. */
import { describe, expect, it } from 'vitest';
import { printAreaToText } from '../../../../src/core/workbook/print-area';
import { type SheetTable, type SheetTables, tidyTables } from '../../../../src/core/workbook/sheet/tables';
import { growTable } from '../../../../src/app/state/table-growth';
import { hasData } from '../../../../src/core/workbook/table/edit';
import type { TableLook } from '../../../../src/core/workbook/table/look';
import { numbers, OpenXlsx, place, type SavedXlsx } from '../../../support/xlsx-edits';
import {
  relsXml,
  rowsXml,
  SHEET_NS,
  type TestBook,
  TYPES,
  typesXml,
  xlsxFile,
} from '../../../support/xlsx-files';

const TABLE = 'xl/tables/table1.xml';
const text = (value: string): string => `<c t="inlineStr"><is><t>${value}</t></is></c>`;
const n = (value: number): string => `<c><v>${value}</v></c>`;
const f = (formula: string, value = 0): string => `<c><f>${formula}</f><v>${value}</v></c>`;
const MEDIUM_2 =
  '<tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/>';
const LOOK: TableLook = { header: { style: { bold: true, backgroundColor: '#ddeeff' } } };

const COLUMNS =
  '<tableColumns count="3"><tableColumn id="1" name="Item"/><tableColumn id="2" name="Qty"/>' +
  '<tableColumn id="3" name="Twice"><calculatedColumnFormula>Sales[[#This Row],[Qty]]*2</calculatedColumnFormula></tableColumn></tableColumns>';
const tableXml = (
  ref: string,
  columns = COLUMNS,
  attrs = '',
  filter = `<autoFilter ref="${ref}"/>`,
): string =>
  `<table xmlns="${SHEET_NS}" id="1" name="Sales" displayName="Sales" ref="${ref}"${attrs}>${filter}${columns}${MEDIUM_2}</table>`;

/** A worksheet with the table Sales over B2:D4 and formulas that name it, and a second one that does too. */
const book = (table = tableXml('B2:D4'), more: Partial<TestBook> = {}): TestBook => ({
  sheets: [
    {
      name: 'My S',
      xml:
        rowsXml([
          [f('SUM(Sales[Qty])', 3), n(0), n(0), n(0), n(0), n(0)],
          [n(1), text('Item'), text('Qty'), text('Twice'), n(0), n(0)],
          [n(2), text('a'), n(1), f('Sales[[#This Row],[Qty]]*2', 2), n(0), n(0)],
          [n(3), text('b'), n(2), f('Sales[[#This Row],[Qty]]*2', 4), n(0), n(0)],
          [n(4), text('Sum'), n(5), n(6), n(0), n(0)],
          [n(5), n(0), n(0), n(0), n(0), n(0)],
        ]) + '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>',
      rels: [['rId1', 'table', '../tables/table1.xml']],
    },
    { name: 'T', xml: rowsXml([[f('SUM(Sales[Twice])', 6), f('AREAS(Total)', 2)]]) },
  ],
  after: '<definedNames><definedName name="Total">Sales[[Qty]:[Twice]]</definedName></definedNames>',
  ...more,
  parts: { [TABLE]: table, ...more.parts },
});
const open = async (made: TestBook = book()): Promise<OpenXlsx> =>
  OpenXlsx.open(await xlsxFile({ ...made, parts: { [TYPES]: typesXml(made.sheets.length), ...made.parts } }));

/** The relationships of the workbook of {@link book}, with one more. */
const bookRels = (type: string, target: string): Record<string, string> => ({
  'xl/_rels/workbook.xml.rels': relsXml([
    ['rId1', 'worksheet', 'worksheets/sheet1.xml'],
    ['rId2', 'worksheet', 'worksheets/sheet2.xml'],
    ['rId9', type, target],
  ]),
});

const at = (from: string, to: string): Pick<SheetTable, 'top' | 'left' | 'bottom' | 'right'> => {
  const [[top, left], [bottom, right]] = [place(from), place(to)];
  return { top, left, bottom, right };
};
const NEW: Omit<SheetTable, 'top' | 'left' | 'bottom' | 'right'> = {
  ...{
    header: true,
    totals: false,
    rowBands: true,
    columnBands: false,
    firstColumn: false,
    lastColumn: false,
  },
  look: LOOK,
};
/** Give the worksheet shown other tables, as one step that can be undone. */
const give = ({ state, tab, doc }: OpenXlsx, change: (now: SheetTables) => SheetTable[]): void => {
  const { id: sheetId, tables: before, rowCount, columnCount } = doc.activeSheet;
  const after = tidyTables(change(before), rowCount, columnCount);
  state.pushEntry(tab, {
    label: 'history.setLink',
    sheetId,
    ops: [{ type: 'tables', before, after, sheetId }],
  });
};
const save = async (file: OpenXlsx, losses: string[] = []): Promise<SavedXlsx> => {
  expect(await file.losses()).toEqual(losses);
  return file.save();
};
/** `B2:D5+ Sales`: a table with totals; `-` for one without a header. */
const told = (list: SheetTables): string[] =>
  list.map((own) =>
    `${printAreaToText(own)}${own.header ? '' : '-'}${own.totals ? '+' : ''} ${own.name ?? ''}`.trimEnd(),
  );

describe('the header of a table of an .xlsx file', () => {
  it('names its columns, in every formula of the file', async () => {
    const file = await open();
    file.type({ C2: 'Pieces & more', D2: 'Double' });
    const saved = await save(file);
    expect(saved.part(TABLE)).toBe(
      tableXml(
        'B2:D4',
        COLUMNS.replace('name="Qty"', 'name="Pieces &amp; more"')
          .replace('name="Twice"', 'name="Double"')
          .replace('[Qty]', '[Pieces &amp; more]'),
      ),
    );
    expect(saved.cells()).toContain('<f>SUM(Sales[[Pieces &amp; more]])</f>');
    expect(saved.cells()).toContain('<f>Sales[[#This Row],[Pieces &amp; more]]*2</f>');
    expect(saved.cells(2)).toContain('<f>SUM(Sales[Double])</f>');
    expect(saved.part('xl/workbook.xml')).toContain('>Sales[[Pieces &amp; more]:[Double]]</definedName>');
    const back = await saved.back();
    expect(back.input('A1')).toBe('=SUM($C$3:$C$4)');
    expect(back.input('C2')).toBe('Pieces & more');
    // The next save has nothing to add.
    expect((await save(file.type({ F6: '1' }))).changed()).toEqual(['xl/worksheets/sheet1.xml']);
  });

  it('has a text for every column, and no two alike', async () => {
    const file = await open();
    file.type({ B2: '', C2: 'twice', D2: '2024' });
    const saved = await save(file, ['tableHeader: 1 at My S!B2']);
    expect(saved.part(TABLE)).toMatch(/name="列1".*name="twice".*name="2024"/s);
    const back = await saved.back();
    expect([back.input('B2'), back.input('C2'), back.input('D2')]).toEqual(['列1', 'twice', '="2024"']);
    const same = await open();
    same.type({ C2: 'ITEM', D2: '=1+1' });
    const kept = await save(same, ['formula: 1 at My S!D2', 'tableHeader: 1 at My S!C2']);
    expect(kept.part(TABLE)).toMatch(/name="Item".*name="ITEM2".*name="2"/s);
  });

  it('stays when it is typed as it was', async () => {
    const file = await open();
    file.type({ C2: 'x' }).type({ C2: 'Qty' });
    expect(await file.losses()).toEqual([]);
    expect((await file.save()).changed()).toEqual([]);
  });
});

describe('the totals of a table of an .xlsx file', () => {
  const totals = (): Promise<OpenXlsx> =>
    open(
      book(
        tableXml(
          'B2:D5',
          COLUMNS.replace('name="Item"', 'name="Item" totalsRowLabel="Sum"').replace(
            'name="Qty"',
            'name="Qty" totalsRowFunction="sum"',
          ),
          ' totalsRowCount="1"',
          '<autoFilter ref="B2:D4"/>',
        ),
      ),
    );

  it('are what is typed into them', async () => {
    const file = await totals();
    file.type({ B5: 'All', C5: '=MAX(C3:C4)' });
    const saved = await save(file);
    expect(saved.part(TABLE)).toContain(
      '<tableColumn id="1" name="Item" totalsRowLabel="All"/>' +
        '<tableColumn id="2" name="Qty" totalsRowFunction="custom"><totalsRowFormula>MAX(C3:C4)</totalsRowFormula></tableColumn>',
    );
    expect(saved.part(TABLE)).toContain('</calculatedColumnFormula></tableColumn>');
    expect((await saved.back()).input('C5')).toBe('=MAX(C3:C4)');
  });

  it('go on being right when they do not say what table they add up', async () => {
    const bare = book(
      tableXml(
        'B2:D5',
        COLUMNS.replace('Sales[[#This Row],[Qty]]', '[[#This Row],[Qty]]')
          .replace('name="Qty"', 'name="Qty" totalsRowFunction="custom"')
          .replace(
            'totalsRowFunction="custom"/>',
            'totalsRowFunction="custom"><totalsRowFormula>SUBTOTAL(109,[Qty])</totalsRowFormula></tableColumn>',
          ),
        ' totalsRowCount="1"',
        '<autoFilter ref="B2:D4"/>',
      ),
    );
    bare.sheets[0].xml = bare.sheets[0].xml.replace(
      '<c r="C5"><v>',
      '<c r="C5"><f>SUBTOTAL(109,[Qty])</f><v>',
    );
    const file = await open(bare);
    file.type({ F6: '1' });
    expect((await save(file)).cells()).toContain('<f>SUBTOTAL(109,[Qty])</f>');
    file.type({ C2: 'Pieces' });
    const saved = await save(file);
    expect(saved.cells()).toContain('<f>SUBTOTAL(109,Sales[Pieces])</f>');
    expect(saved.part(TABLE)).toContain(
      '<totalsRowFormula>SUBTOTAL(109,Sales[Pieces])</totalsRowFormula></tableColumn>',
    );
    expect(saved.part(TABLE)).toContain(
      '<calculatedColumnFormula>Sales[[#This Row],[Pieces]]*2</calculatedColumnFormula>',
    );
    give(file, () => []);
    expect((await save(file)).cells()).toContain('<f>SUBTOTAL(109,$C$3:$C$4)</f>');

    // One the app has no function for, and the file no result, is not replaced by an error.
    bare.sheets[0].xml = bare.sheets[0].xml.replace(
      'SUBTOTAL(109,[Qty])</f><v>5</v>',
      'EASTERSUNDAY([Qty])</f>',
    );
    const unread = await open(bare);
    unread.type({ C2: 'Pieces' });
    expect((await save(unread)).cells()).toContain('<c r="C5"><f>EASTERSUNDAY(Sales[Pieces])</f></c>');
  });

  it('are a row more or less of its data', async () => {
    const file = await totals();
    give(file, ([own]) => [{ ...own, totals: false }]);
    const saved = await save(file);
    expect(saved.part(TABLE)).toMatch(/ ref="B2:D5"><autoFilter ref="B2:D5"\/>/);
    // The app goes on adding up the same cells.
    expect((await saved.back()).input('A1')).toBe('=SUM($C$3:$C$4)');
    give(file, ([own]) => [{ ...own, totals: true }]);
    const again = await save(file);
    expect(again.part(TABLE)).toMatch(/ ref="B2:D5" totalsRowCount="1"><autoFilter ref="B2:D4"\/>/);
    expect(told((await again.back()).first.tables)).toEqual(['B2:D5+ Sales']);
  });
});

describe('a table of an .xlsx file that the user changes', () => {
  it('has another look, in a style of the file or a new one', async () => {
    const file = await open();
    give(file, ([own]) => [{ ...own, rowBands: false, lastColumn: true }]);
    const flags = await save(file);
    expect(flags.changed()).toEqual([TABLE]);
    expect(flags.part(TABLE)).toContain(
      '<tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="1" showRowStripes="0" showColumnStripes="0"/></table>',
    );
    give(file, ([own]) => [{ ...own, look: LOOK }]);
    const saved = await save(file);
    expect(saved.changed().sort()).toEqual(['xl/styles.xml', TABLE]);
    expect(saved.part(TABLE)).toContain('<tableStyleInfo name="Table Look 1" ');
    expect((await saved.back()).first.tables).toEqual(file.doc.activeSheet.tables);
    give(file, ([own]) => [{ ...own, look: null }]);
    expect((await save(file)).part(TABLE)).toContain('<tableStyleInfo showFirstColumn="0"');
  });

  it('keeps the name of a style the app does not show all of', async () => {
    const styles =
      '<dxfs count="1"><dxf><font><b/><strike/></font></dxf></dxfs><tableStyles count="1">' +
      '<tableStyle name="Mine" count="1"><tableStyleElement type="headerRow" dxfId="0"/></tableStyle></tableStyles>';
    const file = await open(book(tableXml('B2:D4').replace('TableStyleMedium2', 'Mine'), { styles }));
    give(file, ([own]) => [{ ...own, columnBands: true }]);
    expect((await save(file)).part(TABLE)).toContain(
      'name="Mine" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="1"',
    );
  });

  it('is larger, with the new columns called what their headers say', async () => {
    const file = await open();
    file.type({ E2: 'Note' });
    give(file, ([own]) => [{ ...own, ...at('B2', 'E5') }]);
    const saved = await save(file);
    expect(saved.part(TABLE)).toBe(
      tableXml(
        'B2:E5',
        COLUMNS.replace('count="3"', 'count="4"').replace(
          '</tableColumns>',
          '<tableColumn id="4" name="Note"/></tableColumns>',
        ),
      ),
    );
    const back = await saved.back();
    // A formula with the name of the table would add up the new row, which the app does not.
    expect(saved.cells()).toContain('<f>SUM($C$3:$C$4)</f>');
    expect(back.input('A1')).toBe('=SUM($C$3:$C$4)');
    expect(back.input('D3')).toBe('=$C3*2');
    expect(back.doc.sheets[1].getValue(0, 0)).toBe("=SUM('My S'!$D$3:$D$4)");
  });

  it('is smaller, and formulas go on naming the cells that are left out', async () => {
    const file = await open();
    give(file, ([own]) => [{ ...own, ...at('B2', 'C4') }]);
    const saved = await save(file);
    expect(saved.part(TABLE)).toContain('ref="B2:C4"><autoFilter ref="B2:C4"/><tableColumns count="2">');
    expect(saved.cells(2)).toContain("<f>SUM('My S'!$D$3:$D$4)</f>");
    expect((await saved.back()).input('D3')).toBe('=$C3*2');
  });

  it('has no header any more, or one again', async () => {
    const file = await open();
    give(file, ([own]) => [{ ...own, header: false }]);
    const saved = await save(file, ['filter: 1 at My S!B2']);
    expect(saved.part(TABLE)).toContain('ref="B2:D4" headerRowCount="0"><tableColumns count="3">');
    expect((await saved.back()).input('A1')).toBe('=SUM($C$3:$C$4)');
    file.type({ B2: 'What' });
    give(file, ([own]) => [{ ...own, header: true }]);
    const again = await save(file);
    expect(again.part(TABLE)).toContain(
      'ref="B2:D4"><autoFilter ref="B2:D4"/><tableColumns count="3"><tableColumn id="1" name="What"/>',
    );
    expect(told((await again.back()).first.tables)).toEqual(['B2:D4 Sales']);
  });

  it('goes where its cells are moved', async () => {
    const file = await open();
    file.type({ B2: '', C2: '', D2: '', B3: '', C3: '', D3: '', B4: '', C4: 'Item', D4: 'Qty', E4: 'Twice' });
    file.type({ C5: 'a', D5: '1', E5: '=$D5*2', C6: 'b', D6: '2', E6: '=$D6*2' });
    give(file, ([own]) => [{ ...own, ...at('C4', 'E6') }]);
    const saved = await save(file);
    expect(saved.part(TABLE)).toContain(
      'ref="C4:E6"><autoFilter ref="C4:E6"/><tableColumns count="3"><tableColumn id="1" name="Item"/><tableColumn id="2" name="Qty"/>',
    );
    expect(told((await saved.back()).first.tables)).toEqual(['C4:E6 Sales']);
    expect((await saved.back()).input('A1')).toBe('=SUM($C$3:$C$4)');
  });

  it('is only cells once the user has taken the table away', async () => {
    const file = await open();
    give(file, () => []);
    const saved = await save(file);
    expect(saved.part(TABLE)).toBeUndefined();
    expect(saved.sheet()).not.toContain('tablePart');
    expect(saved.part(TYPES)).not.toContain('/xl/tables/');
    expect(saved.cells()).toContain('<f>SUM($C$3:$C$4)</f>');
    expect(saved.cells()).toContain('<f>$C3*2</f>');
    expect(saved.cells(2)).toContain("<f>SUM('My S'!$D$3:$D$4)</f>");
    expect(saved.part('xl/workbook.xml')).toContain(">'My S'!$C$3:$D$4</definedName>");
    const back = await saved.back();
    expect(back.first.tables).toEqual([]);
    expect(back.first.filter).toEqual(file.doc.activeSheet.filter);
    expect(saved.sheet()).toContain('<autoFilter ref="B2:D4"/>');
    // Undone, it is a table of the file again.
    file.state.undo(file.tab);
  });

  it('leaves a formula the app cannot read with cells in place of the table', async () => {
    const made = book();
    made.sheets[1].xml = rowsXml([
      [f('CUBEVALUE("x",Sales[[#Totals],[Qty]],Sales[Qty],Sales[[#Headers],[Item]])', 1)],
    ]);
    const file = await open(made);
    give(file, () => []);
    expect((await save(file)).cells(2)).toContain(
      "<f>CUBEVALUE(\"x\",#REF!,'My S'!$C$3:$C$4,'My S'!$B$2)</f>".replace(/"/g, '&quot;'),
    );
  });

  it('is the source of a pivot table as its cells, once it is no table', async () => {
    const cache = 'xl/pivotCache/pivotCacheDefinition1.xml';
    const file = await open(
      book(tableXml('B2:D4'), {
        parts: {
          ...bookRels('pivotCacheDefinition', 'pivotCache/pivotCacheDefinition1.xml'),
          [cache]:
            '<pivotCacheDefinition><cacheSource type="worksheet"><worksheetSource name="Sales"/></cacheSource></pivotCacheDefinition>',
        },
      }),
    );
    give(file, () => []);
    file.state.insertRows(file.tab, 0, 1);
    expect((await save(file)).part(cache)).toContain('<worksheetSource ref="B3:D5" sheet="My S"/>');
  });

  it('is not written over a pivot table, nor is a new one', async () => {
    const pivot = 'xl/pivotTables/pivotTable1.xml';
    const made = book(tableXml('B2:D4'), {
      parts: { [pivot]: '<pivotTableDefinition><location ref="E1:F3"/></pivotTableDefinition>' },
    });
    made.sheets[0].rels!.push(['rId2', 'pivotTable', '../pivotTables/pivotTable1.xml']);
    const file = await open(made);
    file.state.insertRows(file.tab, 0, 2); // the pivot table goes along, to E3:F5
    give(file, ([own]) => [
      { ...own, ...at('B4', 'E6') },
      { ...NEW, ...at('F5', 'F7') },
      { ...NEW, ...at('E7', 'E8'), header: false },
    ]);
    const saved = await save(file, ['table: 2 at My S!B4']);
    expect(saved.part(pivot)).toContain('ref="E3:F5"');
    expect(told((await saved.back()).first.tables)).toEqual(['B4:D6 Sales', 'E7:E8- Table1']);
  });

  it('stays when a slicer goes by it, and says so', async () => {
    const slicer = 'xl/slicerCaches/slicerCache1.xml';
    const sliced = (): Promise<OpenXlsx> =>
      open(
        book(tableXml('B2:D4'), {
          parts: {
            ...bookRels('slicerCache', 'slicerCaches/slicerCache1.xml'),
            [slicer]:
              '<slicerCacheDefinition><extLst><ext><tableSlicerCache tableId="1" column="1"/></ext></extLst></slicerCacheDefinition>',
          },
        }),
      );
    for (const change of [
      (file: OpenXlsx): void => give(file, () => []),
      (file: OpenXlsx): void => give(file, ([own]) => [{ ...own, ...at('B2', 'C4') }]),
    ]) {
      const file = await sliced();
      change(file);
      const saved = await save(file, ['table: 1 at My S!B2']);
      expect(saved.part(TABLE)).toBe(tableXml('B2:D4'));
    }
    const header = await sliced();
    header.type({ C2: 'Pieces' });
    const saved = await save(header, ['tableHeader: 1 at My S!C2', 'table: 1 at My S!B2']);
    expect(saved.cells()).toContain('<t>Qty</t>');
  });

  it('is not written over merged cells, nor are cells merged in one', async () => {
    const file = await open();
    const { state, tab, doc } = file;
    const sheetId = doc.activeSheetId;
    const merge = (from: string, to: string): void => {
      const before = doc.activeSheet.merges;
      const after = [...before, at(from, to)];
      state.pushEntry(tab, {
        label: 'history.setLink',
        sheetId,
        ops: [{ type: 'merges', before, after, sheetId }],
      });
    };
    merge('B3', 'B4');
    merge('F1', 'F2');
    const saved = await save(file, ['tableMerged: 1 at My S!B3']);
    expect(saved.sheet()).toContain('<mergeCells count="1"><mergeCell ref="F1:F2"/></mergeCells>');
    give(file, ([own]) => [own, { ...NEW, ...at('E1', 'F6') }]);
    expect(await file.losses()).toEqual(['table: 1 at My S!E1']);
  });
});

describe('a table the user makes on a worksheet of an .xlsx file', () => {
  it('is added to the ones there are, with texts for its header', async () => {
    const file = await open();
    file.type({ E5: '2024', F5: 'Note' });
    give(file, ([own]) => [own, { ...NEW, ...at('E5', 'F6'), name: 'sales' }]);
    const saved = await save(file);
    expect(saved.sheet()).toContain(
      '<tableParts count="2"><tablePart r:id="rId1"/><tablePart r:id="rId2"/></tableParts>',
    );
    expect(saved.part('xl/tables/table2.xml')).toContain(
      ' id="2" name="sales_2" displayName="sales_2" ref="E5:F6"',
    );
    const back = await saved.back();
    expect(back.input('E5')).toBe('="2024"');
    expect(back.losses).toEqual([]);
    expect(told(back.first.tables)).toEqual(['B2:D4 Sales', 'E5:F6 sales_2']);
    expect((await save(file.type({ F6: '3' }))).changed()).toEqual(['xl/worksheets/sheet1.xml']);
  });

  it('has the filter that was over its cells', async () => {
    const made = book(tableXml('B2:D4', COLUMNS, '', ''));
    const file = await open(made);
    const { state, tab, doc } = file;
    file.type({ E5: 'x', F5: 'y' });
    const sheetId = doc.activeSheetId;
    const [before, after] = [null, { top: 4, left: 4, bottom: 5, right: 5, headerRow: true, columns: [] }];
    state.pushEntry(tab, {
      label: 'history.setLink',
      sheetId,
      ops: [{ type: 'filter', before, after, sheetId }],
    });
    const filtered = await save(file);
    expect(filtered.sheet()).toContain('<autoFilter ref="E5:F6"/>');
    give(file, ([own]) => [own, { ...NEW, ...at('E5', 'F6') }]);
    const saved = await save(file);
    expect(saved.sheet()).not.toContain('<autoFilter');
    expect(saved.part('xl/tables/table2.xml')).toContain('<autoFilter ref="E5:F6"/>');
    expect((await saved.back()).first.filter).toEqual(after);
  });

  it('is not saved with a header that is blank or like another', async () => {
    const file = await open();
    file.type({ E1: 'x', F1: 'X' });
    give(file, ([own]) => [own, { ...NEW, ...at('E1', 'F6') }]);
    expect(await file.losses()).toEqual(['table: 1 at My S!E1']);
  });
});

describe('tables of an .xlsx file', () => {
  it('are in the file what they are in the app, whatever is done to them', async () => {
    const roll = numbers(11);
    let written = 0;
    for (let round = 0; round < 60; round++) {
      const file = await open(book(tableXml('B2:D4', COLUMNS, '', '')));
      const { state, tab, doc } = file;
      let isWhole = true;
      for (let save = 0; save < 2; save++) {
        for (let step = 0; step < 1 + roll(4); step++) {
          const [row, col] = [roll(doc.rowCount), roll(doc.columnCount)];
          const own = doc.activeSheet.tables;
          switch (roll(7)) {
            case 0:
              state.insertRows(tab, row, 1);
              break;
            case 1:
              state.insertCols(tab, col, 1);
              break;
            case 2:
              if (doc.rowCount > 4) state.deleteRows(tab, row, 1);
              break;
            case 3:
              if (own.length > 0)
                give(file, ([first, ...rest]) => [
                  { ...first, header: roll(4) > 0, totals: roll(3) === 0 },
                  ...rest,
                ]);
              break;
            case 4:
              if (own.length > 0)
                give(file, ([first, ...rest]) => [
                  ...rest,
                  {
                    ...first,
                    bottom: first.bottom + roll(3),
                    right: Math.max(first.left, first.right + roll(3) - 1),
                  },
                ]);
              break;
            case 5:
              give(file, (now) =>
                roll(3) === 0
                  ? now.slice(1)
                  : [
                      ...now,
                      { ...NEW, top: row, left: col, bottom: row + 2, right: col + 1, name: `T${step}` },
                    ],
              );
              break;
            default:
              state.editCell(tab, row, col, `t${roll(5)}`);
          }
        }
        const losses = await file.losses();
        expect(losses[0], `round ${round}`).not.toBe('blocked');
        const back = await (await file.save()).back();
        // One with a blank header, or two alike, cannot be added; what is said once is not said again.
        isWhole &&= losses.every((loss) => !loss.startsWith('table'));
        if (isWhole) {
          expect(
            told(back.first.tables).map((own) => own.split(' ')[0]),
            `round ${round}`,
          ).toEqual(told(doc.activeSheet.tables.filter(hasData)).map((own) => own.split(' ')[0]));
          written += back.first.tables.length;
        }
        expect(back.input('A1'), `round ${round}`).toBe(doc.sheets[0].getValue(0, 0));
      }
    }
    expect(written).toBeGreaterThan(60);
  });
});

describe('a table that takes in what is typed below it', () => {
  /** {@link book} without the row below the table. */
  const free = (): TestBook => {
    const made = book();
    const [own, other] = made.sheets;
    return {
      ...made,
      sheets: [{ ...own, xml: own.xml.replace(/<row r="5".*?<\/row>/s, '') }, other],
    };
  };
  const typeBelow = (file: OpenXlsx): boolean => {
    file.type({ C5: '7' });
    const change = { row: 4, col: 2, before: '', after: '7' };
    return growTable(file.state, file.tab, [change]);
  };

  it('is longer in the file, where the formulas that name it stay as they are', async () => {
    const file = await open(free());
    expect(typeBelow(file)).toBe(true);
    expect(['A1', 'D5'].map((cell) => file.doc.getValue(...place(cell)))).toEqual([
      '=SUM($C$3:$C$5)',
      '=$C5*2',
    ]);
    const saved = await save(file);
    expect(saved.part(TABLE)).toBe(tableXml('B2:D5'));
    expect(saved.cells()).toContain('<f>SUM(Sales[Qty])</f><v>10</v>');
    expect(saved.cells(2)).toContain('<f>SUM(Sales[Twice])</f><v>20</v>');
    expect(saved.cells()).toContain('<c r="D5"><f>Sales[[#This Row],[Qty]]*2</f><v>14</v></c>');
    expect(saved.part('xl/workbook.xml')).toContain('>Sales[[Qty]:[Twice]]</definedName>');
    const back = await saved.back();
    expect(told(back.doc.activeSheet.tables)).toEqual(['B2:D5 Sales']);
    expect([back.input('A1'), back.shown('D5')]).toEqual(['=SUM($C$3:$C$5)', '14']);
    // Undone, the file has what it had.
    file.state.undo(file.tab);
    file.state.undo(file.tab);
    const undone = await save(file);
    expect(undone.part(TABLE)).toBe(tableXml('B2:D4'));
    expect(undone.cells()).toContain('<f>SUM(Sales[Qty])</f><v>3</v>');
  });
});
