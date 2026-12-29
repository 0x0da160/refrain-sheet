// SPDX-License-Identifier: MIT
/** Pictures and shapes changed in the app and saved back into an `.xlsx` file. */
import { describe, expect, it } from 'vitest';
import type { SheetObject } from '../../../../../src/core/workbook/sheet/objects';
import {
  DRAWING,
  DRAWING_RELS,
  group,
  oneCell,
  openDrawing,
  picture,
  png,
  px,
  RED,
  sameObjects,
  setObject,
  setObjects,
  SHADOW,
  shape,
  standIn,
  twoCell,
  xfrm,
} from '../../../../support/xlsx-drawings';
import { type OpenXlsx, partsOf, type SavedXlsx } from '../../../../support/xlsx-edits';
import { TYPES } from '../../../../support/xlsx-files';

const SHEET_RELS = 'xl/worksheets/_rels/sheet1.xml.rels';

/** What is written once nothing is lost by it, which comes back the same. */
async function saved(book: OpenXlsx): Promise<SavedXlsx> {
  expect(await book.losses()).toEqual([]);
  const file = await book.save();
  await sameObjects(book, file);
  return file;
}

const drawing = (file: SavedXlsx): string => /<xdr:wsDr[^>]*>(.*)<\/xdr:wsDr>/s.exec(file.part(DRAWING))![1];

const NEW: SheetObject = {
  id: 'n1',
  name: 'New',
  kind: 'rect',
  row: 1,
  col: 2,
  dx: 5,
  dy: 6,
  width: 70,
  height: 30,
};

const run = (text: string, look = '<a:rPr sz="1400" b="1"/>'): string =>
  `<a:r>${look}<a:t>${text}</a:t></a:r>`;

describe('the place of an object saved into an .xlsx file', () => {
  it('moves and resizes one, and leaves every other element as it is', async () => {
    const other = twoCell(shape('Other', `<a:gradFill><a:gsLst/></a:gradFill>${SHADOW}`), [5, 5], [6, 9]);
    const box = shape('Box', RED + SHADOW);
    const book = await openDrawing(oneCell(box) + other);
    setObject(book, 'Box', { row: 3, dx: 10 });
    const file = await saved(book);
    expect(file.changed()).toEqual([DRAWING]);
    expect(drawing(file)).toBe(
      oneCell(box, 1, 3)
        .replace(`<xdr:colOff>${px(3)}`, `<xdr:colOff>${px(10)}`)
        .replace(xfrm(0, 0, 100, 50), xfrm(74, 64, 100, 50)) + other,
    );
    setObject(book, 'Box', { width: 200, height: 10 });
    expect(drawing(await saved(book))).toContain(`<xdr:ext cx="${px(200)}" cy="${px(10)}"/><xdr:sp `);
    setObject(book, 'Other', { width: 33, height: 44 });
    const [, anchor] = drawing(await saved(book)).split('</xdr:oneCellAnchor>');
    expect(anchor).toContain('<xdr:from><xdr:col>5</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>5</xdr:row>');
    expect(anchor).toContain('<a:gradFill><a:gsLst/></a:gradFill>');
  });

  it('writes nothing for a change that is taken back', async () => {
    const book = await openDrawing(oneCell(shape('Box')));
    setObject(book, 'Box', { row: 3 });
    setObject(book, 'Box', { row: 2 });
    expect((await saved(book)).bytes).toBe(book.original.bytes);
  });

  it('turns and mirrors one, also onto its side', async () => {
    const line = shape('Line', '<a:ln w="9525"><a:headEnd type="triangle"/></a:ln>').replace(
      'prst="rect"',
      'prst="line"',
    );
    const book = await openDrawing(
      oneCell(shape('Box'), 2, 4) + twoCell(picture('Logo'), [3, 3], [5, 9]) + oneCell(line, 4, 12),
    );
    setObject(book, 'Box', { rotation: 90 });
    setObject(book, 'Logo', { rotation: 300, flipH: true });
    await saved(book);
    setObject(book, 'Box', { rotation: 30 });
    setObject(book, 'Logo', { rotation: undefined, flipH: undefined, flipV: true });
    const arrow = book.doc.objects[2];
    expect(arrow).toMatchObject({ kind: 'arrow', flipH: true, flipV: true });
    setObject(book, 'Line', { flipH: undefined });
    const file = await saved(book);
    expect(drawing(file)).toContain('<a:xfrm rot="1800000">');
    setObject(book, 'Line', { flipH: true, flipV: undefined, row: 11 });
    await saved(book);
  });

  it('goes by the rows and columns as they are after other changes of the same save', async () => {
    const book = await openDrawing(
      twoCell(shape('Box'), [2, 4], [4, 9]) + oneCell(shape('Far'), 6, 20, 300, 200),
    );
    const { state, tab } = book;
    state.insertRows(tab, 1, 3);
    book.doc.activeSheet.rowHeights = new Map([[5, 70]]);
    book.tab.colWidths = [0, 0, 0, 200];
    setObject(book, 'Box', { width: 111, height: 122, dx: 7 });
    state.deleteRows(tab, 0, 1);
    setObject(book, 'Far', { col: 3 });
    await saved(book);
  });
});

