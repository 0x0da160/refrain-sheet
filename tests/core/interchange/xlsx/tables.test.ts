// SPDX-License-Identifier: MIT
/** Tables in an `.xlsx` file: read with their looks, written into a new file, and kept when it is saved. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initCsvEngine, setCsvEngineForTesting } from '../../../../src/core/csv/engine';
import { readPalette } from '../../../../src/core/interchange/xlsx/color';
import { tableLooks } from '../../../../src/core/interchange/xlsx/table-styles';
import { exportWorkbook, type XlsxExport } from '../../../../src/core/interchange/xlsx/export';
import { printAreaToText } from '../../../../src/core/workbook/print-area';
import type { RsfDocument } from '../../../../src/core/rsf/document';
import { type SheetTable, type SheetTables, tidyTables } from '../../../../src/core/workbook/sheet/tables';
import { hasData } from '../../../../src/core/workbook/table/edit';
import type { TableLook } from '../../../../src/core/workbook/table/look';
import { patternLook, TABLE_PATTERNS } from '../../../../src/core/workbook/table/patterns';
import type { Worksheet } from '../../../../src/core/workbook/worksheet';
import { numbers, OpenXlsx, partsOf, place, type SavedXlsx } from '../../../support/xlsx-edits';
import {
  exportBothWays,
  importBothWays,
  opened,
  readBook,
  type ReadBook,
  rowsXml,
  SHEET_NS,
  type TestBook,
  TYPES,
  typesXml,
  xlsxFile,
} from '../../../support/xlsx-files';

beforeAll(async () => {
  await initCsvEngine();
  setCsvEngineForTesting('wasm');
});
afterAll(() => setCsvEngineForTesting('js'));

const TABLE = 'xl/tables/table1.xml';
const text = (value: string): string => `<c t="inlineStr"><is><t>${value}</t></is></c>`;
const n = (value: number): string => `<c><v>${value}</v></c>`;
const f = (formula: string, value = 0): string => `<c><f>${formula}</f><v>${value}</v></c>`;

/** The part of a table over `ref`, with a filter unless `attrs` say it has no header. */
function tableXml(ref: string, columns: string[], info = '', attrs = '', id = 1, filter = true): string {
  const buttons = filter ? `<autoFilter ref="${ref}"/>` : '';
  const list = columns.map((name, i) => `<tableColumn id="${i + 1}" name="${name}"/>`).join('');
  return (
    `<table xmlns="${SHEET_NS}" id="${id}" name="Table${id}" displayName="Table${id}" ref="${ref}"${attrs}>${buttons}` +
    `<tableColumns count="${columns.length}">${list}</tableColumns>${info && `<tableStyleInfo ${info}/>`}</table>`
  );
}
const MEDIUM_2 =
  'name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"';

/** A worksheet with a table over B2:D5, whose part is `table`. */
const book = (table: string, more: Partial<TestBook> = {}, before = ''): TestBook => ({
  sheets: [
    {
      name: 'S',
      xml:
        before +
        rowsXml([
          [text('x'), text('y'), text('z'), n(0)],
          [n(1), text('Item'), text('Qty'), text('Note')],
          [n(2), text('a'), n(3), text('p')],
          [n(3), text('b'), n(4), text('q')],
          [n(4), text('c'), n(5), text('r')],
          [n(5), n(6), n(7), n(8)],
        ]) +
        '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>',
      rels: [['rId1', 'table', '../tables/table1.xml']],
    },
  ],
  ...more,
  parts: { [TABLE]: table, ...more.parts },
});
const COLUMNS = ['Item', 'Qty', 'Note'];
const open = async (made: TestBook): Promise<OpenXlsx> =>
  OpenXlsx.open(await xlsxFile({ ...made, parts: { [TYPES]: typesXml(made.sheets.length), ...made.parts } }));

