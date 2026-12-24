// SPDX-License-Identifier: MIT
/** Changes saved back into an `.xlsx` file: what is written, and that everything else stays. */
import { xlsxShown } from '../../../../../src/app/commands/xlsx-look';
import { describe, expect, it } from 'vitest';
import { cellLabel } from '../../../../../src/core/formula';
import { editableXlsx } from '../../../../../src/core/interchange/xlsx/edit';
import { importXlsx } from '../../../../../src/core/interchange/xlsx/import';
import { buildZip } from '../../../../../src/core/interchange/xlsx/zip';
import { OpenXlsx, partsOf } from '../../../../support/xlsx-edits';
import { rowsXml, type TestBook, xlsxFile } from '../../../../support/xlsx-files';

const BOOK = 'xl/workbook.xml';
const SHEET = 'xl/worksheets/sheet1.xml';

const open = async (book: TestBook): Promise<OpenXlsx> => OpenXlsx.open(await xlsxFile(book));
const sheetOf = (xml: string, more: Partial<TestBook> = {}): Promise<OpenXlsx> =>
  open({ sheets: [{ name: 'S', xml }], ...more });

describe('saving into an .xlsx file: values', () => {
  it('writes the changed cells and leaves every other byte', async () => {
    const book = await sheetOf(
      '<sheetPr/><dimension ref="A1:C2"/><sheetData>' +
        '<row r="1" spans="1:3" ht="20" customHeight="1"><c r="A1" s="1"><v>1</v></c><c r="C1" t="s"><v>0</v></c></row>' +
        '<row r="2"><c r="A2"><v>2</v></c></row></sheetData><pageMargins left="0.7"/>',
      {
        strings: '<si><t>keep</t></si>',
        styles: '<cellXfs count="2"><xf/><xf numFmtId="4"/></cellXfs>',
      },
    );
    const saved = await book.type({ A1: '10', B1: 'あ<&>"', B2: '2.50' }).save();
    expect(saved.changed()).toEqual([SHEET]);
    expect(saved.sheet()).toBe(
      saved.sheet().slice(0, saved.sheet().indexOf('<sheetPr/>')) +
        '<sheetPr/><dimension ref="A1:C2"/><sheetData>' +
        '<row r="1" spans="1:3" ht="20" customHeight="1"><c r="A1" s="1"><v>10</v></c>' +
        '<c r="B1" t="inlineStr"><is><t>あ&lt;&amp;&gt;&quot;</t></is></c><c r="C1" t="s"><v>0</v></c></row>' +
        '<row r="2"><c r="A2"><v>2</v></c><c r="B2"><v>2.5</v></c></row></sheetData>' +
        '<pageMargins left="0.7"/></worksheet>',
    );
    expect((await saved.back()).input('B1')).toBe('あ<&>"');
  });

  it('adds rows and cells the file does not have, in their order', async () => {
    const book = await sheetOf(
      '<dimension ref="B2"/><sheetData><row r="2" spans="2:2"><c r="B2"><v>1</v></c></row><row r="5"/></sheetData>',
    );
    const saved = await book.type({ A2: 'a', A1: '0', C3: '3', D5: '5' }).save();
    expect(saved.cells()).toBe(
      '<row r="1"><c r="A1"><v>0</v></c></row>' +
        '<row r="2" spans="1:2"><c r="A2" t="inlineStr"><is><t>a</t></is></c><c r="B2"><v>1</v></c></row>' +
        '<row r="3"><c r="C3"><v>3</v></c></row>' +
        '<row r="5"><c r="D5"><v>5</v></c></row>',
    );
    expect(saved.sheet()).toContain('<dimension ref="A1:D5"/>');
  });

  it('fills a worksheet with no cells, and cells written without their references', async () => {
    const book = await open({
      sheets: [
        { name: 'S', xml: '<sheetData/>' },
        { name: 'T', xml: '<sheetData><row><c><v>1</v></c><c><v>2</v></c></row></sheetData>' },
      ],
    });
    const saved = await book.type({ A1: 'x' }).select(1).type({ B1: '3' }).save();
    expect(saved.cells(1)).toBe('<row r="1"><c r="A1" t="inlineStr"><is><t>x</t></is></c></row>');
    expect(saved.cells(2)).toBe('<row><c><v>1</v></c><c r="B1"><v>3</v></c></row>');
  });

  it('keeps the format of a cell it empties, and gives a new cell that of its row or column', async () => {
    const book = await sheetOf(
      '<cols><col min="2" max="2" style="1"/></cols><sheetData>' +
        '<row r="1"><c r="A1" s="1"><v>1</v></c></row>' +
        '<row r="2" s="1" customFormat="1"><c r="C2"><v>1</v></c></row></sheetData>',
      { styles: '<cellXfs count="2"><xf/><xf numFmtId="4"/></cellXfs>' },
    );
    const saved = await book.type({ A1: '', B1: '1', A2: '2' }).save();
    expect(saved.cells()).toBe(
      '<row r="1"><c r="A1" s="1"/><c r="B1" s="1"><v>1</v></c></row>' +
        '<row r="2" s="1" customFormat="1"><c r="A2" s="1"><v>2</v></c><c r="C2"><v>1</v></c></row>',
    );
  });

  it('writes a date typed into a date cell as a date, and digits typed into a text cell as text', async () => {
    const book = await sheetOf(
      rowsXml([['<c s="1"><v>45000</v></c>', '<c s="2" t="inlineStr"><is><t>a</t></is></c>']]),
      {
        styles: '<cellXfs count="3"><xf/><xf numFmtId="14"/><xf numFmtId="49"/></cellXfs>',
      },
    );
    const saved = await book.type({ A1: '2026-12-23', B1: '0012' }).save();
    expect(saved.cells()).toBe(
      '<row r="1"><c r="A1" s="1"><v>46379</v></c><c r="B1" s="2" t="inlineStr"><is><t>0012</t></is></c></row>',
    );
  });

  it('writes dates and times typed into cells without a format as dates, with formats of their own', async () => {
    const book = await sheetOf(rowsXml([['<c><v>1</v></c>', '<c><f>MAX(A:A)</f><v>1</v></c>']]), {
      styles: '<cellXfs count="1"><xf/></cellXfs>',
    });
    const typed = { A2: '2026-12-24', A3: '10:30', A4: '2026/1/5 9:30', B2: '=A2+7', B3: 'text' };
    expect(await book.type(typed).losses()).toEqual([]);
    const saved = await book.save();
    expect(saved.cells()).toBe(
      '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><f>MAX(A:A)</f><v>46380</v></c></row>' +
        '<row r="2"><c r="A2" s="1"><v>46380</v></c><c r="B2" s="1"><f>A2+7</f><v>46387</v></c></row>' +
        '<row r="3"><c r="A3" s="2"><v>0.4375</v></c><c r="B3" t="inlineStr"><is><t>text</t></is></c></row>' +
        '<row r="4"><c r="A4" s="3"><v>46027.395833333336</v></c></row>',
    );
    const styles = saved.part('xl/styles.xml');
    expect([...styles.matchAll(/formatCode="([^"]*)"/g)].map(([, code]) => code)).toEqual([
      ...['yyyy-mm-dd', 'h:mm', 'yyyy/m/d h:mm'],
    ]);
    expect(styles).not.toContain('<alignment');
    const back = await saved.back();
    expect(['A2', 'A3', 'A4', 'B2'].map((cell) => back.shown(cell))).toEqual([
      ...['2026-12-24', '10:30', '2026/1/5 9:30', '2026-12-31'],
    ]);
  });

  it('writes a time typed over text as a time, and nothing once that is taken back', async () => {
    const book = await sheetOf(rowsXml([['<c t="inlineStr"><is><t>10:30</t></is></c>']]), {
      styles: '<cellXfs count="1"><xf/></cellXfs>',
    });
    expect(book.doc.evaluateCell(0, 0).type).toBe('string');
    const { bytes } = book.original;
    book.type({ A1: '12:00' });
    expect(book.doc.evaluateCell(0, 0).type).toBe('number');
    book.state.undo(book.tab);
    expect((await book.save()).bytes).toBe(bytes);
    book.type({ A1: '12:00' });
    expect((await book.save()).cells()).toBe('<row r="1"><c r="A1" s="1"><v>0.5</v></c></row>');
  });

  it('keeps the spaces and line breaks of a text', async () => {
    const book = await sheetOf(rowsXml([['<c><v>1</v></c>']]));
    const saved = await book.type({ A1: ' a\n b ' }).save();
    expect(saved.cells()).toContain('<t xml:space="preserve"> a\n b </t>');
    expect((await saved.back()).input('A1')).toBe(' a\n b ');
  });

  it('writes the same bytes for changes taken back, and when nothing changed', async () => {
    const book = await sheetOf(rowsXml([['<c><v>1</v></c>', '<c><v>2</v></c>']]));
    const { bytes } = book.original;
    expect((await book.save()).bytes).toBe(bytes);
    book.type({ A1: '5', B1: '6' });
    book.state.undo(book.tab);
    book.type({ A1: '1' });
    expect((await book.save()).bytes).toBe(bytes);
  });

  it('saves again into what it saved', async () => {
    const book = await sheetOf(rowsXml([['<c><v>1</v></c>', '<c><v>2</v></c>']]));
    await book.type({ A1: '3', A2: 'new' }).save();
    const saved = await book.type({ B1: '4', A2: 'newer' }).save();
    expect(saved.cells()).toBe(
      '<row r="1"><c r="A1"><v>3</v></c><c r="B1"><v>4</v></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>newer</t></is></c></row>',
    );
  });

  it('keeps a prefix the file writes its elements with', async () => {
    const book = await sheetOf('', {
      parts: {
        [SHEET]:
          '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>' +
          '<!-- <x:row r="9"> --><x:row r="1"><x:c r="A1"><x:v>1</x:v></x:c></x:row></x:sheetData></x:worksheet>',
      },
    });
    const saved = await book.type({ A1: '2', B1: 'b' }).save();
    expect(saved.cells()).toBe(
      '<!-- <x:row r="9"> --><x:row r="1"><x:c r="A1"><x:v>2</x:v></x:c>' +
        '<x:c r="B1" t="inlineStr"><x:is><x:t>b</x:t></x:is></x:c></x:row>',
    );
  });

  it('leaves the file alone when its cells are out of order', async () => {
    const cells = ['<c r="B1"><v>1</v></c><c r="A1"><v>2</v></c>', '<c r="A1"><v>2</v></c>'];
    for (const row of cells) {
      const book = await sheetOf(`<sheetData><row r="2">${row}</row><row r="1"/></sheetData>`);
      await expect(book.type({ A2: '9' }).save()).rejects.toThrow('nothing was written');
    }
  });
});