describe('the look of an object saved into an .xlsx file', () => {
  it('writes a new name, fill and line, and keeps the shadow', async () => {
    const book = await openDrawing(oneCell(shape('Box', `<a:gradFill><a:gsLst/></a:gradFill>${SHADOW}`)));
    setObject(book, 'Box', { fill: '#00ff00', stroke: '#0000ff', strokeWidth: 3 });
    setObject(book, 'Box', { name: 'A <"new"> name', hidden: true });
    const file = await saved(book);
    expect(drawing(file)).toContain('<xdr:cNvPr id="3" name="A &lt;&quot;new&quot;&gt; name" hidden="1"/>');
    expect(drawing(file)).toContain(
      '<a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="00FF00"/></a:solidFill>' +
        `<a:ln w="${px(3)}"><a:solidFill><a:srgbClr val="0000FF"/></a:solidFill></a:ln>${SHADOW}</xdr:spPr>`,
    );
    setObject(book, 'A <"new"> name', {
      fill: 'none',
      stroke: undefined,
      strokeWidth: undefined,
      hidden: undefined,
    });
    await saved(book);
  });

  it('reads what is said of one for those who do not see it, and writes another text', async () => {
    const titled = shape('Box').replace('name="Box"', 'name="Box" title="An old title"');
    const both = picture('Photo').replace('descr=', 'title="Short" descr=');
    const book = await openDrawing(oneCell(titled) + oneCell(both) + oneCell(shape('None')));
    const alts = (): Array<string | undefined> => book.doc.objects.map(({ alt }) => alt);
    expect(alts()).toEqual(['An old title', 'what is on it', undefined]);
    setObject(book, 'Photo', { name: 'Picture' });
    const renamed = drawing(await saved(book));
    expect(renamed).toContain('name="Picture" title="Short" descr="what is on it"');
    setObject(book, 'Box', { alt: 'Two lines:\n"a" & <b>' });
    setObject(book, 'None', { alt: 'New' });
    const file = await saved(book);
    expect(drawing(file)).toContain('<xdr:cNvPr id="3" name="Box" descr=');
    expect(drawing(file)).not.toContain('An old title');
    expect((await file.back()).doc.objects.map(({ alt }) => alt)).toEqual([
      'Two lines:\n"a" & <b>',
      'what is on it',
      'New',
    ]);
    setObject(book, 'Picture', { alt: undefined });
    expect(drawing(await saved(book))).toContain('name="Picture"/>');
  });

  it('keeps the parts of a line that do not change', async () => {
    const line = `<a:ln w="${px(2)}" cap="rnd">${RED}<a:prstDash val="dash"/></a:ln>`;
    const book = await openDrawing(oneCell(shape('Box', RED + line)));
    setObject(book, 'Box', { stroke: '#112233' });
    expect(drawing(await saved(book))).toContain(line.replace('FF0000', '112233'));
    setObject(book, 'Box', { strokeWidth: 5 });
    expect(drawing(await saved(book))).toContain(
      line.replace('FF0000', '112233').replace(String(px(2)), String(px(5))),
    );
  });

  it('gives a shape another figure, sets its handles, and leaves the rest of it as it is', async () => {
    const book = await openDrawing(oneCell(shape('Box', RED + SHADOW)));
    const written = async (own: Partial<SheetObject>): Promise<string> => {
      setObject(book, 'Box', own);
      const file = drawing(await saved(book));
      expect(file).toContain(`${RED}${SHADOW}</xdr:spPr>`);
      return file;
    };
    expect(await written({ shape: 'rightArrow' })).toContain('<a:prstGeom prst="rightArrow"><a:avLst/>');
    expect(await written({ handles: [60_000, 20_000], flipH: true })).toContain(
      '<a:avLst><a:gd name="adj1" fmla="val 60000"/><a:gd name="adj2" fmla="val 20000"/></a:avLst>',
    );
    const outline = [{ d: 'M0 0L1 0.25C1 0.5 0.5 1 0 1Z' }, { d: 'M0 0.123456L1 1', fill: 'none' as const }];
    const free = await written({ shape: undefined, handles: undefined, flipH: undefined, outline });
    expect(free).not.toContain('prstGeom');
    expect(free).toContain('<a:path w="1000000" h="1000000" fill="none"><a:moveTo><a:pt x="0" y="123456"/>');
    expect(await written({ outline: undefined, kind: 'ellipse' })).toContain('<a:prstGeom prst="ellipse">');
  });

  it('writes the colors a fill goes through, and one color in their place', async () => {
    const book = await openDrawing(oneCell(shape('Box', RED + SHADOW)));
    const stops = [
      { at: 0, color: '#ff0000' },
      { at: 1, color: '#0000ff' },
    ];
    setObject(book, 'Box', { fillGradient: { angle: 45, stops } });
    const across = drawing(await saved(book));
    expect(across).toContain(
      '<a:gs pos="100000"><a:srgbClr val="0000FF"/></a:gs></a:gsLst><a:lin ang="2700000"',
    );
    expect(across).not.toContain(RED);
    setObject(book, 'Box', { fillGradient: { center: { x: 0.25, y: 1 }, stops } });
    expect(drawing(await saved(book))).toContain('<a:fillToRect l="25000" t="100000" r="75000" b="0"/>');
    setObject(book, 'Box', { fillGradient: undefined, fill: '#00ff00' });
    expect(drawing(await saved(book))).not.toContain('gradFill');
  });

  it('writes the heads, the gaps and the way of a line, and keeps what else it has', async () => {
    const line = shape('Line', `<a:ln w="${px(2)}" cap="rnd">${RED}<a:round/></a:ln>`);
    const book = await openDrawing(oneCell(line.replace('prst="rect"', 'prst="line"')));
    const written = async (own: Partial<SheetObject>): Promise<string> => {
      setObject(book, 'Line', own);
      const file = drawing(await saved(book));
      expect(file).toContain(`<a:ln w="${px(2)}" cap="rnd">${RED}`);
      return file;
    };
    expect(await written({ dash: 'dashDot' })).toContain('<a:prstDash val="dashDot"/><a:round/></a:ln>');
    expect(await written({ kind: 'arrow', startHead: 'oval', endHead: 'open' })).toContain(
      '<a:round/><a:headEnd type="oval"/><a:tailEnd type="arrow"/></a:ln>',
    );
    expect(await written({ shape: 'curvedConnector3', handles: [20_000], endHead: 'none' })).toContain(
      '<a:prstGeom prst="curvedConnector3"><a:avLst><a:gd name="adj1" fmla="val 20000"/>',
    );
    const bare = await written({
      ...{ kind: 'line', shape: undefined, handles: undefined },
      ...{ startHead: undefined, endHead: undefined, dash: undefined },
    });
    expect(bare).toContain(line.replace('prst="rect"', 'prst="line"').match(/<a:ln.*<\/a:ln>/)![0]);
  });

  it('writes the font, the lines and the direction of a text', async () => {
    const book = await openDrawing(oneCell(shape('Box', RED, `<a:p>${run('words')}</a:p>`)));
    setObject(book, 'Box', { fontFamily: 'Yu Gothic', underline: true, textDirection: 'vertical' });
    const file = drawing(await saved(book));
    expect(file).toContain('<a:bodyPr wrap="square" anchor="ctr" vert="eaVert">');
    expect(file).toContain(
      '<a:rPr sz="1400" b="1" u="sng"><a:latin typeface="Yu Gothic"/><a:ea typeface="Yu Gothic"/></a:rPr>',
    );
    setObject(book, 'Box', {
      ...{ fontFamily: undefined, underline: undefined, strike: true, textDirection: undefined },
    });
    const again = drawing(await saved(book));
    expect(again).toContain('<a:bodyPr wrap="square" anchor="ctr">');
    expect(again).toContain('<a:rPr sz="1400" b="1" u="none" strike="sngStrike"');
    expect(again).not.toContain('typeface');
  });

  it('keeps the looks of parts of the text, also those the app does not know, where it changes', async () => {
    const [head, rest] = ['<a:rPr sz="1400" b="1" lang="en-GB"/>', '<a:rPr sz="900" kern="1200"/>'];
    const field = '<a:fld id="{1}" type="TxLink"><a:rPr sz="900"/><a:t>1234</a:t></a:fld>';
    const second = `<a:p>${run('second', rest)}<a:br/>${field}<a:endParaRPr sz="900"/></a:p>`;
    const words = `<a:p><a:pPr algn="l"/>${run('Head', head)}${run(' and more', rest)}</a:p>${second}`;
    const book = await openDrawing(oneCell(shape('Box', RED, words)));
    const written = async (own: Partial<SheetObject>): Promise<string> => {
      setObject(book, 'Box', own);
      return drawing(await saved(book));
    };
    expect(book.doc.objects[0].text).toBe('Head and more\nsecond\n1234');
    expect(await written({ text: 'Header and more\nsecond\n1234' })).toContain(
      `<a:p><a:pPr algn="l"/>${run('Header', head)}${run(' and more', rest)}</a:p>${second}`,
    );
    // A field of which only a part is left is no field any more.
    expect(await written({ text: 'Header and more\nsecond\n12' })).toContain(
      `${run('second', rest)}<a:br/>${run('12', '<a:rPr sz="900"/>')}</a:p>`,
    );
    expect(await written({ bold: true })).toContain(
      `${run('Header', head)}${run(' and more', rest.replace('/>', ' b="1"/>'))}`,
    );
    const { text } = book.doc.objects[0];
    const runs = [{ text: 'Head', italic: true, script: 'sub' as const }, { text: text!.slice(4) }];
    expect(await written({ runs })).toContain(run('Head', head.replace('/>', ' i="1" baseline="-25000"/>')));
    const placed = await written({ noWrap: true, textInsets: [0, 1, 2, 3] });
    expect(placed).toContain(`<a:bodyPr wrap="none" anchor="ctr" lIns="0" tIns="${px(1)}" rIns="${px(2)}"`);
  });

  it('retypes only the paragraphs that change', async () => {
    const [first, last] = [`<a:p>${run('one')}</a:p>`, `<a:p>${run('three')}</a:p>`];
    const middle = `<a:p><a:pPr algn="l" lvl="1"/>${run('two', '<a:rPr sz="1400" b="1" u="sng"/>')}</a:p>`;
    const book = await openDrawing(oneCell(shape('Box', RED, first + middle + last)));
    setObject(book, 'Box', { text: 'one\nzwei & more\n\nthree' });
    expect(drawing(await saved(book))).toContain(
      `<a:lstStyle/>${first}${middle.replace('two', 'zwei &amp; more')}` +
        `<a:p><a:pPr algn="l" lvl="1"/><a:endParaRPr sz="1400" b="1" u="sng"/></a:p>${last}</xdr:txBody>`,
    );
    setObject(book, 'Box', { text: 'one' });
    expect(drawing(await saved(book))).toContain(`<a:lstStyle/>${first}</xdr:txBody>`);
    setObject(book, 'Box', { text: undefined });
    await book.save();
  });

  it('writes the font and the place of the text, and keeps what else its parts have', async () => {
    const words = `<a:p>${run('red', `<a:rPr sz="1400" b="1" u="sng">${RED}</a:rPr>`)}${run(' words', `<a:rPr sz="1400" b="1">${RED}</a:rPr>`)}</a:p>`;
    const book = await openDrawing(oneCell(shape('Box', '<a:noFill/>', words)));
    setObject(book, 'Box', { bold: undefined, italic: true, fontSize: 9, textColor: '#008000' });
    setObject(book, 'Box', { align: 'right', valign: 'bottom' });
    const file = drawing(await saved(book));
    expect(file).toContain('<a:bodyPr wrap="square" anchor="b"><a:normAutofit/></a:bodyPr>');
    expect(file).toContain(
      '<a:p><a:pPr algn="r"/><a:r><a:rPr sz="900" b="0" u="sng" i="1"><a:solidFill><a:srgbClr val="008000"/></a:solidFill></a:rPr><a:t>red</a:t></a:r>',
    );
  });

  it('gives a shape without text its first one', async () => {
    const book = await openDrawing(oneCell(shape('Box')) + oneCell(shape('Two', RED, '<a:p/>'), 3));
    setObject(book, 'Box', { text: 'new\nwords' });
    setObject(book, 'Two', { text: 'more', bold: true, align: 'left' });
    await saved(book);
  });

  it('does not take the rounding of sizes on the first edit for a change', async () => {
    const words = `<a:p>${run('words', '<a:rPr sz="1050"/>')}</a:p>`;
    const book = await openDrawing(oneCell(shape('Box', RED, words)) + oneCell(shape('Two'), 4));
    expect(book.doc.objects[0].fontSize).toBe(10.5);
    setObjects(book, (all) =>
      all.map((own) => (own.name === 'Two' ? { ...own, row: 5 } : { ...own, fontSize: 11 })),
    );
    const file = await book.save();
    expect(drawing(file)).toContain(oneCell(shape('Box', RED, words)));
  });
});