/** `B2:D5+ Sales rowBands`: a table with totals, called Sales. */
const told = (list: SheetTables): string[] =>
  list.map((own) =>
    [
      printAreaToText(own) + (own.header ? '' : '-') + (own.totals ? '+' : ''),
      own.name ?? '',
      ...(['rowBands', 'columnBands', 'firstColumn', 'lastColumn'] as const).filter((flag) => own[flag]),
    ].join(' '),
  );
const fillOf = (look: TableLook | null | undefined, part: keyof TableLook): string | undefined =>
  look?.[part]?.style.backgroundColor;

describe('the tables of an .xlsx file', () => {
  it('have their place, their name and what of the look is on', async () => {
    const { first, losses } = await readBook(book(tableXml('B2:D5', COLUMNS, MEDIUM_2)));
    expect(told(first.tables)).toEqual(['B2:D5 Table1 rowBands']);
    expect(losses).toEqual([]);
    const { look } = first.tables[0];
    // The colors come from the theme, which is the standard one here.
    expect(look?.header?.style).toEqual({
      ...{ bold: true, textColor: '#ffffff', backgroundColor: '#4472c4' },
    });
    expect(fillOf(look, 'rowBand')).toBe('#dae3f3');

    const info =
      'name="TableStyleDark1" showFirstColumn="1" showLastColumn="1" showRowStripes="0" showColumnStripes="1"';
    const other = tableXml('B2:D5', COLUMNS, info, ' headerRowCount="0" totalsRowCount="1"', 1, false);
    expect(told((await readBook(book(other))).first.tables)).toEqual([
      'B2:D5-+ Table1 columnBands firstColumn lastColumn',
    ]);
  });

  it('look like any other cells without a style, and are told of when their style is not known', async () => {
    for (const info of ['', 'showRowStripes="1"', 'name="None" showRowStripes="1"']) {
      const { first, losses } = await readBook(book(tableXml('B2:D5', COLUMNS, info)));
      expect([first.tables.map(({ look }) => look), losses], info).toEqual([[null], []]);
    }
    const { first, losses } = await readBook(book(tableXml('B2:D5', COLUMNS, 'name="Gone"')));
    expect([first.tables.map(({ look }) => look), losses]).toEqual([[null], ['table: 1 at S!B2']]);
  });

  it('take their colors from the theme of the file', async () => {
    const accents = [1, 2, 3, 4, 5, 6].map(
      (i) => `<a:accent${i}><a:srgbClr val="${`0${i}`.repeat(3)}"/></a:accent${i}>`,
    );
    const theme =
      '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="x">' +
      '<a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>' +
      `<a:dk2><a:srgbClr val="111111"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2>${accents.join('')}` +
      '</a:clrScheme></a:themeElements></a:theme>';
    const made = book(tableXml('B2:D5', COLUMNS, 'name="TableStyleMedium4"'));
    const rels = new TextDecoder()
      .decode(new TextEncoder().encode(partsOf(await xlsxFile(made))['xl/_rels/workbook.xml.rels']))
      .replace('</Rel', '<Relationship Id="t1" Type="x/theme" Target="theme/theme1.xml"/></Rel');
    const { first } = await readBook({
      ...made,
      parts: { ...made.parts, 'xl/_rels/workbook.xml.rels': rels, 'xl/theme/theme1.xml': theme },
    });
    expect(fillOf(first.tables[0].look, 'header')).toBe('#030303');
  });

  it('have the looks the file defines itself', async () => {
    const styles =
      '<dxfs count="4"><dxf><font><b/><color rgb="FF112233"/></font></dxf>' +
      '<dxf><fill><patternFill><bgColor rgb="FFFFEE00"/></patternFill></fill></dxf>' +
      '<dxf><border><top style="thin"><color rgb="FF0000FF"/></top><horizontal style="medium"><color rgb="FF00FF00"/></horizontal></border></dxf>' +
      '<dxf><font><strike/></font></dxf></dxfs>' +
      '<tableStyles count="2"><tableStyle name="Mine &amp; yours" count="3"><tableStyleElement type="headerRow" dxfId="0"/>' +
      '<tableStyleElement type="firstRowStripe" size="2" dxfId="1"/><tableStyleElement type="wholeTable" dxfId="2"/></tableStyle>' +
      '<tableStyle name="Struck" count="1"><tableStyleElement type="headerRow" dxfId="3"/></tableStyle></tableStyles>';
    const read = async (name: string): Promise<ReadBook> =>
      readBook(book(tableXml('B2:D5', COLUMNS, `name="${name}" showRowStripes="1"`), { styles }));
    const mine = await read('mine &amp; Yours');
    expect(mine.losses).toEqual([]);
    expect(mine.first.tables[0].look).toEqual({
      header: { style: { bold: true, textColor: '#112233' } },
      rowBand: { style: { backgroundColor: '#ffee00' }, size: 2 },
      whole: {
        style: { borderTop: '#0000ff' },
        inside: { borderTop: '#00ff00', borderTopWidth: 'medium' },
      },
    });
    expect((await read('Struck')).losses).toEqual(['table: 1 at S!B2']);
  });

  it('are as many as fit on the sheet, which has all of their cells', async () => {
    const { first, losses } = await readBook(
      book(tableXml('C4:H9', ['a', 'b', 'c', 'd', 'e', 'f'], MEDIUM_2)),
    );
    expect(told(first.tables)).toEqual(['C4:H9 Table1 rowBands']);
    expect([first.rowCount >= 9, first.columnCount >= 8, losses]).toEqual([true, true, []]);
  });

  it('say so when one of them hides rows beside the filter of the sheet', async () => {
    const filter =
      '<autoFilter ref="B2:D5"><filterColumn colId="0"><filters><filter val="a"/></filters></filterColumn></autoFilter>';
    const table = tableXml('B2:D5', COLUMNS, MEDIUM_2, '', 1, false).replace(
      '<tableCol',
      `${filter}<tableCol`,
    );
    const alone = await readBook(book(table));
    expect(alone.losses).toEqual([]);
    expect(alone.first.filter?.columns).toHaveLength(1);
    const made = book(table);
    made.sheets[0].xml = made.sheets[0].xml.replace('<tableParts', '<autoFilter ref="A1:A9"/><tableParts');
    const both = await readBook(made);
    expect(both.losses).toEqual(['filter: 1 at S!B2']);
  });
});

