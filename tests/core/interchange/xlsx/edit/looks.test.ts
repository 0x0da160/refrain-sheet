// SPDX-License-Identifier: MIT
/** Looks, sizes and view settings saved back into an `.xlsx` file: only what changed about them is written. */
import { describe, expect, it } from 'vitest';
import { setRowHeights } from '../../../../../src/app/commands/row-height';
import type { CellStyle } from '../../../../../src/core/workbook/cell/style';
import { cellLabel } from '../../../../../src/core/formula';
import { FINER_LOOKS } from '../../../../support/finer-looks';
import { OpenXlsx, partsOf, place, type SavedXlsx } from '../../../../support/xlsx-edits';
import { rowsXml, type TestBook, xlsxFile } from '../../../../support/xlsx-files';

const SHEET = 'xl/worksheets/sheet1.xml';
const STYLES = 'xl/styles.xml';
const BOOK = 'xl/workbook.xml';

/** Fonts, fills and borders with settings the app does not have, and formats that use them. */
const LOOKS =
  '<numFmts count="1"><numFmt numFmtId="170" formatCode="0.0&quot;kg&quot;"/></numFmts>' +
  '<fonts count="2" knownFonts="1"><font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>' +
  '<font><b/><strike/><sz val="12"/><color rgb="FFFF0000"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
  '<border diagonalUp="1"><left style="hair"><color auto="1"/></left><right/><top/><bottom/><diagonal style="thin"/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="170" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1"><alignment horizontal="left" indent="2"/><protection locked="0"/></xf>' +
  '<xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>';

const open = async (book: TestBook): Promise<OpenXlsx> => OpenXlsx.open(await xlsxFile(book));
const sheetOf = (xml: string, styles = LOOKS): Promise<OpenXlsx> =>
  open({ sheets: [{ name: 'S', xml }], styles });

/** Give cells of the worksheet shown another look, as a command does. */
function look(book: OpenXlsx, styles: Record<string, (style: CellStyle) => CellStyle | null>): OpenXlsx {
  const { state, tab, doc } = book;
  const changes = Object.entries(styles).map(([cell, change]) => {
    const [row, col] = place(cell);
    const before = doc.activeSheet.getStyle(row, col);
    return { row, col, before, after: change({ ...before }) };
  });
  state.pushEntry(tab, { label: 'x', ops: [{ type: 'styles', changes }] });
  return book;
}

const formats = (saved: SavedXlsx): string[] =>
  /<cellXfs[^>]*>(.*)<\/cellXfs>/s
    .exec(saved.part(STYLES))![1]
    .match(/<xf\s.*?(?:\/>(?!<alig|<prot)|<\/xf>)/gs)!;
const added = (saved: SavedXlsx, list: string): string => {
  const [before, after] = [partsOf(saved.old)[STYLES], saved.part(STYLES)].map(
    (xml) => new RegExp(`<${list}[^>]*>(.*)</${list}>`, 's').exec(xml)?.[1] ?? '',
  );
  expect(after.startsWith(before)).toBe(true);
  return after.slice(before.length);
};