describe('pictures saved into an .xlsx file', () => {
  const swap = (book: OpenXlsx, name: string, image: Uint8Array, type = 'image/png' as const): void =>
    setObject(book, name, { image: book.doc.images.add({ type, bytes: image }) });

  it('crops one, and puts another in its place', async () => {
    const book = await openDrawing(oneCell(picture('Logo')) + oneCell(picture('Second'), 5));
    setObject(book, 'Logo', { crop: { left: 10, top: 0, right: 0, bottom: 25.5 } });
    expect(drawing(await saved(book))).toContain(
      '<a:blip r:embed="rId1"/><a:srcRect l="10000" b="25500"/><a:stretch>',
    );
    swap(book, 'Logo', png(80));
    setObject(book, 'Logo', { crop: undefined });
    const file = await saved(book);
    expect(file.changed().sort()).toEqual([DRAWING_RELS, DRAWING, 'xl/media/image2.png']);
    expect(file.part(DRAWING_RELS)).toContain('Target="/xl/media/image2.png"');
    // The first picture goes once nothing shows it.
    setObjects(book, (all) => all.filter(({ name }) => name === 'Logo'));
    expect((await saved(book)).changed().sort()).toEqual([DRAWING_RELS, DRAWING, 'xl/media/image1.png']);
  });

  it('has a picture that is shown twice in the file once', async () => {
    const book = await openDrawing(oneCell(picture('Logo')));
    setObjects(book, (all) => [...all, { ...all[0], id: 'n1', name: 'Copy', row: 9 }]);
    const file = await saved(book);
    expect(file.changed()).toEqual([DRAWING]);
    expect(drawing(file).match(/r:embed="rId1"/g)).toHaveLength(2);
    // On another worksheet the same part is shown too.
    const [logo] = book.doc.objects;
    book.select(1);
    setObjects(book, () => [{ ...logo, id: 'o1' }]);
    const both = await saved(book);
    expect(both.changed().filter((path) => path.startsWith('xl/media'))).toEqual([]);
    expect(both.part('xl/drawings/_rels/drawing2.xml.rels')).toContain('Target="/xl/media/image1.png"');
  });

  it('has a drawing as itself and as a bitmap, and says when there is no bitmap', async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="2"/>');
    const book = await openDrawing(oneCell(picture('Logo')));
    book.toPng = () => Promise.resolve(png(4));
    setObject(book, 'Logo', { image: book.doc.images.add({ type: 'image/svg+xml', bytes: svg }) });
    const file = await saved(book);
    expect(file.changed().sort()).toEqual(
      [
        TYPES,
        DRAWING_RELS,
        DRAWING,
        'xl/media/image1.png',
        'xl/media/image1.svg',
        'xl/media/image2.png',
      ].sort(),
    );
    expect(file.part(TYPES)).toContain('<Default Extension="svg" ContentType="image/svg+xml"/>');
    setObjects(book, (all) => [...all, { ...all[0], id: 'n1', name: 'Copy', row: 9 }]);
    expect((await saved(book)).changed()).toEqual([DRAWING]);

    const other = await openDrawing(oneCell(picture('Logo')));
    setObject(other, 'Logo', { image: other.doc.images.add({ type: 'image/svg+xml', bytes: svg }), row: 7 });
    expect(await other.losses()).toEqual(['object: 1 at S!B8']);
    expect(drawing(await other.save())).toContain('<a:blip r:embed="rId1"/>');
  });
});

