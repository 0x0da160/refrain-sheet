// SPDX-License-Identifier: MIT
/** Pictures placed in cells of `.xlsx` files: read, shown, handed on by formulas, written, and kept by an edit. */
import { describe, expect, it } from 'vitest';
import { exportWorkbook } from '../../../../src/core/interchange/xlsx/export';
import { cellPicture, shownText } from '../../../../src/core/workbook/conditional/shown';
import { png } from '../../../support/xlsx-drawings';
import { OpenXlsx } from '../../../support/xlsx-edits';
import {
  importBothWays,
  opened,
  type ReadBook,
  relsXml,
  rowsXml,
  SHEET_NS,
  type TestBook,
  typesXml,
  xlsxFile,
} from '../../../support/xlsx-files';

const RICH = 'http://schemas.microsoft.com/office/spreadsheetml/2017/richdata';

/** The start of a GIF 3 × 2 px large, and of a BMP 5 × 4 px large stored from its top row down. */
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 3, 0, 2, 0, 0, 0, 0]);
const BMP = new Uint8Array([
  ...[0x42, 0x4d, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 40, 0, 0, 0],
  ...[5, 0, 0, 0, 0xfc, 0xff, 0xff, 0xff, 1, 0, 24, 0],
]);

/** What cells may stand for: two pictures, the second with a text, an error, a type of data, and a web picture. */
const VALUES =
  '<rv s="0"><v>0</v><v>5</v></rv><rv s="1"><v>1</v><v>5</v><v>A &quot;red&quot;_x000A_logo</v></rv>' +
  '<rv s="2"><v>0</v><v>8</v><v>0</v><v>1</v></rv><rv s="3"><v>7</v></rv><rv s="4"><v>0</v></rv>';
const STRUCTURES =
  '<s t="_localImage"><k n="_rvRel:LocalImageIdentifier" t="i"/><k n="CalcOrigin" t="i"/></s>' +
  '<s t="_localImage"><k n="_rvRel:LocalImageIdentifier" t="i"/><k n="CalcOrigin" t="i"/><k n="Text" t="s"/></s>' +
  '<s t="_error"><k n="colOffset" t="i"/><k n="errorType" t="i"/><k n="rwOffset" t="i"/><k n="subType" t="i"/></s>' +
  '<s t="_entity"><k n="_Provider" t="i"/></s><s t="_webimage"><k n="WebImageIdentifier" t="i"/></s>';
const METADATA =
  `<metadata xmlns="${SHEET_NS}" xmlns:xlrd="${RICH}"><metadataTypes count="2"><metadataType name="XLDAPR"/>` +
  '<metadataType name="XLRICHVALUE"/></metadataTypes><futureMetadata name="XLRICHVALUE" count="5">' +
  [0, 1, 2, 3, 4].map((i) => `<bk><extLst><ext uri="{0}"><xlrd:rvb i="${i}"/></ext></extLst></bk>`).join('') +
  '</futureMetadata><valueMetadata count="5">' +
  [0, 1, 2, 3, 4].map((i) => `<bk><rc t="2" v="${i}"/></bk>`).join('') +
  '</valueMetadata></metadata>';

const parts = (media: Record<string, Uint8Array> = {}): NonNullable<TestBook['parts']> => ({
  '[Content_Types].xml': typesXml(1),
  'xl/_rels/workbook.xml.rels': relsXml([
    ['rId1', 'worksheet', 'worksheets/sheet1.xml'],
    ['rId2', 'sheetMetadata', 'metadata.xml'],
    ['rId3', 'richValueRel', 'richData/richValueRel.xml'],
    ['rId4', 'rdRichValue', 'richData/rdrichvalue.xml'],
    ['rId5', 'rdRichValueStructure', 'richData/rdrichvaluestructure.xml'],
    ['rId6', 'rdRichValueWebImage', 'richData/rdRichValueWebImage.xml'],
    ['rId99', 'styles', 'styles.xml'],
  ]),
  'xl/metadata.xml': METADATA,
  'xl/richData/rdrichvalue.xml': `<rvData xmlns="${RICH}" count="5">${VALUES}</rvData>`,
  'xl/richData/rdrichvaluestructure.xml': `<rvStructures xmlns="${RICH}" count="5">${STRUCTURES}</rvStructures>`,
  'xl/richData/richValueRel.xml':
    '<richValueRels xmlns="r" xmlns:r="q"><rel r:id="rId1"/><rel r:id="rId2"/></richValueRels>',
  'xl/richData/_rels/richValueRel.xml.rels': relsXml([
    ['rId1', 'image', '../media/image1.png'],
    ['rId2', 'image', '../media/image2.png'],
  ]),
  'xl/richData/rdRichValueWebImage.xml':
    '<webImagesSrd xmlns="r" xmlns:r="q"><webImageSrd><address r:id="rId1"/><blip r:id="rId2"/></webImageSrd></webImagesSrd>',
  'xl/richData/_rels/rdRichValueWebImage.xml.rels': relsXml([
    ['rId1', 'hyperlink', 'https://example.com/a.png', true],
    ['rId2', 'image', '../media/image1.png'],
  ]),
  'xl/media/image1.png': png(30),
  'xl/media/image2.png': png(40),
  ...media,
});