describe('saving into an .xlsx file: formulas', () => {
  it('writes a formula as the file spells it, with its result, and asks for a recalculation', async () => {
    const book = await sheetOf(rowsXml([['<c><v>1</v></c>', '<c><v>2</v></c>']]), {
      after: '<definedNames><definedName name="n">S!$A$1</definedName></definedNames>',
    });
    const saved = await book.type({ C1: '=CONCAT(A1:B1,"<x>")' }).save();
    expect(saved.cells()).toContain(
      '<c r="C1" t="str"><f>_xlfn.CONCAT(A1:B1,&quot;&lt;x&gt;&quot;)</f><v>12&lt;x&gt;</v></c>',
    );
    expect(saved.changed().sort()).toEqual([BOOK, SHEET]);
    expect(saved.part(BOOK)).toMatch(/<\/definedNames><calcPr fullCalcOnLoad="1"\/><\/workbook>$/);
  });

  it('stores the new results of formulas that read a changed cell, and of those only', async () => {
    const book = await open({
      sheets: [
        {
          name: 'S',
          xml: rowsXml([['<c><v>1</v></c>', '<c><f>A1*2</f><v>2</v></c>', '<c><f>7+0</f><v>7</v></c>']]),
        },
        {
          name: 'T',
          xml: rowsXml([['<c t="str"><f>S!B1&amp;"円"</f><v>2円</v></c>'], ['<c><f>1+1</f></c>']]),
        },
      ],
      after: '<calcPr calcId="191029" fullCalcOnLoad="0"/>',
    });
    const saved = await book.type({ A1: '21' }).save();
    expect(saved.cells(1)).toBe(
      '<row r="1"><c r="A1"><v>21</v></c><c r="B1"><f>A1*2</f><v>42</v></c><c r="C1"><f>7+0</f><v>7</v></c></row>',
    );
    expect(saved.cells(2)).toBe(
      '<row r="1"><c r="A1" t="str"><f>S!B1&amp;"円"</f><v>42円</v></c></row><row r="2"><c r="A2"><f>1+1</f></c></row>',
    );
    expect(saved.part(BOOK)).toContain('<calcPr calcId="191029" fullCalcOnLoad="1"/>');
  });

  it('changes the kind of a stored result with it', async () => {
    const book = await sheetOf(
      rowsXml([
        ['<c><v>1</v></c>', '<c><f>1/A1</f><v>1</v></c>', '<c t="str"><f>IF(A1=1,"x",A1)</f><v>x</v></c>'],
      ]),
    );
    const saved = await book.type({ A1: '0' }).save();
    expect(saved.cells()).toBe(
      '<row r="1"><c r="A1"><v>0</v></c><c r="B1" t="e"><f>1/A1</f><v>#DIV/0!</v></c><c r="C1"><f>IF(A1=1,"x",A1)</f><v>0</v></c></row>',
    );
  });

  it('keeps a formula the app does not have, with its stored result', async () => {
    const formula = '<c r="B1"><f>CUBEVALUE("c",A1)</f><v>8</v></c>';
    const book = await sheetOf(`<sheetData><row r="1"><c r="A1"><v>1</v></c>${formula}</row></sheetData>`);
    expect(book.doc.sheets[0].getValue(0, 1)).toBe('8');
    const saved = await book.type({ A1: '2' }).save();
    expect(saved.cells()).toBe(`<row r="1"><c r="A1"><v>2</v></c>${formula}</row>`);
    expect(saved.part(BOOK)).toContain('fullCalcOnLoad="1"');
  });

  it('stores no result for a function the app does not have', async () => {
    const book = await sheetOf(rowsXml([['<c><v>1</v></c>']]));
    const saved = await book.type({ B1: '=ARABIC(A1)' }).save();
    expect(saved.cells()).toContain('<c r="B1"><f>_xlfn.ARABIC(A1)</f></c>');
  });

  it('writes only the result of a formula other applications do not have, and keeps it up', async () => {
    const book = await sheetOf(rowsXml([['<c><v>2</v></c>', '<c><v>1</v></c>']]));
    book.type({ C1: '=COUNTIF(SORT(A1:B1),2)' });
    expect(await book.losses()).toEqual(['formula: 1 at S!C1']);
    expect((await book.save()).cells()).toContain('<c r="C1"><v>1</v></c>');
    book.type({ B1: '2' });
    expect(await book.losses()).toEqual([]);
    expect((await book.save()).cells()).toContain('<c r="C1"><v>2</v></c>');
    book.type({ C1: '5' });
    expect((await book.save()).cells()).toContain('<c r="C1"><v>5</v></c>');
    expect((await book.type({ B1: '9' }).save()).cells()).toContain('<c r="C1"><v>5</v></c>');
  });

  it('takes the list of formula cells out when a formula comes or goes, and keeps it otherwise', async () => {
    const chain = {
      'xl/calcChain.xml': '<calcChain><c r="B1" i="1"/></calcChain>',
      '[Content_Types].xml':
        '<Types><Default Extension="xml"/><Override PartName="/xl/calcChain.xml" ContentType="x"/><Override PartName="/xl/styles.xml" ContentType="y"/></Types>',
    };
    const file = await xlsxFile({
      sheets: [{ name: 'S', xml: rowsXml([['<c><v>1</v></c>', '<c><f>A1</f><v>1</v></c>']]) }],
      parts: chain,
    });
    const rels = 'xl/_rels/workbook.xml.rels';
    const link =
      '<Relationship Id="rId50" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/calcChain" Target="calcChain.xml"/>';
    const all = partsOf(file);
    const before = all[rels];
    all[rels] = before.replace('</Relationships>', `${link}</Relationships>`);
    const encoder = new TextEncoder();
    const bytes = await buildZip(
      Object.entries(all).map(([name, text]) => ({ name, data: encoder.encode(text) })),
    );
    const kept = await (await OpenXlsx.open(bytes)).type({ A1: '2', B1: '=A1+1' }).save();
    expect(kept.changed().sort()).toEqual([BOOK, SHEET]);
    const gone = await (await OpenXlsx.open(bytes)).type({ B1: '3' }).save();
    expect(partsOf(gone.bytes)).not.toHaveProperty(['xl/calcChain.xml']);
    expect(gone.part(rels)).toBe(before);
    expect(gone.part('[Content_Types].xml')).toBe(
      '<Types><Default Extension="xml"/><Override PartName="/xl/styles.xml" ContentType="y"/></Types>',
    );
  });
});

