// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { readBook, type ReadBook, rowsXml, SHEET_NS } from '../../../support/xlsx-files';

const formula = (f: string, value: string, type = ''): string =>
  `<c${type ? ` t="${type}"` : ''}><f>${f}</f><v>${value}</v></c>`;
const n = (value: number | string): string => `<c><v>${value}</v></c>`;
const text = (value: string): string => `<c t="inlineStr"><is><t xml:space="preserve">${value}</t></is></c>`;
const sheet = (rows: string[][], more = '') => ({ name: 'Data', xml: rowsXml(rows) + more });

describe('cells read from an .xlsx file', () => {
  it('keeps text that looks like something else as text', async () => {
    const book = await readBook({
      sheets: [
        sheet([[text('00123'), text('=1+1'), text('1,234'), text('2026-01-05'), text(' a '), text('TRUE')]]),
      ],
    });
    expect(book.input('A1')).toBe('="00123"');
    expect(['A1', 'B1', 'C1', 'D1', 'E1', 'F1'].map(book.shown)).toEqual([
      '00123',
      '=1+1',
      '1,234',
      '2026-01-05',
      ' a ',
      'TRUE',
    ]);
    expect(book.losses).toEqual([]);
  });

  it('reads booleans, errors, numbers and escaped characters', async () => {
    const book = await readBook({
      sheets: [
        sheet([
          [
            '<c t="b"><v>1</v></c>',
            '<c t="e"><v>#N/A</v></c>',
            n('0.30000000000000004'),
            n('1.5E-7'),
            text('a_x000D_\nb &lt;_x0041_&gt; _x005F_x0041_'),
          ],
        ]),
      ],
    });
    expect(book.input('A1')).toBe('=TRUE');
    expect(book.input('B1')).toBe('=#N/A');
    expect(book.input('C1')).toBe('0.3');
    expect(Number(book.input('D1'))).toBe(1.5e-7);
    expect(book.shown('E1')).toBe('a\nb <A> _x0041_');
  });

  it('keeps formulas, shared ones moved to their own cell', async () => {
    const book = await readBook({
      sheets: [
        sheet([
          [n(1), '<c><f t="shared" ref="B1:B3" si="0">A1*A$1+$A1</f><v>2</v></c>'],
          [n(2), '<c><f t="shared" si="0"/><v>4</v></c>'],
          [n(3), '<c><f t="shared" si="0"/><v>6</v></c>'],
          [formula('_xlfn.CONCAT(A1:A3)', '123', 'str')],
        ]),
      ],
    });
    expect(['B1', 'B2', 'B3', 'A4'].map(book.input)).toEqual([
      '=A1*A$1+$A1',
      '=A2*A$1+$A2',
      '=A3*A$1+$A3',
      '=CONCAT(A1:A3)',
    ]);
    expect(book.losses).toEqual([]);
  });

  it('takes the stored value of a formula it cannot keep, and says where', async () => {
    const book = await readBook({
      sheets: [
        sheet([
          [n(5), formula('RTD("a",,"b")', '5'), formula('[1]Other!A1', '42'), formula('A1+1', '7')],
          [formula('SUM(Gone!A1)', '5'), formula('RTD("a",,"b")', '5'), '<c><f>NOSUCH(1)</f></c>'],
        ]),
      ],
    });
    expect(book.input('B1')).toBe('5');
    expect(book.input('C1')).toBe('42');
    // A stored result other than the one the app works out: the file's wins.
    expect(book.input('D1')).toBe('7');
    expect(book.input('C2')).toBe('=NOSUCH(1)');
    expect(book.losses).toEqual([
      'formulaDifferent: 1 at Data!D1',
      'formulaUnsupported: 3 at Data!B1',
      'formulaExternal: 1 at Data!C1',
      'formulaUncomputed: 1 at Data!C2',
    ]);
  });

  it('takes a stored 0 for no result only where no formula of a file to work out again has another one', async () => {
    const cells = (result: string): Promise<ReadBook> =>
      readBook({
        sheets: [
          sheet([[n(5), formula('A1*2', result), formula('[1]Other!A1', '0'), formula('RTD(1)', '0')]]),
        ],
        after: '<calcPr fullCalcOnLoad="1"/>',
      });
    const unsure = await cells('0');
    expect(['B1', 'C1', 'D1'].map(unsure.shown)).toEqual(['10', '0', '#NAME?']);
    expect(unsure.losses).toEqual(['formulaExternal: 1 at Data!C1', 'formulaUncomputed: 1 at Data!D1']);
    const sure = await cells('10');
    expect(['B1', 'C1', 'D1'].map(sure.shown)).toEqual(['10', '0', '0']);
    expect(sure.losses).toEqual(['formulaUnsupported: 1 at Data!D1', 'formulaExternal: 1 at Data!C1']);
  });

  it('leaves out names nothing is defined for where their value is not asked for', async () => {
    const book = await readBook({
      sheets: [
        sheet([[n(1), formula('IF(A1=1,"yes",Nowhere)', 'yes', 'str'), formula('Nowhere+1', '#NAME?', 'e')]]),
      ],
    });
    expect([book.input('B1'), book.shown('B1')]).toEqual(['=IF(A1=1,"yes",Nowhere)', 'yes']);
    expect([book.input('C1'), book.shown('C1')]).toEqual(['=Nowhere+1', '#NAME?']);
    expect(book.losses).toEqual([]);
  });

  it('keeps a formula whose result differs only in the last digits, or changes by itself', async () => {
    const book = await readBook({
      sheets: [sheet([[n('0.1'), n('0.2'), formula('A1+B1', '0.3'), formula('TODAY()', '40000')]])],
    });
    expect(book.input('C1')).toBe('=A1+B1');
    expect(book.input('D1')).toBe('=TODAY()');
    expect(book.losses).toEqual([]);
  });

  it('reads an array formula as one that spills', async () => {
    const book = await readBook({
      sheets: [
        sheet([
          [text('b'), '<c t="str"><f t="array" ref="B1:B2">_xlfn._xlws.SORT(A1:A2)</f><v>a</v></c>'],
          [text('a'), '<c t="str"><v>b</v></c>'],
        ]),
      ],
    });
    expect(book.input('B1')).toBe('=SORT(A1:A2)');
    expect(book.input('B2')).toBe('');
    expect(book.shown('B2')).toBe('b');
    expect(book.losses).toEqual([]);
  });

  it('makes the worksheet as large as an array that goes further than its other cells', async () => {
    const book = await readBook({
      sheets: [
        sheet([
          [n(2), '<c><f t="array" ref="B1:C2">_xlfn.SEQUENCE(A1,2)</f><v>1</v></c>', n(2)],
          ['<c/>', n(3), n(4)],
        ]),
        {
          name: 'Kept',
          xml: rowsXml([
            [n(2), '<c><f t="array" ref="B1:B3">NOSUCH(A1)</f><v>7</v></c>'],
            ['<c/>', n(8)],
            ['<c/>', n(9)],
          ]),
        },
      ],
    });
    expect(['B1', 'C1', 'B2', 'C2'].map(book.shown)).toEqual(['1', '2', '3', '4']);
    expect(book.input('B1')).toBe('=SEQUENCE(A1,2)');
    expect([0, 1, 2].map((row) => book.doc.sheets[1].getValue(row, 1))).toEqual(['7', '8', '9']);
    expect(book.losses).toEqual(['formulaUnsupported: 1 at Kept!B1']);
  });

  it('counts days from 1904 where the file does', async () => {
    const styles = '<cellXfs><xf/><xf numFmtId="14"/></cellXfs>';
    const cell = '<c s="1"><v>44916</v></c>';
    const plain = await readBook({ sheets: [sheet([[cell]])], styles });
    const mac = await readBook({ sheets: [sheet([[cell]])], styles, before: '<workbookPr date1904="1"/>' });
    expect(plain.shown('A1')).toBe('2022/12/21');
    expect(mac.shown('A1')).toBe('2026/12/22');
  });

  it('keeps the number the file has where a formula shows a day from 1904 as a number', async () => {
    const book = await readBook({
      sheets: [sheet([['<c s="1"><v>44916</v></c>', formula('A1+0', '44916'), formula('YEAR(A1)', '2026')]])],
      styles: '<cellXfs><xf/><xf numFmtId="14"/></cellXfs>',
      before: '<workbookPr date1904="1"/>',
      after: '<calcPr fullCalcOnLoad="1"/>',
    });
    expect(['A1', 'B1', 'C1'].map(book.shown)).toEqual(['2026/12/22', '44916', '2026']);
    expect(book.input('C1')).toBe('=YEAR(A1)');
    expect(book.losses).toEqual(['formulaDifferent: 1 at Data!B1']);
  });

  it('reads the parts of a cell with looks of their own', async () => {
    const book = await readBook({
      sheets: [sheet([['<c t="s"><v>0</v></c>']])],
      strings:
        '<si><r><t>plain </t></r><r><rPr><b/><color rgb="FFC00000"/></rPr><t>red</t></r>' +
        '<rPh sb="0" eb="1"><t>よみ</t></rPh></si>',
    });
    expect(book.shown('A1')).toBe('plain red');
    expect(book.first.getStyle(0, 0)?.runs).toEqual([
      { text: 'plain ' },
      { text: 'red', bold: true, textColor: '#c00000' },
    ]);
  });

  it('reads merged cells, hidden rows, columns and sheets, and grouped rows', async () => {
    const book = await readBook({
      sheets: [
        {
          name: 'Data',
          xml:
            '<cols><col min="2" max="2" width="10" hidden="1" customWidth="1"/></cols><sheetData>' +
            '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c></row>' +
            '<row r="2" hidden="1" outlineLevel="1"><c r="A2"><v>3</v></c></row></sheetData>' +
            '<mergeCells><mergeCell ref="A1:B1"/></mergeCells>',
        },
        { name: 'Secret', state: 'hidden', xml: '<sheetData/>' },
      ],
    });
    expect(['A1', 'B1', 'A2'].map(book.input)).toEqual(['1', '2', '3']);
    expect(book.doc.sheets.map((s) => s.name)).toEqual(['Data', 'Secret']);
    expect(book.doc.sheets[0].merges).toEqual([{ top: 0, left: 0, bottom: 0, right: 1 }]);
    expect(book.first.hiddenRows).toEqual([{ from: 1, to: 1 }]);
    expect(book.first.hiddenCols).toEqual([{ from: 1, to: 1 }]);
    expect(book.doc.sheets.map((s) => s.hidden)).toEqual([false, true]);
    expect(book.first.rowGroups.levels).toEqual([
      { lines: [{ from: 1, to: 1 }], folded: [{ from: 1, to: 1 }] },
    ]);
    expect(book.losses).toEqual([]);
  });

  it('follows defined names and table references into formulas', async () => {
    const book = await readBook({
      sheets: [
        {
          name: 'Data',
          xml: `${rowsXml([
            [text('Item'), text('Qty')],
            [text('a'), n(2)],
            [text('b'), n(3)],
            [formula('SUM(Orders[Qty])*Rate', '10'), formula('SUM(Amounts)', '5')],
          ])}<tableParts count="1"><tablePart r:id="rId1"/></tableParts>`,
          rels: [['rId1', 'table', '../tables/table1.xml']],
        },
      ],
      after:
        '<definedNames><definedName name="Rate">2</definedName><definedName name="Amounts">Data!$B$2:$B$3</definedName></definedNames>',
      parts: {
        'xl/tables/table1.xml':
          `<table xmlns="${SHEET_NS}" id="1" name="Orders" displayName="Orders" ref="A1:B3">` +
          '<tableColumns count="2"><tableColumn id="1" name="Item"/><tableColumn id="2" name="Qty"/></tableColumns></table>',
      },
    });
    expect(book.shown('A4')).toBe('10');
    expect(book.input('A4')).toBe('=SUM($B$2:$B$3)*Rate');
    expect(book.input('B4')).toBe('=SUM(Amounts)');
    expect(book.doc.names.list.map(({ name, formula }) => `${name}${formula}`)).toEqual([
      'Rate=2',
      'Amounts=Data!$B$2:$B$3',
    ]);
    expect(book.first.tables).toMatchObject([{ name: 'Orders', bottom: 2, right: 1 }]);
    expect(book.losses).toEqual([]);
  });

  it('reads sheet views, sizes, the tab color, the print area and protection', async () => {
    const book = await readBook({
      sheets: [
        {
          name: 'Data',
          xml:
            '<sheetPr><tabColor rgb="FF00B050"/></sheetPr>' +
            '<sheetViews><sheetView showGridLines="0" zoomScale="80" workbookViewId="0">' +
            '<pane xSplit="1" ySplit="2" topLeftCell="B3" state="frozen"/></sheetView></sheetViews>' +
            '<cols><col min="1" max="1" width="20" customWidth="1"/></cols>' +
            '<sheetData><row r="1" ht="30" customHeight="1"><c r="A1"><v>1</v></c></row><row r="4"><c r="C4"><v>1</v></c></row></sheetData>' +
            '<sheetProtection sheet="1"/>',
        },
      ],
      after:
        '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">Data!$A$1:$C$3</definedName></definedNames>',
    });
    const { first } = book;
    expect(first.view.freeze).toEqual({ rows: 2, cols: 1 });
    expect(first.displayLook?.gridlines).toBe(false);
    expect(first.displayZoom).toBe(80);
    expect(first.tabColor).toBe('#00b050');
    expect(first.locked).toBe(true);
    expect(first.printArea).toEqual({ top: 0, left: 0, bottom: 2, right: 2 });
    expect(first.rowHeights.get(0)).toBe(40);
    expect(first.displayColWidths[0]).toBeGreaterThan(140);
    expect(book.losses).toEqual([]);
  });

  it('gives columns the usual width of their file, however narrow, and fits them itself where it says none', async () => {
    const widths = async (format: string, cols = ''): Promise<number[]> => {
      const own = sheet([[n(1), n(2)]]);
      return (await readBook({ sheets: [{ ...own, xml: format + cols + own.xml }] })).first.displayColWidths;
    };
    // The app's cells have 7 px more beside their text than the format counts with.
    expect(await widths('<sheetFormatPr defaultRowHeight="15"/>')).toEqual([]);
    expect(await widths('<sheetFormatPr defaultRowHeight="15" defaultColWidth="2"/>')).toEqual([21, 21]);
    // Room for 10 digits of 7 px and 5 px beside them, brought up to a multiple of 8.
    expect(await widths('<sheetFormatPr baseColWidth="10" defaultRowHeight="15"/>')).toEqual([87, 87]);
    const narrow = '<cols><col min="1" max="1" width="0.5" customWidth="1"/></cols>';
    expect(await widths('', narrow)).toEqual([10, 71]);
  });

  it('reads comments, a thread of replies included', async () => {
    const comments =
      `<comments xmlns="${SHEET_NS}"><authors><author>Sato</author></authors><commentList>` +
      '<comment ref="A1" authorId="0"><text><r><t>Check </t></r><r><t>this</t></r></text></comment></commentList></comments>';
    const book = await readBook({
      sheets: [
        {
          ...sheet([[n(1), n(2)]]),
          rels: [
            ['rId1', 'comments', '../comments1.xml'],
            ['rId2', 'threadedComment', '../threadedComments/threadedComment1.xml'],
          ],
        },
      ],
      parts: {
        'xl/comments1.xml': comments,
        'xl/threadedComments/threadedComment1.xml':
          '<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">' +
          '<threadedComment ref="B1" id="{1}"><text>Why 2?</text></threadedComment>' +
          '<threadedComment ref="B1" id="{2}" parentId="{1}"><text>It was 1</text></threadedComment></ThreadedComments>',
      },
    });
    expect(book.first.collectComments()).toEqual([
      [0, 0, 'Check this'],
      [0, 1, 'Why 2?\nIt was 1'],
    ]);
  });
});