describe('objects added, deleted and put in another order', () => {
  it('adds each kind of shape on top of the others', async () => {
    const book = await openDrawing(oneCell(shape('Box')));
    const kinds = ['rect', 'ellipse', 'line', 'arrow', 'text'] as const;
    setObjects(book, (all) => [
      ...all,
      ...kinds.map((kind, i): SheetObject => ({ ...NEW, id: `n${i}`, name: kind, kind, row: i * 2 })),
    ]);
    setObject(book, 'text', { text: 'words', bold: true });
    setObject(book, 'arrow', { flipV: true });
    const file = await saved(book);
    expect(drawing(file).startsWith(oneCell(shape('Box')))).toBe(true);
    const ids = [...drawing(file).matchAll(/<xdr:cNvPr id="(\d+)"/g)].map(([, id]) => id);
    expect(new Set(ids).size).toBe(ids.length);
    // Each of them can be changed again.
    setObject(book, 'ellipse', { fill: '#abcdef', row: 12 });
    setObject(book, 'text', { text: 'other words' });
    setObjects(book, (all) => all.filter(({ name }) => name !== 'line'));
    await saved(book);
  });

  it('gives a worksheet its first drawing, and takes an empty one away', async () => {
    const book = await openDrawing(oneCell(picture('Logo')));
    book.select(1);
    setObjects(book, () => [NEW]);
    const file = await saved(book);
    expect(file.part('xl/worksheets/sheet2.xml')).toMatch(
      /<\/sheetData><drawing r:id="rId1"\/><\/worksheet>$/,
    );
    expect(file.part(TYPES)).toContain('<Override PartName="/xl/drawings/drawing2.xml"');
    setObjects(book, () => []);
    book.select(0);
    setObjects(book, () => []);
    const bare = await saved(book);
    expect(Object.keys(partsOf(bare.bytes)).filter((path) => /drawing|media/.test(path))).toEqual([]);
    expect(bare.sheet()).not.toContain('drawing');
    expect(bare.part(TYPES)).not.toContain('drawing');
    expect(bare.part(SHEET_RELS)).not.toContain('<Relationship ');
  });

  it('puts them in another order, and leaves what the app does not show in its place', async () => {
    const odd = oneCell('<xdr:contentPart r:id="rId7"/>', 8);
    const [a, b, c] = ['A', 'B', 'C'].map((name, i) => oneCell(shape(name), i));
    const book = await openDrawing(a + odd + b + c, {}, [['rId7', 'customXml', '../ink/ink1.xml']]);
    setObjects(book, ([one, two, three]) => [three, one, two]);
    expect(drawing(await saved(book))).toBe(c + odd + a + b);
    setObjects(book, ([one, two, three]) => [two, { ...NEW, row: 9 }, three, one]);
    const names = [...drawing(await saved(book)).matchAll(/name="(\w+)"|contentPart/g)].map(
      ([all, name]) => name ?? all,
    );
    expect(names).toEqual(['A', 'New', 'contentPart', 'B', 'C']);
  });

  it('does not take a new object for a deleted one with the same id', async () => {
    const book = await openDrawing(oneCell(shape('Box', RED + SHADOW)) + oneCell(shape('Two'), 4));
    setObjects(book, ([, two]) => [two]);
    setObjects(book, ([two]) => [{ ...NEW, id: 'o1' }, two]);
    const file = drawing(await saved(book));
    expect(file).not.toContain(SHADOW);
    expect(file).toContain('name="New"');
  });

  it('writes the ones of a copied worksheet', async () => {
    const book = await openDrawing(
      oneCell(picture('Logo')) + oneCell(shape('Box', RED, `<a:p>${run('a')}</a:p>`), 5),
    );
    book.state.duplicateSheet(book.tab, book.doc.activeSheetId, 'Copy');
    const file = await book.save();
    await sameObjects(book, file);
    expect(Object.keys(partsOf(file.bytes)).filter((path) => path.includes('media'))).toEqual([
      'xl/media/image1.png',
    ]);
  });

  it('goes on from what it wrote, save after save', async () => {
    const book = await openDrawing(oneCell(shape('Box')) + oneCell(picture('Logo'), 4));
    for (let i = 0; i < 4; i++) {
      setObjects(book, (all) => [{ ...NEW, id: `n${i}`, name: `New ${i}`, row: i }, ...all]);
      setObject(book, 'Logo', { row: 10 + i });
      await saved(book);
      setObject(book, `New ${i}`, { fill: '#123456', text: 'x' });
      await saved(book);
    }
  });
});