const held = (vm: number, formula = ''): string =>
  `<c t="e" vm="${vm}">${formula && `<f>${formula}</f>`}<v>#VALUE!</v></c>`;
const book = (rows: string[][], media?: Record<string, Uint8Array>): TestBook => ({
  sheets: [{ name: 'S', xml: rowsXml(rows) }],
  parts: parts(media),
});
const file = (rows: string[][], media?: Record<string, Uint8Array>): Promise<Uint8Array> =>
  xlsxFile(book(rows, media));
const read = async (rows: string[][], media?: Record<string, Uint8Array>): Promise<ReadBook> =>
  opened(await importBothWays(await file(rows, media)));

/** The width of the picture a cell of the first worksheet shows. */
const widthAt = ({ doc, first }: Pick<ReadBook, 'doc' | 'first'>, row: number, col: number): number | null =>
  cellPicture(doc, first, row, col)?.image.bytes[19] ?? null;

describe('a picture in a cell', () => {
  it('is read with its text, and shown in place of a value', async () => {
    const back = await read([[held(1), held(2), '<c><v>3</v></c>']]);
    expect(back.losses).toEqual([]);
    expect(back.input('A1')).toMatch(/^=PICTURE\("img-[0-9a-z-]+"\)$/);
    expect(back.input('B1')).toMatch(/^=PICTURE\("img-[0-9a-z-]+", "A ""red"" logo"\)$/);
    expect([0, 1, 2].map((col) => widthAt(back, 0, col))).toEqual([30, 40, null]);
    expect(shownText(back.doc, back.first, 0, 1)).toBe('');
    expect(back.shown('B1')).toBe('A "red" logo');
    expect(cellPicture(back.doc, back.first, 0, 1)?.alt).toBe('A "red" logo');
  });

  it('is handed on by the formulas that read it', async () => {
    const back = await read([
      [held(1), held(2), '<c><v>2</v></c>'],
      [held(2, 'INDEX(A1:B1,C1)'), held(1, 'IFERROR(A1,"none")'), '<c t="b"><f>ISERROR(A1)</f><v>0</v></c>'],
    ]);
    expect(back.losses).toEqual([]);
    expect(back.input('A2')).toBe('=INDEX(A1:B1,C1)');
    expect([0, 1, 2].map((col) => widthAt(back, 1, col))).toEqual([40, 30, null]);
  });

  it('stays where the app has no formula for it, as the file last showed it', async () => {
    const back = await read([[held(5, '_xlfn.IMAGE("https://example.com/a.png")')]]);
    expect(back.losses).toEqual(['formulaUnsupported: 1 at S!A1']);
    expect(widthAt(back, 0, 0)).toBe(30);
  });

  it('may be a GIF or a BMP', async () => {
    const back = await read([[held(1), held(2)]], {
      'xl/media/image1.png': GIF,
      'xl/media/image2.png': BMP,
    });
    const types = [0, 1].map((col) => cellPicture(back.doc, back.first, 0, col)?.image.type);
    expect(types).toEqual(['image/gif', 'image/bmp']);
  });

  it('is told as lost when it is no picture the app shows, or other data', async () => {
    const back = await read([[held(1), held(4), held(9)]], { 'xl/media/image1.png': new Uint8Array(30) });
    expect(back.losses).toEqual(['picture: 3 at S!A1']);
    expect(back.shown('A1')).toBe('#VALUE!');
  });
});