describe('the looks the format has names for', () => {
  const lookOf = tableLooks(null, readPalette(null, undefined));
  const names = Object.entries({ Light: 21, Medium: 28, Dark: 11 }).flatMap(([kind, count]) =>
    Array.from({ length: count }, (_, i) => `TableStyle${kind}${i + 1}`),
  );

  it('are all known, each another one', () => {
    const looks = names.map((name) => JSON.stringify(lookOf(name)?.look));
    expect(looks).not.toContain(undefined);
    expect(new Set(looks).size).toBe(60);
    expect(
      ['TableStyleLight22', 'TableStyleMedium0', 'TableStyleDark12', 'TableStyle', ''].map(lookOf),
    ).toEqual([null, null, null, null, null]);
    expect(lookOf('tablestylemedium2')).toEqual(lookOf('TableStyleMedium2'));
  });

  it('keep text readable: what has a fill has a text color or a light fill', () => {
    const isDark = (color: string): boolean =>
      [1, 3, 5].reduce((sum, i) => sum + parseInt(color.slice(i, i + 2), 16), 0) < 300;
    for (const name of names) {
      const look = lookOf(name)!.look;
      for (const [part, own] of Object.entries(look)) {
        const { backgroundColor, textColor } = own!.style;
        const ink = textColor ?? look.whole?.style.textColor;
        const isHard = backgroundColor && isDark(backgroundColor) && (!ink || isDark(ink));
        expect(isHard ? `${name} ${part}` : '').toBe('');
      }
    }
  });
});

// ----- New files -----

