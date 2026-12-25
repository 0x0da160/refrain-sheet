// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import type { SheetObject } from '../../../../src/core/workbook/sheet/objects';
import {
  readBook,
  type ReadBook,
  REL_NS,
  relsXml,
  rowsXml,
  type TestSheet,
} from '../../../support/xlsx-files';

/** The start of a 40 × 20 PNG: enough for its type and size. */
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 40, 0, 0, 0,
  20, 8, 6, 0, 0, 0,
]);
const DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006';
const NAMESPACES = `xmlns:xdr="${DRAWING_NS}/spreadsheetDrawing" xmlns:a="${DRAWING_NS}/main" xmlns:r="${REL_NS}"`;
/** Pixels in the unit drawings use. */
const px = (n: number): number => n * 9525;

const anchor = (content: string, col = 1, row = 2, width = 100, height = 50): string =>
  `<xdr:oneCellAnchor><xdr:from><xdr:col>${col}</xdr:col><xdr:colOff>${px(3)}</xdr:colOff>` +
  `<xdr:row>${row}</xdr:row><xdr:rowOff>${px(4)}</xdr:rowOff></xdr:from>` +
  `<xdr:ext cx="${px(width)}" cy="${px(height)}"/>${content}<xdr:clientData/></xdr:oneCellAnchor>`;

const picture = (more = ''): string =>
  '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo"/><xdr:cNvPicPr/></xdr:nvPicPr>' +
  `<xdr:blipFill><a:blip r:embed="rId1"/>${more}</xdr:blipFill><xdr:spPr/></xdr:pic>`;

const shape = (props: string, text = '', more = ''): string =>
  '<xdr:sp><xdr:nvSpPr><xdr:cNvPr id="3" name="Box"/><xdr:cNvSpPr/></xdr:nvSpPr>' +
  `<xdr:spPr>${props}</xdr:spPr>${more}` +
  `${text === '' ? '' : `<xdr:txBody><a:bodyPr anchor="ctr"/>${text}</xdr:txBody>`}</xdr:sp>`;

interface Around {
  sheet?: Partial<TestSheet>;
  parts?: Record<string, string | Uint8Array>;
  rels?: NonNullable<TestSheet['rels']>;
}

function read(anchors: string, { sheet = {}, parts = {}, rels = [] }: Around = {}): Promise<ReadBook> {
  return readBook({
    sheets: [
      {
        name: 'S',
        xml: `${rowsXml([['<c><v>1</v></c>']])}<drawing r:id="rId1"/>`,
        rels: [['rId1', 'drawing', '../drawings/drawing1.xml']],
        ...sheet,
      },
    ],
    parts: {
      'xl/drawings/drawing1.xml': `<xdr:wsDr ${NAMESPACES}>${anchors}</xdr:wsDr>`,
      'xl/drawings/_rels/drawing1.xml.rels': relsXml([['rId1', 'image', '../media/image1.png'], ...rels]),
      'xl/media/image1.png': PNG,
      ...parts,
    },
  });
}

const only = ({ first }: ReadBook): SheetObject => {
  expect(first.objects).toHaveLength(1);
  return first.objects[0];
};