describe('groups saved into an .xlsx file', () => {
  /** Two shapes in a group that is twice as large on the worksheet as inside, and one of its own in another. */
  const grouped = twoCell(
    group(
      shape('A', RED, '', xfrm(100, 100, 40, 20)) +
        shape('B', RED + SHADOW, '', xfrm(160, 140, 40, 20)) +
        group(shape('C', RED, '', xfrm(5, 5, 10, 10)), [0, 0, 20, 20], [110, 130, 20, 20]),
      [100, 100, 100, 60],
    ),
    [1, 1],
    [4, 7],
  );

  it('moves all of one as it is', async () => {
    const book = await openDrawing(grouped + oneCell(shape('Box'), 8));
    expect(book.doc.objects.map(({ name, group: own }) => [name, own])).toEqual([
      ['A', 'g1'],
      ['B', 'g1'],
      ['C', 'g1'],
      ['Box', undefined],
    ]);
    setObjects(book, (all) => all.map((own) => (own.group ? { ...own, row: own.row + 4 } : own)));
    const file = await saved(book);
    const inside = (text: string): string =>
      /<xdr:grpSpPr>.*<\/xdr:grpSp>/s.exec(text)![0].replace(/<a:off[^>]*><a:ext[^>]*>/, '');
    expect(inside(drawing(file))).toBe(inside(grouped));
  });

  it('moves, resizes and deletes some of what is in one', async () => {
    const book = await openDrawing(grouped);
    setObject(book, 'B', { row: 9, width: 33 });
    await saved(book);
    setObject(book, 'C', { col: 0, dx: 1, fill: '#00ff00' });
    await saved(book);
    setObjects(book, (all) => all.filter(({ name }) => name !== 'A'));
    await saved(book);
    setObjects(book, (all) => all.filter(({ name }) => name !== 'C'));
    const file = await saved(book);
    expect(drawing(file)).toContain(SHADOW);
  });

  it('takes one apart and makes another, each element with its own looks', async () => {
    const book = await openDrawing(grouped + oneCell(shape('Box', RED + SHADOW), 8));
    setObjects(book, (all) => all.map(({ group: _, ...own }) => own));
    const apart = await saved(book);
    expect(drawing(apart)).not.toContain('grpSp');
    expect(drawing(apart).split(SHADOW)).toHaveLength(3);
    setObjects(book, ([a, b, c, box]) => [
      a,
      { ...b, group: 'x' },
      { ...box, group: 'x', rotation: 90 },
      { ...NEW, group: 'x' },
      c,
    ]);
    const again = await saved(book);
    expect(drawing(again).match(/<xdr:grpSp>/g)).toHaveLength(1);
    expect(drawing(again).split(SHADOW)).toHaveLength(3);
  });

  it('reads a member on its side by the box it has before it is turned', async () => {
    const turned = shape('A', RED, '', xfrm(100, 100, 60, 20, ' rot="5400000"'));
    const book = await openDrawing(
      twoCell(group(turned + shape('B', RED, '', xfrm(0, 0, 20, 20)), [0, 0, 200, 200]), [0, 0], [4, 10]),
    );
    expect(book.doc.objects[0]).toMatchObject({ width: 77, height: 20, rotation: 90 });
    setObject(book, 'A', { rotation: 100, row: 6 });
    await saved(book);
  });
});

