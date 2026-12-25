// SPDX-License-Identifier: MIT
/** Links and borders of shapes and pictures in an `.xlsx` file: read, written into a new file, and saved back. */
import { describe, expect, it } from 'vitest';
import { exportWorkbook, type XlsxExportOptions } from '../../../../src/core/interchange/xlsx/export';
import { importXlsx } from '../../../../src/core/interchange/xlsx/import';
import type { RsfDocument } from '../../../../src/core/rsf/document';
import type { SheetObject } from '../../../../src/core/workbook/sheet/objects';
import {
  DRAWING,
  DRAWING_RELS,
  drawingFile,
  group,
  oneCell,
  openDrawing,
  picture,
  RED,
  sameObjects,
  setObject,
  setObjects,
  shape,
} from '../../../support/xlsx-drawings';
import { type OpenXlsx, partsOf, type SavedXlsx } from '../../../support/xlsx-edits';
import { opened, relsXml } from '../../../support/xlsx-files';

const WEB = 'https://example.com/a?b=1&c=2#top';

/** `own` with a click on it following the relationship `id`. */
const linked = (own: string, id: string, more = ''): string =>
  own.replace(/<xdr:cNvPr ([^>]*)\/>/, `<xdr:cNvPr $1><a:hlinkClick r:id="${id}"${more}/></xdr:cNvPr>`);

/** A picture and a shape with links, and another shape with none. */
const ANCHORS =
  oneCell(linked(picture('Logo'), 'rId2', ' tooltip="To the site"')) +
  oneCell(linked(shape('Next'), 'rId3'), 3) +
  oneCell(shape('Plain'), 5);
const RELS = relsXml([
  ['rId1', 'image', '../media/image1.png'],
  ['rId2', 'hyperlink', WEB.replace('&', '&amp;'), true],
  ['rId3', 'hyperlink', '#T!B2:C3'],
]);

const open = (anchors = ANCHORS, rels = RELS): Promise<OpenXlsx> =>
  openDrawing(anchors, { [DRAWING_RELS]: rels });
const read = async (anchors: string, rels = RELS) =>
  opened(await importXlsx(await drawingFile(anchors, { [DRAWING_RELS]: rels }), 'book.xlsx', 'ja'));

const links = (doc: Pick<RsfDocument, 'objects'>): string[] =>
  doc.objects.map(
    ({ name, link }) => `${name}=${link?.target ?? ''}${link?.tip === undefined ? '' : ` (${link.tip})`}`,
  );

/** What is written once nothing is lost by it, which comes back the same. */
async function saved(book: OpenXlsx): Promise<SavedXlsx> {
  expect(await book.losses()).toEqual([]);
  const file = await book.save();
  await sameObjects(book, file);
  return file;
}

const click = (xml: string, name: string): string =>
  new RegExp(`<(?:\\w+:)?cNvPr [^>]*name="${name}"[^>]*?(?:/>|>.*?</(?:\\w+:)?cNvPr>)`).exec(xml)![0];

describe('links of objects read from an .xlsx file', () => {
  it('has an address, or a place in the file by the name of its worksheet', async () => {
    const { doc, losses } = await read(ANCHORS);
    expect(links(doc)).toEqual([`Logo=${WEB} (To the site)`, 'Next=#T!B2:C3', 'Plain=']);
    expect(losses).toEqual([]);
  });

  it('says so when a link leads nowhere, and when it is on a group', async () => {
    const lost = linked(shape('Box'), 'rId9');
    const nowhere = linked(shape('Other'), '');
    expect((await read(oneCell(lost, 1, 4) + oneCell(nowhere, 2, 7))).losses).toEqual([
      'hyperlink: 2 at S!B5',
    ]);
    const all = linked(group(shape('A') + shape('B'), [0, 0, 100, 50]), 'rId2');
    const { doc, losses } = await read(oneCell(all, 1, 4));
    expect(links(doc)).toEqual(['A=', 'B=']);
    expect(losses).toEqual(['hyperlink: 1 at S!B5']);
  });

  it('has the links of the ones in a group', async () => {
    const inside = group(linked(shape('A'), 'rId3') + shape('B'), [0, 0, 100, 50]);
    expect(links((await read(oneCell(inside))).doc)).toEqual(['A=#T!B2:C3', 'B=']);
  });
});