describe('saving into an .xlsx file: formulas of several cells', () => {
  /** B1:B3 share `A1*2`, from the cell `first` on. */
  const shared = (cells: string[]): string =>
    rowsXml(cells.map((cell, i) => [`<c><v>${i + 1}</v></c>`, cell]));
  const SHARED = [
    '<c><f t="shared" ref="B1:B3" si="0">A1*2</f><v>2</v></c>',
    '<c><f t="shared" si="0"/><v>4</v></c>',
    '<c><f t="shared" si="0"/><v>6</v></c>',
  ];

  it('hands a shared formula over when the cell that holds it changes', async () => {
    const book = await sheetOf(shared(SHARED));
    const saved = await book.type({ B1: '0', A3: '5' }).save();
    expect(saved.cells()).toBe(
      '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>0</v></c></row>' +
        '<row r="2"><c r="A2"><v>2</v></c><c r="B2"><f t="shared" ref="B2:B3" si="0">A2*2</f><v>4</v></c></row>' +
        '<row r="3"><c r="A3"><v>5</v></c><c r="B3"><f t="shared" si="0"/><v>10</v></c></row>',
    );
    const back = await saved.back();
    expect([back.input('B2'), back.input('B3')]).toEqual(['=A2*2', '=A3*2']);
  });

  it('leaves the others sharing when one of them changes', async () => {
    const saved = await (await sheetOf(shared(SHARED))).type({ B2: '=A2+1' }).save();
    expect(saved.cells()).toContain('<c r="B1"><f t="shared" ref="B1:B3" si="0">A1*2</f><v>2</v></c>');
    expect(saved.cells()).toContain('<c r="B2"><f>A2+1</f><v>3</v></c>');
    expect(saved.cells()).toContain('<c r="B3"><f t="shared" si="0"/><v>6</v></c>');
  });

  it('gives each cell its own formula where no cell can hold it for the rest', async () => {
    const book = await sheetOf(
      '<sheetData><row r="1"><c r="B1"><f t="shared" ref="A1:B2" si="3">$D1&amp;E$1</f><v/></c></row>' +
        '<row r="2"><c r="B2"><f t="shared" si="3"/></c></row><row r="3"><c r="A3"><f t="shared" si="3"/></c></row></sheetData>',
    );
    const saved = await book.type({ B1: 'x' }).save();
    expect(saved.cells()).toContain('<c r="B2"><f>$D2&amp;E$1</f></c>');
    expect(saved.cells()).toContain('<c r="A3"><f>$D3&amp;D$1</f></c>');
  });

  const ARRAY =
    '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="C1"><f t="array" ref="C1:C2">_xlfn._xlws.SORT(A1:A2)</f><v>1</v></c></row>' +
    '<row r="2"><c r="A2"><v>2</v></c><c r="C2"><v>2</v></c></row></sheetData>';

  it('stores the results of an array formula in every cell it fills', async () => {
    const saved = await (await sheetOf(ARRAY)).type({ A2: '-5' }).save();
    expect(saved.cells()).toContain(
      '<c r="C1"><f t="array" ref="C1:C2">_xlfn._xlws.SORT(A1:A2)</f><v>-5</v></c>',
    );
    expect(saved.cells()).toContain('<c r="C2"><v>1</v></c>');
  });

  it('clears the cells of an array formula whose own cell changes', async () => {
    const saved = await (await sheetOf(ARRAY)).type({ C1: '7' }).save();
    expect(saved.cells()).toBe(
      '<row r="1"><c r="A1"><v>1</v></c><c r="C1"><v>7</v></c></row><row r="2"><c r="A2"><v>2</v></c><c r="C2"/></row>',
    );
  });

  it('writes a formula with several results as an array formula over them', async () => {
    const book = await sheetOf(rowsXml([['<c><v>1</v></c>'], ['<c><v>2</v></c>'], ['<c><v>3</v></c>']]));
    const saved = await book.type({ B1: '=SORT(A1:A3,1,FALSE)' }).save();
    expect(saved.cells()).toBe(
      '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><f t="array" ref="B1:B3">_xlfn._xlws.SORT(A1:A3,1,-1)</f><v>3</v></c></row>' +
        '<row r="2"><c r="A2"><v>2</v></c><c r="B2"><v>2</v></c></row>' +
        '<row r="3"><c r="A3"><v>3</v></c><c r="B3"><v>1</v></c></row>',
    );
    const back = await saved.back();
    expect([back.input('B1'), back.input('B3'), back.shown('B3')]).toEqual(['=SORT(A1:A3,1,-1)', '', '1']);
  });

  it.each([
    ['=SUM(INT(A1:A2))', true],
    ['=SUM(ROW(A1:A2))', true],
    ['=COUNT(SEARCH("?",A1:A2))', true],
    ['=OR(A1:A2>2)', true],
    ['=SUM(TRANSPOSE(A1:A2))', true],
    ['=ROWS(UNIQUE(A1:A2))', true],
    // One value per argument, or lists that are read whole.
    ['=INT(A1)', false],
    ['=LARGE(A1:A2,1)', false],
    ['=NETWORKDAYS(A1,A2,A1:A2)', false],
    ['=SUM(CHOOSE(1,A1:A2,A2))', false],
    ['=SUMPRODUCT(INT(A1:A2))', false],
    ['=INDEX(A1:A2,2)', false],
  ])('marks %s as an array formula: %s', async (formula, marked) => {
    const book = await sheetOf(rowsXml([['<c><v>1</v></c>'], ['<c><v>3</v></c>']]));
    const saved = await book.type({ B1: formula }).save();
    expect(saved.cells().replace(' t="b"', '')).toContain(
      `<c r="B1"><f${marked ? ' t="array" ref="B1"' : ''}>`,
    );
  });

  it('lets an array formula that follows its result grow and shrink', async () => {
    const book = await sheetOf(
      '<sheetData><row r="1"><c r="A1"><v>2</v></c><c r="B1" cm="1"><f t="array" ref="B1:B2">_xlfn.SEQUENCE(A1)</f><v>1</v></c></row>' +
        '<row r="2"><c r="B2"><v>2</v></c></row></sheetData>',
    );
    const grown = await book.type({ C5: 'x', A1: '3' }).save();
    expect(grown.cells()).toContain('<c r="B1" cm="1"><f t="array" ref="B1:B3">_xlfn.SEQUENCE(A1)</f>');
    expect(grown.cells()).toContain('<row r="3"><c r="B3"><v>3</v></c></row>');
    const shrunk = await book.type({ A1: '1' }).save();
    expect(shrunk.cells()).toContain('ref="B1"');
    expect(shrunk.cells()).toContain('<row r="2"><c r="B2"/></row><row r="3"><c r="B3"/></row>');
  });
});

