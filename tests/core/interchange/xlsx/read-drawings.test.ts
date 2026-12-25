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
  styles?: string;
}

function read(
  anchors: string,
  { sheet = {}, parts = {}, rels = [], styles }: Around = {},
): Promise<ReadBook> {
  return readBook({
    ...(styles === undefined ? {} : { styles }),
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
          `<a:p><a:pPr algn="r"/>${run('one')}</a:p><a:p><a:pPr algn="r"/>${run('two')}</a:p>`,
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

  it('has a shape as high as the rows are in the file, those that fit wrapped text included', async () => {
    const box = anchor(shape('<a:prstGeom prst="rect"/>')).replace(
      /<xdr:ext [^>]*>/,
      '<xdr:to><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>4</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>',
    );
    const rows =
      '<sheetData><row r="4" ht="60"><c r="A4" s="1" t="inlineStr"><is><t>wrapped</t></is></c></row></sheetData>';
    const styles = '<cellXfs count="2"><xf/><xf applyAlignment="1"><alignment wrapText="1"/></xf></cellXfs>';
    const { first } = await read(box.replaceAll('oneCellAnchor', 'twoCellAnchor'), {
      sheet: { xml: `${rows}<drawing r:id="rId1"/>` },
      styles,
    });
    // The app has no height for the row: it measures the text.
    expect(first.rowHeights.has(3)).toBe(false);
    expect(first.objects[0].height).toBe(20 + 80 - 4);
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
    const book = await read(anchor(shape('<a:prstGeom prst="gear6"/>'), 0, 0) + anchor(picture(), 0, 4), {
      parts: { 'xl/media/image1.png': new TextEncoder().encode('GIF89a') },
    });
    expect(only(book).kind).toBe('rect');
    expect(book.losses).toEqual(['picture: 1 at S!A5', 'shapeDetail: 1 at S!A1']);
  });

  it('reads a figure with its handles, and leaves out those that are where they usually are', async () => {
    const guides = (...list: number[]): string =>
      `<a:avLst>${list.map((v, i) => `<a:gd name="adj${i + 1}" fmla="val ${v}"/>`).join('')}</a:avLst>`;
    const arrow = (list: string): string =>
      anchor(shape(`<a:prstGeom prst="rightArrow">${list}</a:prstGeom>`));
    expect(only(await read(arrow(guides(70000, 50000))))).toMatchObject({
      kind: 'rect',
      shape: 'rightArrow',
      handles: [70000, 50000],
    });
    expect(only(await read(arrow(guides(50000, 50000))))).not.toHaveProperty('handles');
    const round =
      '<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 5000"/></a:avLst></a:prstGeom>';
    const mirrored = await read(anchor(shape(`<a:xfrm flipH="1"/>${round}`)));
    expect(only(mirrored)).toMatchObject({ shape: 'roundRect', handles: [5000], flipH: true });
    expect(mirrored.losses).toEqual([]);
    // A plain rectangle looks the same mirrored.
    expect(
      only(await read(anchor(shape('<a:xfrm flipH="1"/><a:prstGeom prst="rect"/>')))),
    ).not.toHaveProperty('flipH');
  });

  it('reads a figure drawn by hand, worked out from its guides', async () => {
    const pt = (x: string | number, y: string | number): string => `<a:pt x="${x}" y="${y}"/>`;
    const custom =
      '<a:custGeom><a:avLst><a:gd name="cut" fmla="val 25000"/></a:avLst>' +
      '<a:gdLst><a:gd name="x1" fmla="*/ w cut 100000"/><a:gd name="x2" fmla="+- r 0 x1"/></a:gdLst><a:pathLst>' +
      `<a:path><a:moveTo>${pt('x1', 't')}</a:moveTo><a:lnTo>${pt('x2', 0)}</a:lnTo><a:lnTo>${pt('r', 'b')}</a:lnTo>` +
      `<a:close/></a:path><a:path w="200" h="100" fill="none"><a:moveTo>${pt(0, 50)}</a:moveTo>` +
      '<a:arcTo wR="100" hR="50" stAng="cd2" swAng="cd4"/>' +
      `<a:quadBezTo>${pt(200, 0)}${pt(200, 50)}</a:quadBezTo></a:path></a:pathLst></a:custGeom>`;
    const book = await read(
      anchor(shape(`<a:xfrm><a:off x="0" y="0"/><a:ext cx="${px(100)}" cy="${px(50)}"/></a:xfrm>${custom}`)),
    );
    const { kind, outline } = only(book);
    expect(kind).toBe('rect');
    expect(outline).toEqual([
      { d: 'M0.25 0L0.75 0L1 1Z' },
      {
        // A quarter of an ellipse from the left to the top, then a curve on to the right.
        d: 'M0 0.5C0 0.223858 0.223858 0 0.5 0C0.833333 0 1 0.166667 1 0.5',
        fill: 'none',
      },
    ]);
    expect(book.losses).toEqual([]);
    // One without anything to draw is the box it is in, which looks otherwise.
    const empty = await read(anchor(shape('<a:custGeom><a:pathLst/></a:custGeom>')));
    expect(only(empty)).not.toHaveProperty('outline');
    expect(empty.losses).toEqual(['shapeDetail: 1 at S!B3']);
  });

  it('reads the heads, the gaps and the way of a line', async () => {
    const line = (preset: string, look: string): string =>
      anchor(shape(`<a:prstGeom prst="${preset}"/><a:ln w="${px(2)}">${look}</a:ln>`));
    const lined = async (preset: string, look: string): Promise<SheetObject> => {
      const book = await read(line(preset, look));
      expect(book.losses).toEqual([]);
      return only(book);
    };
    expect(await lined('straightConnector1', '<a:prstDash val="lgDash"/>')).toMatchObject({
      kind: 'line',
      dash: 'dash',
    });
    const both = await lined('line', '<a:headEnd type="oval"/><a:tailEnd type="arrow"/>');
    expect(both).toMatchObject({ kind: 'arrow', startHead: 'oval', endHead: 'open' });
    // One that points back starts from the other corner.
    const back = await lined('line', '<a:headEnd type="stealth"/>');
    expect(back).toMatchObject({ kind: 'arrow', endHead: 'stealth', flipH: true, flipV: true });
    expect(back).not.toHaveProperty('startHead');
    // Where it bends depends on where it starts, so a bent one stays.
    const bent = await lined('bentConnector3', '<a:headEnd type="triangle"/><a:tailEnd type="none"/>');
    expect(bent).toMatchObject({
      kind: 'arrow',
      shape: 'bentConnector3',
      startHead: 'triangle',
      endHead: 'none',
    });
    expect(bent).not.toHaveProperty('flipH');
  });

  it('reads the colors a fill goes through, and tells of looks it does not have', async () => {
    const stops = ['FF0000', '00FF00']
      .map((color, i) => `<a:gs pos="${i * 100000}"><a:srgbClr val="${color}"/></a:gs>`)
      .join('');
    const filled = (way: string): string =>
      anchor(shape(`<a:prstGeom prst="rect"/><a:gradFill><a:gsLst>${stops}</a:gsLst>${way}</a:gradFill>`));
    const colors = [
      { at: 0, color: '#ff0000' },
      { at: 1, color: '#00ff00' },
    ];
    const across = await read(filled('<a:lin ang="2700000"/>'));
    expect(only(across)).toMatchObject({ fill: '#ff0000', fillGradient: { angle: 45, stops: colors } });
    expect(across.losses).toEqual([]);
    const outward = '<a:path path="circle"><a:fillToRect l="50000" t="100000" r="50000"/></a:path>';
    expect(only(await read(filled(outward))).fillGradient).toEqual({
      center: { x: 0.5, y: 1 },
      stops: colors,
    });
    const shadow = '<a:effectLst><a:outerShdw/></a:effectLst>';
    const { losses } = await read(anchor(shape(`<a:prstGeom prst="rect"/>${shadow}`)));
    expect(losses).toEqual(['shapeDetail: 1 at S!B3']);
  });

  it('reads the font, the lines and the direction of a text', async () => {
    const text = (look: string, way: string): string =>
      anchor(
        shape('<a:prstGeom prst="rect"/>', `<a:p><a:r>${look}<a:t>words</a:t></a:r></a:p>`).replace(
          'anchor="ctr"',
          `anchor="b" vert="${way}"`,
        ),
      );
    const look = '<a:rPr u="sng" strike="sngStrike"><a:latin typeface="Arial"/></a:rPr>';
    expect(only(await read(text(look, 'eaVert')))).toMatchObject({
      ...{ fontFamily: 'Arial', underline: true, strike: true, textDirection: 'vertical', valign: 'bottom' },
    });
    const plain = '<a:rPr u="none" strike="noStrike"><a:latin typeface="+mn-lt"/></a:rPr>';
    const own = only(await read(text(plain, 'vert270')));
    expect(own.textDirection).toBe('left');
    for (const key of ['fontFamily', 'underline', 'strike']) {
      expect(own).not.toHaveProperty(key);
    }
  });

  it('reads the parts of a text that look different, and how it is laid out', async () => {
    const run = (look: string, words: string): string =>
      `<a:r><a:rPr sz="1100" ${look}</a:rPr><a:t>${words}</a:t></a:r>`;
    const color = (hex: string): string => `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`;
    const words =
      `<a:p>${run('b="1">' + color('FF0000'), 'Title')}${run('b="1" baseline="30000">' + color('FF0000'), '2')}</a:p>` +
      `<a:p>${run('u="dbl">' + color('0000FF'), 'more')}</a:p>`;
    const book = await read(
      anchor(
        shape('<a:prstGeom prst="rect"/>', words).replace(
          'anchor="ctr"',
          'wrap="none" lIns="0" bIns="95250"',
        ),
      ),
    );
    expect(only(book)).toMatchObject({
      ...{ text: 'Title2\nmore', bold: true, textColor: '#ff0000', fontSize: 11 },
      ...{ noWrap: true, textInsets: [0, 4.8, 9.6, 10] },
      runs: [
        { text: 'Title' },
        { text: '2\n', script: 'super' },
        { text: 'more', bold: false, underline: true, doubleUnderline: true, textColor: '#0000ff' },
      ],
    });
    expect(book.losses).toEqual([]);
  });

  it('gives letters filled in other ways one color, and tells that they look different', async () => {
    const words = (look: string): string =>
      anchor(
        shape('<a:prstGeom prst="rect"/>', `<a:p><a:r><a:rPr>${look}</a:rPr><a:t>words</a:t></a:r></a:p>`),
      );
    const stops = [0, 40, 100].map(
      (at, i) => `<a:gs pos="${at * 1000}"><a:srgbClr val="${['FFFFFF', '123456', 'FFFFFF'][i]}"/></a:gs>`,
    );
    const gradient = await read(words(`<a:gradFill><a:gsLst>${stops.join('')}</a:gsLst></a:gradFill>`));
    expect(only(gradient).textColor).toBe('#123456');
    const outline = await read(
      words('<a:ln><a:solidFill><a:srgbClr val="654321"/></a:solidFill></a:ln><a:noFill/>'),
    );
    expect(only(outline).textColor).toBe('#654321');
    expect([gradient.losses, outline.losses]).toEqual([
      ['shapeDetail: 1 at S!B3'],
      ['shapeDetail: 1 at S!B3'],
    ]);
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