describe('objects the app does not read all of', () => {
  it('keeps what stands in for something newer, and says that its look is not written', async () => {
    const book = await openDrawing(oneCell(standIn(shape('Old'))) + oneCell(shape('Box'), 5));
    setObject(book, 'Old', { row: 6 });
    const file = await saved(book);
    expect(drawing(file)).toContain('Requires="cx1"');
    setObject(book, 'Old', { fill: '#00ff00' });
    expect(await book.losses()).toEqual(['object: 1 at S!B7']);
    expect(drawing(await book.save())).not.toContain('00FF00');
    setObjects(book, ([, box]) => [box]);
    expect(drawing(await saved(book))).toBe(oneCell(shape('Box'), 5));
  });

  it('says that the file does not know the locks of the app', async () => {
    const book = await openDrawing(oneCell(shape('Box')));
    setObject(book, 'Box', { lockPosition: true });
    expect(await book.losses()).toEqual(['object: 1 at S!B3']);
    setObjects(book, (all) => [...all, { ...NEW, lockEdit: true }]);
    expect(await book.losses()).toEqual(['object: 2 at S!C2']);
  });

  it('writes nothing into a drawing it cannot follow', async () => {
    // A byte that is no UTF-8, which the drawing says it is.
    const broken = (text: string): Uint8Array =>
      new Uint8Array([...new TextEncoder().encode(text), ...[...'<!--é-->'].map((c) => c.charCodeAt(0))]);
    const plain = await openDrawing(oneCell(shape('Box')));
    const book = await openDrawing('', { [DRAWING]: broken(partsOf(plain.original.bytes)[DRAWING]) });
    setObject(book, 'Box', { row: 7 });
    expect(await book.losses()).toEqual(['object: 1 at S!B8']);
    expect((await book.save()).bytes).toBe(book.original.bytes);
  });
});