describe('objects read from an .xlsx file', () => {
  it('reads a picture where it is, with its crop', async () => {
    const book = await read(anchor(picture('<a:srcRect l="10000" b="25000"/>')));
    expect(only(book)).toMatchObject({
      kind: 'image',
      name: 'Logo',
      row: 2,
      col: 1,
      dx: 3,
      dy: 4,
      width: 100,
      height: 50,
      crop: { left: 10, top: 0, right: 0, bottom: 25 },
    });
    expect(book.doc.images.get(only(book).image!)?.bytes).toEqual(PNG);
    expect(book.losses).toEqual([]);
  });

  it('reads a shape with its colors, turn and text', async () => {
    const run = (text: string): string => `<a:r><a:rPr sz="1400" b="1"/><a:t>${text}</a:t></a:r>`;
    const book = await read(
      anchor(
        shape(
          '<a:xfrm rot="10800000"/><a:prstGeom prst="ellipse"/>' +
            '<a:solidFill><a:srgbClr val="FFEEDD"/></a:solidFill>' +
            `<a:ln w="${px(2)}"><a:solidFill><a:srgbClr val="112233"/></a:solidFill></a:ln>`,
          `<a:p><a:pPr algn="r"/>${run('one')}</a:p><a:p>${run('two')}</a:p>`,
        ),
      ),
    );
    expect(only(book)).toMatchObject({
      kind: 'ellipse',
      rotation: 180,
      fill: '#ffeedd',
      stroke: '#112233',
      strokeWidth: 2,
      text: 'one\ntwo',
      fontSize: 14,
      bold: true,
      align: 'right',
      valign: 'middle',
    });
    expect(book.losses).toEqual([]);
  });

  it('takes the color of the text from the style of the shape', async () => {
    const style = (color: string): string =>
      `<xdr:style><a:fontRef idx="minor"><a:srgbClr val="${color}"/></a:fontRef></xdr:style>`;
    const text = '<a:p><a:r><a:t>words</a:t></a:r></a:p>';
    const filled = '<a:prstGeom prst="rect"/><a:solidFill><a:srgbClr val="0000FF"/></a:solidFill>';
    const bare = '<a:prstGeom prst="rect"/><a:noFill/>';
    expect(only(await read(anchor(shape(filled, text, style('FFFFFF'))))).textColor).toBe('#ffffff');
    // Black on the bare worksheet follows the theme of the app instead.
    expect(only(await read(anchor(shape(bare, text, style('000000'))))).textColor).toBeUndefined();
  });

  it('reads an arrow by its head, and the shapes of a group together', async () => {
    const arrow = shape('<a:prstGeom prst="line"/><a:ln><a:tailEnd type="triangle"/></a:ln>');
    const at = (x: number, y: number, w: number, h: number): string =>
      `<a:xfrm><a:off x="${px(x)}" y="${px(y)}"/><a:ext cx="${px(w)}" cy="${px(h)}"/></a:xfrm>`;
    const group =
      '<xdr:grpSp><xdr:nvGrpSpPr><xdr:cNvPr id="9" name="G"/></xdr:nvGrpSpPr><xdr:grpSpPr><a:xfrm>' +
      `<a:off x="0" y="0"/><a:ext cx="${px(200)}" cy="${px(100)}"/>` +
      `<a:chOff x="0" y="0"/><a:chExt cx="${px(100)}" cy="${px(50)}"/></a:xfrm></xdr:grpSpPr>` +
      shape(`${at(0, 0, 50, 50)}<a:prstGeom prst="rect"/>`) +
      shape(`${at(50, 0, 50, 50)}<a:prstGeom prst="ellipse"/>`) +
      '</xdr:grpSp>';
    const { first } = await read(anchor(arrow, 1, 0) + anchor(group, 0, 0, 200, 100));
    const [one, two, three] = first.objects;
    expect(one.kind).toBe('arrow');
    expect(two.group).toBeDefined();
    expect(three.group).toBe(two.group);
    // The space inside the group is half its size on the worksheet.
    expect([two.width, two.height, three.width]).toEqual([100, 100, 100]);
  });

  it('has a shape on its side where it is, which an anchor and a group say in their own ways', async () => {
    const turned = (x: number, y: number, w: number, h: number): string =>
      shape(
        `<a:xfrm rot="5400000"><a:off x="${px(x)}" y="${px(y)}"/><a:ext cx="${px(w)}" cy="${px(h)}"/></a:xfrm>`,
      );
    // An anchor has the box it fills once it is turned: 40 wide and 100 high.
    const own = only(await read(anchor(turned(0, 0, 100, 40), 1, 2, 40, 100)));
    expect(own).toMatchObject({ rotation: 90, width: 100, height: 40 });
    expect([own.col, own.dx, own.row, own.dy]).toEqual([0, 64 + 3 + 20 - 50, 3, 4 + 50 - 20 - 20]);
    // A group has the one before.
    const members = `${turned(0, 0, 100, 40)}${shape('<a:prstGeom prst="rect"/>')}`;
    const group =
      '<xdr:grpSp><xdr:nvGrpSpPr><xdr:cNvPr id="9" name="G"/></xdr:nvGrpSpPr><xdr:grpSpPr><a:xfrm>' +
      `<a:off x="0" y="0"/><a:ext cx="${px(200)}" cy="${px(100)}"/>` +
      `<a:chOff x="0" y="0"/><a:chExt cx="${px(200)}" cy="${px(100)}"/></a:xfrm></xdr:grpSpPr>${members}</xdr:grpSp>`;
    const [first] = (await read(anchor(group, 0, 0, 200, 100))).first.objects;
    expect(first).toMatchObject({ rotation: 90, width: 100, height: 40, row: 0, col: 0, dx: 3, dy: 4 });
  });

  it('reads shares with a percent sign, as the strict variant of the format has them', async () => {
    const dark = '<a:solidFill><a:srgbClr val="FF8040"><a:lumMod val="50%"/></a:srgbClr></a:solidFill>';
    const usual = dark.replace('50%', '50000');
    const [own, same] = [dark, usual].map((fill) => read(anchor(shape(`<a:prstGeom prst="rect"/>${fill}`))));
    expect(only(await own).fill).toBe(only(await same).fill);
    expect(only(await own).fill).not.toBe('#000000');
    const { crop } = only(await read(anchor(picture('<a:srcRect l="10%" b="25%"/>'))));
    expect(crop).toEqual({ left: 10, top: 0, right: 0, bottom: 25 });
  });

  it('gives a shape it does not have the nearest one, and leaves out a picture it cannot show', async () => {
    const book = await read(anchor(shape('<a:prstGeom prst="cloud"/>'), 0, 0) + anchor(picture(), 0, 4), {
      parts: { 'xl/media/image1.png': new TextEncoder().encode('GIF89a') },
    });
    expect(only(book).kind).toBe('rect');
    expect(book.losses).toEqual(['picture: 1 at S!A5', 'shape: 1 at S!A1']);
  });

  it('reads what a file offers in place of something newer', async () => {
    const choice =
      '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
      `<mc:Choice Requires="cx1"><xdr:unknown/></mc:Choice><mc:Fallback>${picture()}</mc:Fallback></mc:AlternateContent>`;
    expect(only(await read(anchor(choice))).kind).toBe('image');
  });
});