it('a newer error keeps its formula and its name', async () => {
  const back = await read([
    [held(3, '_xlfn.UNIQUE(A2:A4)'), '<c/>'],
    ['<c><v>1</v></c>'],
    ['<c><v>2</v></c>'],
    ['<c><v>3</v></c>'],
  ]);
  expect(back.losses).toEqual([]);
  expect([back.input('A1'), back.shown('A1')]).toEqual(['=UNIQUE(A2:A4)', '#SPILL!']);
});

describe('a new file with pictures in cells', () => {
  const written = async (from: ReadBook, values = false): Promise<ReadBook> => {
    const look = () => ({ colWidths: [], wrap: false, gridlines: true, font: null });
    const made = await exportWorkbook(from.doc, { font: 'Arial', values, look: look as never });
    expect(made!.losses).toEqual([]);
    return opened(await importBothWays(made!.bytes));
  };

  it('has them, each once, with the formulas that hand them on', async () => {
    const from = await read([
      [held(1), held(2), held(1)],
      [held(2, 'INDEX(A1:B1,2)'), '<c><v>1</v></c>'],
      ['<c cm="1"><f t="array" ref="A3:A4">TRANSPOSE(A1:B1)</f><v>0</v></c>'],
      ['<c><v>0</v></c>'],
    ]);
    from.first.setCell(2, 0, '=TRANSPOSE(A1:B1)');
    from.first.setCell(3, 0, '');
    const back = await written(from);
    expect(back.losses).toEqual([]);
    expect(['A1', 'B1', 'C1', 'A2', 'A3'].map(back.input)).toEqual(
      ['A1', 'B1', 'C1', 'A2', 'A3'].map(from.input),
    );
    expect([0, 1, 2, 3].map((row) => widthAt(back, row, 0))).toEqual([30, 40, 30, 40]);
    expect(back.doc.images.size).toBe(2);
  });

  it('has the pictures alone when it is to hold values', async () => {
    const back = await written(await read([[held(1), held(1, 'A1')]]), true);
    expect(back.input('B1')).toBe(back.input('A1'));
  });
});

describe('a file saved into', () => {
  it('stays as it is until a picture moves, and then has the same one elsewhere', async () => {
    const open = await OpenXlsx.open(await file([[held(1), held(2)], ['<c><v>1</v></c>']]));
    const [first, second] = [0, 1].map((col) => open.doc.activeSheet.getValue(0, col));
    open.type({ A2: second, B2: '5' });
    const saved = await open.save();
    expect(saved.changed()).toEqual(['xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
    expect(saved.cells()).toBe(
      `<row r="1"><c r="A1" t="e" vm="1"><v>#VALUE!</v></c><c r="B1" t="e" vm="2"><v>#VALUE!</v></c></row>` +
        `<row r="2"><c r="A2" vm="2" t="e"><v>#VALUE!</v></c><c r="B2"><v>5</v></c></row>`,
    );
    expect((await saved.back()).input('A1')).toBe(first);
  });

  it('has formulas show what they come to now', async () => {
    const open = await OpenXlsx.open(
      await file([[held(1), held(2), '<c><v>1</v></c>', held(1, 'INDEX(A1:B1,C1)'), held(1, 'A1')]]),
    );
    open.type({ C1: '2', A1: 'text' });
    const cells = (await open.save()).cells();
    expect(cells).toContain('<c r="D1" t="e" vm="2"><f>INDEX(A1:B1,C1)</f><v>#VALUE!</v></c>');
    expect(cells).toContain('<c r="E1" t="str"><f>A1</f><v>text</v></c>');
  });

  it('says so when it does not have the picture', async () => {
    const open = await OpenXlsx.open(await file([[held(1), '<c><v>1</v></c>']]));
    open.type({ B1: '=PICTURE("img-other", "Logo")' });
    expect(await open.losses()).toEqual(['formula: 1 at S!B1']);
    expect((await open.save()).cells()).toContain('<c r="B1" t="inlineStr"><is><t>Logo</t></is></c>');
  });
});