describe('drawings written another way', () => {
  it('uses the prefixes the part has, and none where it has none', async () => {
    const own = partsOf(
      (await openDrawing(oneCell(shape('Box', RED, `<a:p>${run('a')}</a:p>`)))).original.bytes,
    )[DRAWING];
    const bare = own
      .replace(/<(\/?)xdr:/g, '<$1')
      .replace('xmlns:xdr=', 'xmlns=')
      .replace(/<(\/?)a:/g, '<$1d:')
      .replace('xmlns:a=', 'xmlns:d=');
    const book = await openDrawing('', { [DRAWING]: bare });
    setObject(book, 'Box', { row: 7, fill: '#00ff00', text: 'b\nc' });
    setObjects(book, (all) => [...all, NEW]);
    await saved(book);
    setObject(book, 'New', { row: 0, stroke: '#ff0000' });
    await saved(book);
  });

  it('writes the names of the strict variant into a file of it', async () => {
    const usual = partsOf(
      (await openDrawing(oneCell(picture('Logo')) + oneCell(shape('Box'), 4))).original.bytes,
    );
    const strict = (text: string): string =>
      text
        .replaceAll(
          'http://schemas.openxmlformats.org/drawingml/2006/',
          'http://purl.oclc.org/ooxml/drawingml/',
        )
        .replaceAll(
          'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
          'http://purl.oclc.org/ooxml/officeDocument/relationships',
        )
        .replaceAll(
          'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
          'http://purl.oclc.org/ooxml/spreadsheetml/main',
        );
    const parts = Object.fromEntries(
      Object.entries(usual)
        .filter(([path]) => !path.endsWith('.png'))
        .map(([path, text]) => [path, strict(text)]),
    );
    const book = await openDrawing('', parts);
    setObject(book, 'Logo', { crop: { left: 10, top: 0, right: 0, bottom: 0 } });
    setObjects(book, (all) => [...all, NEW]);
    book.select(1);
    setObjects(book, () => [{ ...NEW, kind: 'ellipse' }]);
    const file = await saved(book);
    expect(drawing(file)).toContain('<a:srcRect l="10%"/>');
    for (const [path, text] of Object.entries(partsOf(file.bytes))) {
      expect([path, /schemas\.openxmlformats\.org\/(?!package)/.exec(text)]).toEqual([path, null]);
    }
  });
});