const write = async (
  doc: RsfDocument,
  values = false,
): Promise<{ parts: Record<string, string>; losses: XlsxExport['losses']; back: ReadBook }> => {
  const made = (await exportBothWays(() =>
    exportWorkbook(doc, {
      font: 'Arial',
      values,
      look: () => ({ wrap: false, gridlines: true, font: null }),
    }),
  ))!;
  const back = opened(await importBothWays(made.bytes, 'book.xlsx', 'ja'));
  return { parts: partsOf(made.bytes), losses: made.losses, back };
};
const LOOK: TableLook = {
  whole: {
    style: {
      textColor: '#203040',
      borderTop: '#4472c4',
      borderBottom: '#4472c4',
      borderBottomWidth: 'medium',
    },
    inside: { borderTop: '#ccddee', borderTopStyle: 'dashed' },
  },
  rowBand: { style: { backgroundColor: '#ddeeff' }, size: 2 },
  header: { style: { bold: true, textColor: '#ffffff', backgroundColor: '#4472c4' } },
  totals: { style: { italic: true, underline: true } },
};
const table = (from: string, to: string, more: Partial<SheetTable> = {}): SheetTable => {
  const [[top, left], [bottom, right]] = [place(from), place(to)];
  return {
    ...{ top, left, bottom, right, look: LOOK },
    ...{ header: true, totals: false, rowBands: true, columnBands: false },
    ...{ firstColumn: false, lastColumn: false },
    ...more,
  };
};
const give = (sheet: Worksheet, ...tables: SheetTable[]): void => {
  sheet.tables = tidyTables(tables, sheet.rowCount, sheet.columnCount);
};
/** The worksheet of {@link book} without its table. */
const plain = async (rows: string[][] = [], more: Partial<TestBook> = {}): Promise<ReadBook> =>
  readBook({
    sheets: [
      {
        name: 'S',
        xml: rowsXml(
          rows.length > 0
            ? rows
            : [
                [text('Item'), text('Qty'), n(2024)],
                [text('a'), n(3), n(1)],
                [text('b'), n(4), n(2)],
                [text('Sum'), f('SUM(B2:B3)', 7), n(9)],
              ],
        ),
      },
    ],
    ...more,
  });