describe('charts read from an .xlsx file', () => {
  const C = `${DRAWING_NS}/chart`;
  const frame =
    '<xdr:graphicFrame><xdr:nvGraphicFramePr><xdr:cNvPr id="4" name="Chart 1"/></xdr:nvGraphicFramePr>' +
    `<a:graphic><a:graphicData uri="${C}"><c:chart xmlns:c="${C}" r:id="rId2"/></a:graphicData></a:graphic></xdr:graphicFrame>`;
  const text = (value: string): string => `<c t="inlineStr"><is><t>${value}</t></is></c>`;
  const cells = rowsXml([
    [text('Item'), text('Q1'), text('Q2')],
    [text('a'), '<c><v>1</v></c>', '<c><v>3</v></c>'],
    [text('b'), '<c><v>2</v></c>', '<c><v>4</v></c>'],
  ]);
  const series = (col: string, idx: number): string =>
    `<c:ser><c:idx val="${idx}"/><c:order val="${idx}"/><c:tx><c:strRef><c:f>S!$${col}$1</c:f></c:strRef></c:tx>` +
    '<c:cat><c:strRef><c:f>S!$A$2:$A$3</c:f></c:strRef></c:cat>' +
    `<c:val><c:numRef><c:f>S!$${col}$2:$${col}$3</c:f></c:numRef></c:val></c:ser>`;
  const chart = (plot: string, more = ''): Promise<ReadBook> =>
    read(anchor(frame, 4, 0, 300, 200), {
      sheet: { xml: `${cells}<drawing r:id="rId1"/>` },
      rels: [['rId2', 'chart', '../charts/chart1.xml']],
      parts: {
        'xl/charts/chart1.xml':
          `<c:chartSpace xmlns:c="${C}" xmlns:a="${DRAWING_NS}/main"><c:chart>` +
          `<c:plotArea>${plot}</c:plotArea>${more}</c:chart></c:chartSpace>`,
      },
    });

  it('keeps a chart on its cells', async () => {
    const book = await chart(
      `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${series('B', 0)}${series('C', 1)}</c:barChart>`,
      '<c:legend><c:legendPos val="b"/></c:legend>',
    );
    expect(only(book)).toMatchObject({
      kind: 'chart',
      width: 300,
      chart: {
        type: 'bar',
        source: { sheetId: book.first.id, top: 0, left: 0, bottom: 2, right: 2 },
        legend: 'bottom',
      },
    });
    expect(book.losses).toEqual([]);
  });

  it('leaves out a kind of chart it does not have', async () => {
    const book = await chart(`<c:surfaceChart>${series('B', 0)}</c:surfaceChart>`);
    expect(book.first.objects).toEqual([]);
    expect(book.losses).toEqual(['chart: 1 at S!E1']);
  });
});