describe('links of objects saved into the .xlsx file they came from', () => {
  it('writes another address, place and note, and leaves the other elements as they are', async () => {
    const book = await open();
    setObject(book, 'Next', { link: { target: '#S!A3', tip: 'Up "there"' } });
    let file = await saved(book);
    expect(file.changed().sort()).toEqual([DRAWING_RELS, DRAWING]);
    expect(click(file.part(DRAWING), 'Next')).toMatch(
      /^<xdr:cNvPr id="3" name="Next"><a:hlinkClick .*r:id="rId4" tooltip="Up &quot;there&quot;"\/><\/xdr:cNvPr>$/,
    );
    expect(file.part(DRAWING_RELS)).toContain('Target="#S!A3"/>');
    // The one it had goes, and what no other object says does too.
    expect(file.part(DRAWING_RELS)).not.toContain('#T!B2:C3');
    expect(click(file.part(DRAWING), 'Logo')).toContain('<a:hlinkClick r:id="rId2" tooltip="To the site"/>');

    setObject(book, 'Next', { link: { target: 'mailto:a@example.com' } });
    file = await saved(book);
    expect(file.part(DRAWING_RELS)).toContain('Target="mailto:a@example.com" TargetMode="External"/>');
  });

  it('gives an object its first link and takes one off', async () => {
    const book = await open();
    setObject(book, 'Plain', { link: { target: WEB } });
    setObject(book, 'Logo', { link: undefined });
    const file = await saved(book);
    expect(click(file.part(DRAWING), 'Plain')).toContain('<a:hlinkClick ');
    expect(click(file.part(DRAWING), 'Logo')).not.toContain('hlinkClick');
    setObject(book, 'Plain', { link: undefined });
    setObject(book, 'Next', { link: undefined });
    const none = await saved(book);
    expect(none.part(DRAWING)).not.toContain('hlinkClick');
    expect(none.part(DRAWING_RELS)).not.toContain('hyperlink');
  });

  it('keeps what else the properties of the object have', async () => {
    const more = '<a:extLst><a:ext uri="{1}"/></a:extLst>';
    const own = linked(shape('Box'), 'rId3').replace(
      '</xdr:cNvPr>',
      `<a:hlinkHover r:id="rId2"/>${more}</xdr:cNvPr>`,
    );
    const book = await open(oneCell(own));
    setObject(book, 'Box', { link: { target: '#S!A1' } });
    expect(click((await saved(book)).part(DRAWING), 'Box')).toMatch(
      /<a:hlinkClick [^>]*r:id="rId4"\/><a:hlinkHover r:id="rId2"\/><a:extLst>/,
    );
  });

  it('writes the link of a new and of a copied object', async () => {
    const book = await open();
    const box: SheetObject = {
      ...{ id: 'n1', name: 'New', kind: 'rect', row: 6, col: 1, dx: 0, dy: 0, width: 30, height: 20 },
      link: { target: '#T!A1', tip: 'Next' },
    };
    const logo = book.doc.objects[0];
    setObjects(book, (all) => [...all, box, { ...logo, id: 'n2', name: 'Copy', row: 9 }]);
    expect(click((await saved(book)).part(DRAWING), 'Copy')).toContain('tooltip="To the site"');
  });

  it('names a place by where its cells and its worksheet are now', async () => {
    const book = await open();
    const targets = async (): Promise<string[]> => links((await (await saved(book)).back()).doc);
    book.select(1);
    const { state, tab, doc } = book;
    state.insertRows(tab, 0, 2);
    expect(await targets()).toContain('Next=#T!B4:C5');
    state.moveAxis(tab, 'row', 3, 2, 0);
    state.deleteCols(tab, 0, 1);
    state.renameSheet(tab, doc.sheets[1].id, "It's 2");
    book.select(0);
    expect(await targets()).toContain("Next=#'It''s 2'!A1:B2");
    state.insertCols(tab, 0, 1);
    expect(await targets()).toContain("Next=#'It''s 2'!A1:B2");
    for (let step = 0; step < 5; step++) state.undo(tab);
    expect((await saved(book)).bytes).toBe(book.original.bytes);
  });

  it('says that an address is too long for the format', async () => {
    const book = await open();
    setObject(book, 'Plain', { link: { target: `https://example.com/${'a'.repeat(3000)}` } });
    expect(await book.losses()).toEqual(['hyperlink: 1 at S!F3']);
    expect(click((await book.save()).part(DRAWING), 'Plain')).not.toContain('hlinkClick');
  });
});

describe('links and borders of objects written into a new .xlsx file', () => {
  const OPTIONS: XlsxExportOptions = {
    font: 'Arial',
    values: false,
    look: () => ({ wrap: false, gridlines: true, font: null }),
  };
  const LINE = { stroke: '#ff0000', strokeWidth: 3, dash: 'dash' } as const;

  it('comes back as it was', async () => {
    const book = await open();
    setObject(book, 'Logo', LINE);
    book.state.renameSheet(book.tab, book.doc.sheets[1].id, '明細 1');
    const file = await exportWorkbook(book.doc, OPTIONS);
    const { doc, losses } = opened(await importXlsx(file!.bytes, 'book.xlsx', 'ja'));
    expect(file!.losses).toEqual([]);
    expect(losses).toEqual([]);
    expect(links(doc)).toEqual([`Logo=${WEB} (To the site)`, "Next=#'明細 1'!B2:C3", 'Plain=']);
    expect(doc.objects[0]).toMatchObject(LINE);
    const parts = partsOf(file!.bytes);
    expect(parts[DRAWING_RELS]).toContain(`Target="#'明細 1'!B2:C3"/>`);
    expect(parts[DRAWING_RELS]).toContain(
      'Target="https://example.com/a?b=1&amp;c=2#top" TargetMode="External"/>',
    );
  });

  it('says that an address is too long for the format', async () => {
    const book = await open();
    setObject(book, 'Plain', { link: { target: `#T!${'A'.repeat(2100)}` } });
    const file = await exportWorkbook(book.doc, OPTIONS);
    expect(file!.losses).toMatchObject([{ kind: 'hyperlink', count: 1, sheet: 'S', cell: 'F3' }]);
  });

  it('changes the border of a picture of the file, and leaves the rest of it', async () => {
    const line = `<a:ln w="9525" cap="rnd">${RED}<a:round/></a:ln>`;
    const book = await open(oneCell(picture('Logo').replace('</a:prstGeom>', `</a:prstGeom>${line}`)));
    expect(book.doc.objects[0]).toMatchObject({ stroke: '#ff0000', strokeWidth: 1 });
    setObject(book, 'Logo', { stroke: '#0000ff', strokeWidth: 2 });
    const file = await saved(book);
    expect(file.part(DRAWING)).toContain('<a:ln w="19050" cap="rnd"><a:solidFill><a:srgbClr val="0000FF"/>');
    expect(file.part(DRAWING)).toContain('</a:solidFill><a:round/></a:ln></xdr:spPr>');
    setObject(book, 'Logo', { stroke: undefined, strokeWidth: undefined });
    await saved(book);
  });
});