describe('the look of a cell', () => {
  it('changes in a format of its own that keeps everything else about the old one', async () => {
    const book = await sheetOf(
      rowsXml([['<c s="1"><v>1</v></c>', '<c s="1"><v>2</v></c>', '<c><v>3</v></c>']]),
    );
    look(book, { A1: (style) => ({ ...style, italic: true, backgroundColor: '#ffff00' }) });
    expect(await book.losses()).toEqual([]);
    const saved = await book.save();
    expect(saved.changed().sort()).toEqual([STYLES, SHEET]);
    expect(saved.cells()).toBe(
      '<row r="1"><c r="A1" s="3"><v>1</v></c><c r="B1" s="1"><v>2</v></c><c r="C1"><v>3</v></c></row>',
    );
    expect(added(saved, 'cellXfs')).toBe(
      '<xf numFmtId="170" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1"><alignment horizontal="left" indent="2"/><protection locked="0"/></xf>',
    );
    expect(added(saved, 'fonts')).toBe(
      '<font><b/><i/><strike/><sz val="12"/><color rgb="FFFF0000"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>',
    );
    expect(added(saved, 'fills')).toBe(
      '<fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/><bgColor indexed="64"/></patternFill></fill>',
    );
    expect(added(saved, 'borders')).toBe('');
    expect(saved.part(STYLES)).toContain('<fonts count="3" knownFonts="1">');
    expect(saved.part(STYLES)).toContain('<cellXfs count="4">');
  });

  it('takes back what the user takes away', async () => {
    const book = await sheetOf(rowsXml([['<c s="1"><v>1</v></c>']]));
    look(book, { A1: () => ({ unlocked: true }) });
    const saved = await book.save();
    expect(added(saved, 'fonts')).toBe(
      '<font><sz val="11"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>',
    );
    expect(added(saved, 'borders')).toBe(''); // the first one of the file is as plain
    expect(added(saved, 'cellXfs')).toContain('numFmtId="0"');
    expect(added(saved, 'cellXfs')).toContain('<protection locked="0"/>');
    expect(added(saved, 'cellXfs')).not.toContain('horizontal');
    expect((await saved.back()).first.getStyle(0, 0)).toEqual({ unlocked: true });
  });

  it('comes back as it was given: fonts, borders, number formats and placement', async () => {
    const styles: CellStyle[] = [
      { bold: true, underline: true, textColor: '#0000ff', fontFamily: 'Meiryo', fontSize: 14 },
      { borderTop: '#112233', borderTopStyle: 'double', borderTopWidth: 'thick', borderLeft: '#000000' },
      { numberFormat: { kind: 'number', decimals: 2, thousands: true } },
      { numberFormat: { kind: 'currency', decimals: 0, thousands: true, currencySymbol: '¥' } },
      { horizontalAlign: 'right', verticalAlign: 'top' },
      ...FINER_LOOKS,
    ];
    const book = await sheetOf(rowsXml([styles.map((_, i) => `<c><v>${i + 1}</v></c>`)]));
    look(book, Object.fromEntries(styles.map((style, i) => [cellLabel(0, i), () => style])));
    const back = await (await book.save()).back();
    expect(styles.map((_, col) => back.first.getStyle(0, col))).toEqual(styles);
  });

  it('is shown with the number format codes of the file, which stay as they are', async () => {
    const book = await sheetOf(rowsXml([['<c s="1"><v>1.25</v></c>', '<c><v>-1980</v></c>']]));
    expect(book.doc.getDisplayValue(0, 0)).toBe('1.3kg');
    const numberFormat = {
      kind: 'number',
      decimals: 0,
      thousands: true,
      code: '#,##0"円";[Red]-#,##0"円"',
    } as const;
    book.type({ A1: '2.5' });
    look(book, { A1: (style) => ({ ...style, bold: true }), B1: () => ({ numberFormat }) });
    expect(await book.losses()).toEqual([]);
    const saved = await book.save();
    expect(added(saved, 'numFmts')).toBe(
      '<numFmt numFmtId="171" formatCode="#,##0&quot;円&quot;;[Red]-#,##0&quot;円&quot;"/>',
    );
    const back = await saved.back();
    expect([back.shown('A1'), back.shown('B1')]).toEqual(['2.5kg', '-1,980円']);
    expect(back.first.getStyle(0, 1)).toEqual({ numberFormat });
  });

  it('is written once for all cells that get the same, and one the file has is used again', async () => {
    const plain = '<c s="2"><v>1</v></c>';
    const book = await sheetOf(rowsXml([[plain, plain, plain], ['<c><v>1</v></c>']]));
    const bold = (style: CellStyle): CellStyle => ({ ...style, bold: true });
    look(book, { A1: bold, B1: bold, C1: bold, A2: bold });
    const first = await book.save();
    expect(first.cells().match(/ s="\d+"/g)).toEqual([' s="3"', ' s="3"', ' s="3"', ' s="4"']);
    look(book, { B1: ({ bold: _, ...rest }) => rest });
    const second = await book.save();
    expect(second.changed()).not.toContain(SHEET.replace('sheet1', 'sheet2'));
    expect(formats(second).length).toBeLessThanOrEqual(6);
    look(book, { B1: bold });
    expect((await book.save()).cells()).toContain('<c r="B1" s="3">');
  });

  it('is written for blank cells and cells past the end, on top of their row or column', async () => {
    const book = await sheetOf(
      '<dimension ref="A1:B2"/><cols><col min="2" max="2" width="9" style="1" customWidth="1"/></cols>' +
        '<sheetData><row r="1" spans="1:1"><c r="A1"><v>1</v></c></row><row r="2" spans="1:2"><c r="B2" s="1"><v>1</v></c></row></sheetData>',
    );
    const fill = (style: CellStyle): CellStyle => ({ ...style, backgroundColor: '#00ff00' });
    book.type({ A4: 'x' });
    look(book, { B1: fill, A3: fill, A4: fill });
    const saved = await book.save();
    expect(saved.sheet()).toContain('<dimension ref="A1:B4"/>');
    expect(saved.cells()).toBe(
      '<row r="1" spans="1:2"><c r="A1"><v>1</v></c><c r="B1" s="3"/></row><row r="2" spans="1:2"><c r="B2" s="1"><v>1</v></c></row>' +
        '<row r="3"><c r="A3" s="4"/></row><row r="4"><c r="A4" s="4" t="inlineStr"><is><t>x</t></is></c></row>',
    );
    expect(added(saved, 'cellXfs')).toContain('<xf numFmtId="170" fontId="1" fillId="2" borderId="1"');
  });

  it('taken back leaves the file as it was', async () => {
    const book = await sheetOf(rowsXml([['<c s="1"><v>1</v></c>']]));
    look(book, { A1: (style) => ({ ...style, italic: true }) });
    look(book, { A1: ({ italic: _, ...rest }) => rest });
    expect((await book.save()).changed()).toEqual([]);
  });

  it('keeps a formula, and does not ask for a calculation', async () => {
    const book = await sheetOf(
      rowsXml([['<c><v>1</v></c>', '<c><f>A1+1</f><v>2</v></c>', '<c t="e"><f>FOO()</f><v>#NAME?</v></c>']]),
    );
    look(book, { B1: () => ({ bold: true }), C1: () => ({ bold: true }) });
    const saved = await book.save();
    expect(saved.changed().sort()).toEqual([STYLES, SHEET]);
    expect(saved.cells()).toContain(
      '<c r="B1" s="3"><f>A1+1</f><v>2</v></c><c r="C1" t="e" s="3"><f>FOO()</f>',
    );
  });

  it('goes with a new content, whose kind follows the new number format', async () => {
    const book = await sheetOf(
      rowsXml([['<c><v>1</v></c>', '<c t="s"><v>0</v></c>']]).replace(
        't="s"><v>0</v>',
        't="inlineStr"><is><t>2026-01-31</t></is>',
      ),
    );
    const date = { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy/mm/dd' } as const;
    book.type({ A1: '2026-01-30' });
    look(book, { A1: () => ({ numberFormat: date }), B1: () => ({ numberFormat: date }) });
    const saved = await book.save();
    expect(saved.cells()).toBe(
      '<row r="1"><c r="A1" s="3"><v>46052</v></c><c r="B1" s="3"><v>46053</v></c></row>',
    );
    // Without the date format the app shows the text again.
    look(book, { B1: () => null });
    expect((await (await book.save()).back()).shown('B1')).toBe('2026-01-31');
  });

  it('wraps a text typed with line breaks, whose row then finds its height', async () => {
    const book = await sheetOf(
      '<sheetData><row r="1" ht="15"><c r="A1" s="1"><v>1</v></c></row><row r="2" ht="30" customHeight="1"><c r="A2"><v>1</v></c></row></sheetData>',
    );
    book.type({ A1: 'a\nb', A2: 'a\nb' });
    const saved = await book.save();
    expect(saved.sheet()).toContain('<row r="1"><c r="A1" s="3"');
    expect(saved.sheet()).toContain('<row r="2" ht="30" customHeight="1"><c r="A2" s="4"');
    expect(added(saved, 'cellXfs')).toContain('<alignment horizontal="left" indent="2" wrapText="1"/>');
  });

  it('is written with the prefix the styles part has, and into lists it lacks', async () => {
    const styles = `<x:styleSheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:cellXfs count="1"><x:xf/></x:cellXfs></x:styleSheet>`;
    const book = await open({
      sheets: [{ name: 'S', xml: rowsXml([['<c><v>1</v></c>']]) }],
      parts: { [STYLES]: styles },
    });
    look(book, { A1: () => ({ bold: true, backgroundColor: '#00ff00', borderTop: '#000000' }) });
    const saved = await book.save();
    expect(saved.part(STYLES)).toBe(
      '<x:styleSheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<x:fonts count="2"><x:font/><x:font><x:b/></x:font></x:fonts>' +
        '<x:fills count="3"><x:fill><x:patternFill patternType="none"/></x:fill><x:fill><x:patternFill patternType="gray125"/></x:fill>' +
        '<x:fill><x:patternFill patternType="solid"><x:fgColor rgb="FF00FF00"/><x:bgColor indexed="64"/></x:patternFill></x:fill></x:fills>' +
        '<x:borders count="2"><x:border/><x:border><x:top style="thin"><x:color rgb="FF000000"/></x:top></x:border></x:borders>' +
        '<x:cellXfs count="2"><x:xf/><x:xf fontId="1" applyFont="1" fillId="2" applyFill="1" borderId="1" applyBorder="1"/></x:cellXfs></x:styleSheet>',
    );
    expect((await saved.back()).first.getStyle(0, 0)).toEqual({
      bold: true,
      backgroundColor: '#00ff00',
      borderTop: '#000000',
    });
  });

  it('is counted when the file has no styles part to put it in', async () => {
    const file = await xlsxFile({
      sheets: [{ name: 'S', xml: rowsXml([['<c><v>1</v></c>']]) }],
      parts: { [STYLES]: '<other/>' },
    });
    const book = await OpenXlsx.open(file);
    look(book, { A1: () => ({ bold: true }) });
    expect(await book.losses()).toEqual(['style: 1 at S!A1']);
    expect((await book.save()).changed()).toEqual([]);
  });
});

describe('text whose parts have fonts of their own', () => {
  const strings =
    '<si><t>plain</t></si><si><r><t>re</t></r><r><rPr><b/><sz val="11"/><rFont val="Calibri"/></rPr><t>d</t></r></si>';
  const book = (): Promise<OpenXlsx> =>
    open({
      sheets: [{ name: 'S', xml: rowsXml([['<c t="s"><v>0</v></c>', '<c t="s"><v>1</v></c>']]) }],
      strings,
      styles: LOOKS,
    });

  it('is written with its parts', async () => {
    const changed = look(await book(), {
      A1: () => ({ runs: [{ text: 'pl' }, { text: 'ain', textColor: '#ff0000' }] }),
    });
    const saved = await changed.save();
    expect(saved.changed()).toEqual([SHEET]);
    expect(saved.cells()).toContain(
      '<c r="A1" t="inlineStr"><is><r><t>pl</t></r><r><rPr><rFont val="Calibri"/><color rgb="FFFF0000"/><sz val="11"/></rPr><t>ain</t></r></is></c><c r="B1" t="s">',
    );
    expect((await saved.back()).first.getStyle(0, 0)?.runs).toEqual([
      { text: 'pl' },
      { text: 'ain', textColor: '#ff0000' },
    ]);
  });

  it('stays where only the cell around it changes, and follows a font given to all of it', async () => {
    const filled = look(await book(), { B1: (style) => ({ ...style, backgroundColor: '#00ff00' }) });
    expect((await filled.save()).cells()).toContain('<c r="B1" t="s" s="3"><v>1</v></c>');
    const plain = look(await book(), { B1: ({ runs: _, ...style }) => ({ ...style, bold: true }) });
    expect((await plain.save()).cells()).toContain('<c r="B1" s="3" t="inlineStr"><is><t>red</t></is></c>');
  });
});

describe('sizes and view settings', () => {
  const cells = rowsXml([
    ['<c><v>1</v></c>', '<c><v>2</v></c>', '<c><v>3</v></c>'],
    ['<c><v>4</v></c>'],
    ['<c><v>5</v></c>'],
  ]);

  it('writes the widths of the columns resized, and splits what the file says of several', async () => {
    const book = await sheetOf(
      `<cols><col min="1" max="3" width="10" style="1" bestFit="1"/><col min="5" max="9" width="3" hidden="1"/></cols>${cells}`,
    );
    book.tab.colWidths[1] = 187;
    const saved = await book.save();
    expect(saved.changed()).toEqual([SHEET]);
    expect(saved.sheet()).toContain(
      '<cols><col min="1" max="1" width="10" style="1" bestFit="1"/>' +
        '<col min="2" max="2" width="25.71484375" style="1" customWidth="1"/><col min="3" max="3" width="10" style="1" bestFit="1"/><col min="5" max="9" width="3" hidden="1"/></cols>',
    );
    expect((await saved.back()).first.displayColWidths[1]).toBe(187);
  });

  it('makes the list of columns where the file has none', async () => {
    const book = await sheetOf(
      `<sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cells}`,
    );
    book.tab.colWidths = [100, 100, 0];
    const saved = await book.save();
    expect(saved.sheet()).toContain(
      '<sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="2" width="13.28515625" customWidth="1"/></cols><sheetData>',
    );
  });

  it('writes the heights of the rows resized, blank ones included, and takes them away', async () => {
    const book = await sheetOf(cells.replace('<row r="2">', '<row r="2" ht="40" customHeight="1">'));
    setRowHeights(book.state, book.tab, [0], 48);
    setRowHeights(book.state, book.tab, [1], null);
    book.state.insertRows(book.tab, 3, 2);
    setRowHeights(book.state, book.tab, [4], 20);
    const saved = await book.save();
    expect(saved.changed()).toEqual([SHEET]);
    expect(saved.cells().match(/<row[^>]*>/g)).toEqual([
      '<row r="1" ht="36" customHeight="1">',
      '<row r="2">',
      '<row r="3">',
      '<row r="5" ht="15" customHeight="1"/>',
    ]);
  });

  it('gives a row the height its new look needs where the file does not have rows find their own', async () => {
    const fixed = '<sheetFormatPr defaultRowHeight="18" customHeight="1"/>';
    const book = await sheetOf(fixed + cells.replace('<row r="2">', '<row r="2" ht="22">'));
    const size = (fontSize: number) => (style: CellStyle) => ({ ...style, fontSize });
    book.type({ A5: 'a\nb' });
    look(book, { A1: size(30), A2: size(9), A3: size(9) });
    const saved = await book.save();
    expect(saved.cells().match(/<row[^>]*>/g)).toEqual([
      '<row r="1" ht="43">',
      '<row r="2">',
      '<row r="3">',
      '<row r="5" ht="32">',
    ]);
  });

  it('freezes panes, keeps the selection, and unfreezes', async () => {
    const view =
      '<sheetViews><sheetView tabSelected="1" topLeftCell="A9" workbookViewId="0"><selection activeCell="B2" sqref="B2:C3"/></sheetView></sheetViews>';
    const book = await open({
      sheets: [{ name: 'S', xml: view + cells }],
      before: '<workbookPr/><bookViews><workbookView/></bookViews>',
    });
    book.state.setTabFreeze(book.tab, { rows: 1, cols: 1 });
    const saved = await book.save();
    expect(saved.changed()).toEqual([SHEET]);
    expect(saved.sheet()).toContain(
      '<sheetView tabSelected="1" workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/><selection activeCell="B2" sqref="B2:C3" pane="bottomRight"/></sheetView>',
    );
    expect((await saved.back()).first.view.freeze).toEqual({ rows: 1, cols: 1 });
    book.state.setTabFreeze(book.tab, null);
    expect((await book.save()).sheet()).toContain(
      '<sheetView tabSelected="1" workbookViewId="0"><selection activeCell="B2" sqref="B2:C3"/></sheetView>',
    );
  });

  it('writes grid lines, a zoom the user set and the color of the tab, with the window they need', async () => {
    const book = await sheetOf(`<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>${cells}`);
    const { state, tab, doc } = book;
    doc.activeSheet.displayLook.gridlines = false;
    state.setTabZoom(tab, 150);
    state.setSheetTabColor(tab, doc.activeSheetId, '#ff0000');
    expect(await book.losses()).toEqual([]);
    const saved = await book.save();
    expect(saved.changed().sort()).toEqual([BOOK, SHEET]);
    expect(saved.part(BOOK)).toContain('<bookViews><workbookView/></bookViews><sheets>');
    expect(saved.sheet()).toContain(
      '<sheetPr><tabColor rgb="FFFF0000"/><pageSetUpPr fitToPage="1"/></sheetPr>' +
        '<sheetViews><sheetView workbookViewId="0" showGridLines="0" zoomScale="150" zoomScaleNormal="150"/></sheetViews><sheetData>',
    );
    const back = await saved.back();
    expect([back.first.tabColor, back.first.displayZoom, back.first.displayLook.gridlines]).toEqual([
      '#ff0000',
      150,
      false,
    ]);
  });

  it('leaves out zeros and shows them again', async () => {
    const book = await sheetOf(
      `<sheetViews><sheetView showZeros="0" workbookViewId="0"/></sheetViews>${cells}`,
    );
    const { displayLook } = book.doc.activeSheet;
    expect(displayLook).toEqual({ hidesZeros: true });
    book.doc.activeSheet.displayLook = {};
    const shown = await book.save();
    expect(shown.sheet()).toContain('<sheetView workbookViewId="0"/>');
    book.doc.activeSheet.displayLook = displayLook;
    const saved = await book.save();
    expect(saved.sheet()).toContain('<sheetView workbookViewId="0" showZeros="0"/>');
    expect((await saved.back()).first.displayLook).toEqual({ hidesZeros: true });
  });

  it('writes nothing for a worksheet that was only looked at', async () => {
    const book = await open({
      sheets: [
        { name: 'S', xml: cells },
        { name: 'T', xml: cells },
      ],
    });
    book.state.setTabZoom(book.tab, 130);
    book.select(1).select(0);
    expect((await book.save()).changed().sort()).toEqual([BOOK, SHEET]);
  });
});