describe('tables in a new .xlsx file', () => {
  it('are tables there, with their looks as styles of the file', async () => {
    const { doc, first } = await plain();
    give(first, table('A1', 'C4', { name: 'Sales', totals: true, firstColumn: true }));
    const { parts, losses, back } = await write(doc);
    expect(losses).toEqual([]);
    expect(back.losses).toEqual([]);
    expect(back.first.tables).toEqual(first.tables);
    expect(parts[TABLE]).toContain(
      `<table xmlns="${SHEET_NS}" id="1" name="Sales" displayName="Sales" ref="A1:C4" totalsRowCount="1">` +
        '<tableColumns count="3"><tableColumn id="1" name="Item" totalsRowLabel="Sum"/>' +
        '<tableColumn id="2" name="Qty" totalsRowFunction="custom"><totalsRowFormula>SUM(B2:B3)</totalsRowFormula></tableColumn>' +
        '<tableColumn id="3" name="2024"/></tableColumns>' +
        '<tableStyleInfo name="Table Look 1" showFirstColumn="1" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>',
    );
    expect(parts['xl/worksheets/sheet1.xml']).toMatch(
      /<tableParts count="1"><tablePart r:id="rId1"\/><\/tableParts><\/worksheet>$/,
    );
    expect(parts[TYPES]).toContain(
      '<Override PartName="/xl/tables/table1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>',
    );
    // The number in the header is a text, which the name of the column is.
    expect(parts['xl/worksheets/sheet1.xml']).not.toContain('<v>2024</v>');
    expect(back.input('C1')).toBe('="2024"');
    // That one is a text again in the next file.
    expect((await write(back.doc)).parts[TABLE]).toBe(parts[TABLE]);
  });

  it('have the looks the app offers again when the file is opened', async () => {
    const { doc, first } = await plain([
      TABLE_PATTERNS.map((_, i) => text(`c${i}`)),
      TABLE_PATTERNS.map((_, i) => n(i)),
      TABLE_PATTERNS.map((_, i) => n(i)),
    ]);
    const tones = { deep: '#0e599d', line: '#5b9fe9', soft: '#cae2ff', pale: '#ebf5ff' };
    const cols = ['A', 'B', 'C', 'D'];
    give(
      first,
      ...TABLE_PATTERNS.map((pattern, i) =>
        table(`${cols[i]}1`, `${cols[i]}3`, { name: pattern, look: patternLook(pattern, tones) }),
      ),
    );
    const { losses, back } = await write(doc);
    expect(losses).toEqual([]);
    expect(back.first.tables).toEqual(first.tables);
  });

  it('share a style when they look the same, and have names of their own', async () => {
    const { doc, first } = await plain([
      [text('a'), text('b'), text('c'), text('d'), text('e')],
      [n(1), n(2), n(3), n(4), n(5)],
    ]);
    const other: TableLook = { header: { style: { bold: true } } };
    const list = ['A', 'B', 'C', 'D', 'E'].map((col) => `${col}1`);
    const names = ['Sales', 'sales', 'A1', '売上 表', undefined];
    give(
      first,
      ...list.map((from, i) =>
        table(from, from.replace('1', '2'), {
          name: names[i],
          look: [LOOK, { ...LOOK }, other, null, LOOK][i],
        }),
      ),
    );
    const { parts, back } = await write(doc);
    expect(told(back.first.tables).map((own) => own.split(' ')[1])).toEqual([
      ...['Sales', 'sales_2', 'Table1', 'Table2', 'Table3'],
    ]);
    expect(back.first.tables.map(({ look }) => look)).toEqual([LOOK, LOOK, other, null, LOOK]);
    expect(parts['xl/styles.xml'].match(/<tableStyle /g)).toHaveLength(2);
    expect(parts['xl/tables/table4.xml']).toContain('<tableStyleInfo showFirstColumn');
  });

  it('have the filter of the sheet when it is over their cells', async () => {
    const { doc, first } = await plain();
    give(first, table('A1', 'C4', { totals: true }));
    first.filter = { top: 0, left: 0, bottom: 2, right: 2, headerRow: true, columns: [] };
    const { parts, back, losses } = await write(doc);
    expect(losses).toEqual([]);
    expect(parts[TABLE]).toContain('<autoFilter ref="A1:C3"/><tableColumns');
    expect(parts['xl/worksheets/sheet1.xml']).not.toContain('<autoFilter');
    expect(parts['xl/workbook.xml']).not.toContain('_FilterDatabase');
    expect(back.first.filter).toMatchObject({ top: 0, left: 0, right: 2 });
  });

  it('have no formulas in a file of values', async () => {
    const { doc, first } = await plain();
    give(first, table('A1', 'C4', { totals: true }));
    const { parts } = await write(doc, true);
    expect(parts[TABLE]).toContain('<tableColumn id="2" name="Qty"/>');
  });

  it('are cells that look the same where the format cannot have the table', async () => {
    const { doc, first } = await plain([
      [text('Item'), text('item'), '<c/>'],
      [text('a'), n(3), n(1)],
      [text('b'), n(4), '<c/>'],
      [text('c'), n(4), n(2)],
    ]);
    give(first, table('A1', 'C4'));
    first.setStyle(1, 1, { backgroundColor: '#ff0000' });
    first.hiddenRows = [{ from: 1, to: 1 }];
    const { parts, losses, back } = await write(doc);
    expect(losses).toEqual([{ kind: 'table', count: 1, sheet: 'S', cell: 'A1' }]);
    expect(parts).not.toHaveProperty(TABLE);
    expect(back.first.tables).toEqual([]);
    const seen = (row: number, col: number): unknown => back.first.getStyle(row, col);
    // The blank cells too.
    for (const col of [0, 1, 2]) {
      expect(seen(0, col)).toMatchObject({ bold: true, textColor: '#ffffff', backgroundColor: '#4472c4' });
    }
    expect(seen(1, 1)).toMatchObject({ textColor: '#203040', backgroundColor: '#ff0000' });
    // The bands go by the rows that are shown: the third row is the first of them.
    expect(seen(2, 2)).toMatchObject({
      backgroundColor: '#ddeeff',
      borderTop: '#ccddee',
    });
    expect(seen(3, 0)).toMatchObject({ borderBottom: '#4472c4', borderBottomWidth: 'medium' });
  });

  it('are none over merged cells, with a formula or no text in the header, or without a row', async () => {
    const rows = [
      [text('a'), text('b'), f('1+1', 2), text('d'), '<c/>'],
      [n(1), n(2), n(3), n(4), n(5)],
    ];
    const { doc, first } = await plain(rows);
    give(first, ...['A', 'C', 'D', 'E'].map((col) => table(`${col}1`, `${col}${col === 'D' ? 1 : 2}`)));
    first.merges = [{ top: 0, left: 0, bottom: 1, right: 0 }];
    const { losses, back } = await write(doc);
    expect(losses).toEqual([{ kind: 'table', count: 4, sheet: 'S', cell: 'A1' }]);
    expect(back.first.tables).toEqual([]);
    expect(back.input('C1')).toBe('=1+1');
  });

  it('are none over an array that fills several cells, but over one beside it', async () => {
    const rows = [
      [text('a'), text('b'), text('c')],
      [n(1), n(2), n(3)],
      [n(1), '<c/>', n(3)],
    ];
    const { doc, first } = await plain(rows);
    doc.setCell(1, 1, '=SEQUENCE(2)');
    give(first, table('A1', 'A3'), table('B1', 'C3'));
    const { losses, back } = await write(doc);
    expect(losses).toEqual([{ kind: 'table', count: 1, sheet: 'S', cell: 'B1' }]);
    expect(told(back.first.tables)).toEqual(['A1:A3 Table1 rowBands']);
  });
});