describe('saving into an .xlsx file: what is not written', () => {
  it('writes nothing while a change takes apart what belongs together', async () => {
    const file = await xlsxFile({
      sheets: [
        {
          name: 'S',
          xml:
            rowsXml([
              ['<c><v>1</v></c>'],
              ['<c><v>2</v></c>'],
              ['<c><f t="array" ref="A3:A4">{1;2}</f><v>1</v></c>'],
              ['<c><v>2</v></c>'],
              ['<c><v>3</v></c>'],
            ]) + '<mergeCells count="2"><mergeCell ref="A1:A2"/><mergeCell ref="A2:B2"/></mergeCells>',
        },
      ],
    });
    const changes: Array<[string, (book: OpenXlsx) => unknown]> = [
      ['mergedMoved: 1 at S!B2', ({ state, tab }) => state.moveAxis(tab, 'col', 1, 1, 0)],
      ['arrayMoved: 1 at S!A3', ({ state, tab }) => state.insertRows(tab, 3, 1)],
      ['arrayMoved: 1 at S!A3', ({ state, tab }) => state.deleteRows(tab, 2, 1)],
    ];
    for (const [loss, change] of changes) {
      const book = await OpenXlsx.open(file);
      expect(change(book)).toBeTruthy();
      book.type({ A1: '9' });
      expect(await book.losses()).toEqual(['blocked', loss]);
      await expect(book.save()).rejects.toThrow('nothing was written');
      book.state.undo(book.tab);
      book.state.undo(book.tab);
      expect(await book.losses()).toEqual([]);
    }
  });

  it('writes a shape, and says what of it the file has no place for', async () => {
    const book = await sheetOf(rowsXml([['<c><v>1</v></c>', '<c><v>2</v></c>']]));
    const { state, tab } = book;
    const shape = {
      id: 'o1',
      name: 'Box',
      kind: 'rect' as const,
      row: 0,
      col: 0,
      dx: 0,
      dy: 0,
      width: 50,
      height: 20,
    };
    state.pushEntry(tab, { label: 'x', ops: [{ type: 'objects', before: [], after: [shape] }] });
    expect(await book.losses()).toEqual([]);
    expect((await (await book.save()).back()).first.objects).toMatchObject([{ ...shape, id: 'o1' }]);
    state.pushEntry(tab, {
      label: 'x',
      ops: [{ type: 'objects', before: [shape], after: [{ ...shape, lockEdit: true }] }],
    });
    expect(await book.losses()).toEqual(['object: 1 at S!A1']);
    expect((await book.save()).bytes).toBe(book.original.bytes);
  });

  it('keeps what a table, a pivot table and an array are made of', async () => {
    const book = await open({
      sheets: [
        {
          name: 'S',
          xml:
            '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>h</t></is></c><c r="C1"><f t="array" ref="C1:C2">MMULT({1;2},{1})</f><v>1</v></c><c r="E1"><v>1</v></c><c r="F1"><v>5</v></c></row>' +
            '<row r="2"><c r="A2"><v>1</v></c><c r="C2"><v>2</v></c><c r="E2"><v>1</v></c></row></sheetData>' +
            '<mergeCells count="1"><mergeCell ref="E1:F2"/></mergeCells><tableParts count="1"><tablePart r:id="rId1"/></tableParts>',
          rels: [
            ['rId1', 'table', '../tables/table1.xml'],
            ['rId2', 'pivotTable', '../pivotTables/pivotTable1.xml'],
          ],
        },
      ],
      parts: {
        'xl/tables/table1.xml':
          '<table id="1" name="T" displayName="T" ref="A1:A2"><tableColumns count="1"><tableColumn id="1" name="h"/></tableColumns></table>',
        'xl/pivotTables/pivotTable1.xml':
          '<pivotTableDefinition><location ref="H1:I3"/></pivotTableDefinition>',
      },
    });
    book.type({ A1: 'head', A2: '9', C2: '9', E2: '', F1: 'x', H2: 'p' });
    expect(await book.losses()).toEqual([
      'arrayPart: 1 at S!C2',
      'pivotTable: 1 at S!H2',
      'merged: 1 at S!F1',
    ]);
    const saved = await book.save();
    expect(saved.changed().sort()).toEqual(['xl/tables/table1.xml', BOOK, SHEET]);
    expect(saved.part('xl/tables/table1.xml')).toContain('<tableColumn id="1" name="head"/>');
    expect(saved.cells()).toBe(
      '<row r="1"><c r="A1" t="inlineStr"><is><t>head</t></is></c><c r="C1"><f t="array" ref="C1:C2">MMULT({1;2},{1})</f><v>1</v></c><c r="E1"><v>1</v></c><c r="F1" t="inlineStr"><is><t>x</t></is></c></row>' +
        '<row r="2"><c r="A2"><v>9</v></c><c r="C2"><v>2</v></c><c r="E2"/></row>',
    );
  });

  it('says when a text is longer than a cell can hold', async () => {
    const book = await sheetOf(rowsXml([['<c><v>1</v></c>']]));
    book.type({ A1: 'あ'.repeat(32_768) });
    expect(await book.losses()).toEqual(['longText: 1 at S!A1']);
    expect((await (await book.save()).back()).input('A1')).toHaveLength(32_767);
  });
});