// ----- Files that are saved into -----

describe('tables of an .xlsx file that is saved', () => {
  const FILE = (): Promise<OpenXlsx> => open(book(tableXml('B2:D5', COLUMNS, MEDIUM_2)));
  const save = async (file: OpenXlsx): Promise<SavedXlsx> => {
    expect(await file.losses()).toEqual([]);
    return file.save();
  };

  it('stay as they are when a cell changes', async () => {
    const saved = await save((await FILE()).type({ C3: '9' }));
    expect(saved.changed()).toEqual(['xl/worksheets/sheet1.xml']);
  });

  it('come along with a copy of the worksheet, in the same style', async () => {
    const file = await FILE();
    const { state, tab, doc } = file;
    state.duplicateSheet(tab, doc.sheets[0].id, 'Copy');
    const saved = await save(file);
    expect(saved.part('xl/tables/table2.xml')).toContain(
      `<table xmlns="${SHEET_NS}" id="2" name="Table1_2" displayName="Table1_2" ref="B2:D5"`,
    );
    expect(saved.part('xl/tables/table2.xml')).toContain('<autoFilter ref="B2:D5"/>');
    expect(saved.part('xl/tables/table2.xml')).toContain(`<tableStyleInfo ${MEDIUM_2}/>`);
    expect(saved.changed()).not.toContain('xl/styles.xml');
    const back = (await saved.back()).doc.sheets[1];
    expect(back.tables).toEqual([{ ...doc.sheets[0].tables[0], name: 'Table1_2' }]);
    expect((await saved.back()).losses).toEqual([]);
    // The next save finds it in the file.
    expect((await save(file.select(1).type({ C3: '8' }))).changed()).toEqual(['xl/worksheets/sheet2.xml']);
  });

  it('get a style of their own when the file has none that looks the same', async () => {
    const styles =
      '<dxfs count="1"><dxf><font><b/></font></dxf></dxfs><tableStyles count="1" defaultTableStyle="TableStyleMedium2">' +
      '<tableStyle name="Table Look 1" count="1"><tableStyleElement type="headerRow" dxfId="0"/></tableStyle></tableStyles>';
    const file = await open(book(tableXml('B2:D5', COLUMNS, MEDIUM_2), { styles }));
    const { state, tab, doc } = file;
    for (const name of ['One', 'Two']) {
      state.duplicateSheet(tab, doc.sheets[0].id, name);
      const copy = doc.sheets.find((sheet) => sheet.name === name)!;
      copy.tables = [{ ...copy.tables[0], look: LOOK, name: 'Sales' }];
    }
    const { doc: own } = file;
    own.sheets[2].tables = [{ ...own.sheets[2].tables[0], look: { header: { style: { bold: true } } } }];
    const saved = await save(file);
    const xml = saved.part('xl/styles.xml');
    expect(xml).toContain('<tableStyles count="2" defaultTableStyle="TableStyleMedium2">');
    expect(xml).toContain('<tableStyle name="Table Look 2" pivot="0" count="4">');
    const back = (await saved.back()).doc.sheets;
    expect(back.map(({ tables }) => tables)).toEqual(
      own.sheets.map(({ tables }, i) =>
        i === 0 ? tables : [{ ...tables[0], name: ['', 'Sales', 'Sales_2'][i] }],
      ),
    );
  });

  it('have headers that are texts, whatever the app takes them for', async () => {
    const file = await FILE();
    const { state, tab, doc } = file;
    state.duplicateSheet(tab, doc.sheets[0].id, 'Copy');
    file.select(1).type({ B2: '2024', C2: '2024-05-01', D2: 'plain' });
    const saved = await save(file);
    expect(saved.part('xl/tables/table2.xml')).toMatch(
      /name="2024"\/>.*name="2024-05-01"\/>.*name="plain"\/>/,
    );
    const header = /<row r="2".*?<\/row>/.exec(saved.sheet(2))![0];
    expect([...header.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map(([, own]) => own)).toEqual([
      ...['2024', '2024-05-01', 'plain'],
    ]);
  });

  it('are asked about when they cannot be written', async () => {
    const file = await FILE();
    const { state, tab, doc } = file;
    state.duplicateSheet(tab, doc.sheets[0].id, 'Copy');
    file.select(1).type({ B2: 'Qty' });
    expect(await file.losses()).toEqual(['table: 1 at Copy!B2']);
  });

  it('are in the file where they are in the app, whatever is done to the rows and columns', async () => {
    const roll = numbers(4);
    let written = 0;
    for (let round = 0; round < 60; round++) {
      const file = await open(
        book(tableXml('B2:D5', COLUMNS, MEDIUM_2, roll(2) ? ' totalsRowCount="1"' : '', 1, false)),
      );
      const { state, tab, doc } = file;
      for (let step = 0; step < 1 + roll(4); step++) {
        const axis = roll(2) ? 'row' : 'col';
        const size = axis === 'row' ? doc.rowCount : doc.columnCount;
        const [at, count] = [roll(size), 1 + roll(3)];
        const kind = roll(3);
        if (kind === 0) {
          (axis === 'row' ? state.insertRows : state.insertCols).call(state, tab, at, count);
        } else if (kind === 1 && size > count) {
          (axis === 'row' ? state.deleteRows : state.deleteCols).call(
            state,
            tab,
            at,
            Math.min(count, size - at),
          );
        } else {
          state.moveAxis(tab, axis, at, Math.min(count, size - at), roll(size + 1));
        }
        if ((await file.losses())[0] === 'blocked') {
          state.undo(tab);
        }
      }
      const back = await (await file.save()).back();
      // The format has no table without a row for its data.
      const now = doc.activeSheet.tables.filter(hasData);
      expect(told(back.first.tables), `round ${round}`).toEqual(told(now));
      written += back.first.tables.length;
    }
    expect(written).toBeGreaterThan(40);
  });
});