describe('files that cannot be saved into', () => {
  const editable = async (book: TestBook): Promise<boolean> => {
    const bytes = await xlsxFile(book);
    const read = await importXlsx(bytes, 'book.xlsx');
    return read.ok && editableXlsx(bytes, read, xlsxShown(read.doc, null)) !== null;
  };
  const sheets = [{ name: 'S', xml: rowsXml([['<c><v>1</v></c>']]) }];

  it('turns down dates counted from 1904 and a digital signature', async () => {
    expect(await editable({ sheets })).toBe(true);
    expect(await editable({ sheets, before: '<workbookPr date1904="1"/>' })).toBe(false);
    expect(await editable({ sheets, parts: { '_xmlsignatures/sig1.xml': '<Signature/>' } })).toBe(false);
  });

  it('does not write into a worksheet in another encoding', async () => {
    const text = partsOf(await xlsxFile({ sheets }))[SHEET];
    const utf16 = new Uint8Array([
      0xff,
      0xfe,
      ...new Uint8Array(new Uint16Array([...text].map((c) => c.charCodeAt(0))).buffer),
    ]);
    const file = await xlsxFile({ sheets, parts: { [SHEET]: utf16 } });
    const read = await importXlsx(file, 'book.xlsx');
    expect(read.ok).toBe(true);
    const book = await OpenXlsx.open(file);
    expect(await book.type({ [cellLabel(0, 0)]: '2' }).losses()).toEqual(['unwritable']);
  });
});
