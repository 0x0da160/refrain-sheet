// SPDX-License-Identifier: MIT
/**
 * What becomes of the parts around the worksheets of an `.xlsx` file when rows,
 * columns and worksheets change places: pictures, charts, comments, controls,
 * pivot tables and their sources, slicers.
 */
import { describe, expect, it } from 'vitest';
import { OpenXlsx, type SavedXlsx } from '../../../../support/xlsx-edits';
import {
  relsXml,
  REL_NS,
  rowsXml,
  type TestBook,
  type TestSheet,
  xlsxFile,
} from '../../../../support/xlsx-files';

const n = (value: number): string => `<c><v>${value}</v></c>`;
const TEN = rowsXml(Array.from({ length: 10 }, (_, r) => Array.from({ length: 6 }, (_, c) => n(r * 6 + c))));
const DRAWING_NS = 'xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"';

type Change = (book: OpenXlsx) => unknown;

const insertRows =
  (at: number, count = 1): Change =>
  ({ state, tab }) =>
    state.insertRows(tab, at, count);
const deleteRows =
  (at: number, count = 1): Change =>
  ({ state, tab }) =>
    state.deleteRows(tab, at, count);
const insertCols =
  (at: number, count = 1): Change =>
  ({ state, tab }) =>
    state.insertCols(tab, at, count);
const deleteCols =
  (at: number, count = 1): Change =>
  ({ state, tab }) =>
    state.deleteCols(tab, at, count);
const rename =
  (at: number, name: string): Change =>
  ({ state, tab, doc }) =>
    state.renameSheet(tab, doc.sheets[at].id, name);
const removeSheet =
  (at: number): Change =>
  ({ state, tab, doc }) =>
    state.deleteSheet(tab, doc.sheets[at].id);

/** The file of `book` after `changes`, and what that lost. */
async function after(book: TestBook, ...changes: Change[]): Promise<SavedXlsx & { losses: string[] }> {
  const open = await OpenXlsx.open(await xlsxFile(book));
  for (const change of changes) {
    expect(change(open)).toBeTruthy();
  }
  const losses = await open.losses();
  return Object.assign(await open.save(), { losses });
}

const one = (rels: NonNullable<TestSheet['rels']>, xml = ''): TestSheet => ({
  name: 'S',
  xml: TEN + xml,
  rels,
});

describe('things that lie over cells whose rows and columns move', () => {
  const corner = (name: string, col: number, row: number): string =>
    `<xdr:${name}><xdr:col>${col}</xdr:col><xdr:colOff>7</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>9</xdr:rowOff></xdr:${name}>`;
  const shape = '<xdr:sp macro="" textlink="$B$4"><xdr:nvSpPr/></xdr:sp><xdr:clientData/>';
  const anchor = (as: string, from: string, to: string): string =>
    `<xdr:twoCellAnchor${as}>${from}${to}${shape}</xdr:twoCellAnchor>`;
  const drawing = (inner: string): TestBook => ({
    sheets: [one([['rId1', 'drawing', '../drawings/drawing1.xml']], '<drawing r:id="rId1"/>')],
    parts: { 'xl/drawings/drawing1.xml': `<xdr:wsDr ${DRAWING_NS}>${inner}</xdr:wsDr>` },
  });
  const PART = 'xl/drawings/drawing1.xml';
  const linked = shape.replace('$B$4', '$B$6');

  it('go with the cells, and grow with the ones between', async () => {
    const book = drawing(
      anchor('', corner('from', 1, 3), corner('to', 3, 6)) +
        anchor(' editAs="twoCell"', corner('from', 0, 0), corner('to', 1, 4)),
    );
    const file = await after(book, insertRows(2, 2), insertCols(2));
    expect(file.part(PART)).toContain(
      `<xdr:twoCellAnchor>${corner('from', 1, 5)}${corner('to', 4, 8)}${linked}</xdr:twoCellAnchor>`,
    );
    expect(file.part(PART)).toContain(
      `<xdr:twoCellAnchor editAs="twoCell">${corner('from', 0, 0)}${corner('to', 1, 6)}${linked}`,
    );
  });

  it('keep their size or their place when they are to', async () => {
    const book = drawing(
      anchor(' editAs="oneCell"', corner('from', 0, 1), corner('to', 1, 4)) +
        anchor(' editAs="absolute"', corner('from', 0, 1), corner('to', 1, 4)) +
        `<xdr:oneCellAnchor>${corner('from', 0, 5)}<xdr:ext cx="1" cy="1"/>${shape}</xdr:oneCellAnchor>`,
    );
    const file = await after(book, insertRows(1), insertRows(4));
    expect(file.part(PART)).toBe(
      `<xdr:wsDr ${DRAWING_NS}>` +
        anchor(' editAs="oneCell"', corner('from', 0, 2), corner('to', 1, 5)).replace('$B$4', '$B$6') +
        anchor(' editAs="absolute"', corner('from', 0, 1), corner('to', 1, 4)).replace('$B$4', '$B$6') +
        `<xdr:oneCellAnchor>${corner('from', 0, 7)}<xdr:ext cx="1" cy="1"/>${linked}</xdr:oneCellAnchor></xdr:wsDr>`,
    );
  });

  it('shrink with the cells that go, down to nothing', async () => {
    const book = drawing(
      anchor('', corner('from', 0, 2), corner('to', 1, 7)) +
        anchor('', corner('from', 0, 4), corner('to', 1, 5)),
    );
    const file = await after(book, deleteRows(4, 2));
    const flat = (name: string, col: number): string =>
      corner(name, col, 4).replace('<xdr:rowOff>9<', '<xdr:rowOff>0<');
    expect(file.part(PART)).toBe(
      `<xdr:wsDr ${DRAWING_NS}>${anchor('', corner('from', 0, 2), corner('to', 1, 5))}${anchor('', flat('from', 0), flat('to', 1))}</xdr:wsDr>`,
    );
  });

  it('stay as they are written when nothing under them moves', async () => {
    const book = drawing(anchor('', corner('from', 0, 0), corner('to', 1, 2)).replace('$B$4', '$B$2'));
    expect((await after(book, insertRows(8))).changed()).toEqual(['xl/worksheets/sheet1.xml']);
  });
});

describe('charts whose cells move', () => {
  const CHART = 'xl/charts/chart1.xml';
  const NS =
    'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
  const chartOf = (inner: string): string => `<c:chartSpace ${NS}>${inner}</c:chartSpace>`;
  const book = (inner: string): TestBook => ({
    sheets: [
      { name: 'Data', xml: TEN },
      { ...one([['rId1', 'drawing', '../drawings/drawing1.xml']], '<drawing r:id="rId1"/>'), name: 'Chart' },
    ],
    parts: {
      'xl/drawings/drawing1.xml': `<xdr:wsDr ${DRAWING_NS}/>`,
      'xl/drawings/_rels/drawing1.xml.rels': relsXml([['rId1', 'chart', '../charts/chart1.xml']]),
      [CHART]: chartOf(inner),
    },
  });

  it('show the same cells, on whichever worksheet', async () => {
    const source = (name: string, first: number, last: number): string =>
      `<c:ser><c:cat><c:strRef><c:f>${name}!$A$${first}:$A$${last}</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>(${name}!$B$${first}:$B$${last},${name}!$D$1)</c:f></c:numRef></c:val></c:ser>`;
    const file = await after(book(source('Data', 2, 4)), insertRows(2), rename(0, 'My data'));
    expect(file.changed().sort()).toEqual([CHART, 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
    expect(file.part(CHART)).toBe(chartOf(source("'My data'", 2, 5)));
  });

  it('keep the pivot table they show by the new name of its worksheet', async () => {
    const pivot = (name: string): string =>
      `<c:pivotSource><c:name>${name}</c:name><c:fmtId val="0"/></c:pivotSource>`;
    const file = await after(book(pivot('[book.xlsx]Data!Pivot1')), rename(0, 'Da ta'));
    expect(file.part(CHART)).toBe(chartOf(pivot('[book.xlsx]Da ta!Pivot1')));
  });

  it('go with the worksheet they are on', async () => {
    const file = await after(book(''), removeSheet(1));
    expect(
      ['xl/worksheets/sheet2.xml', 'xl/drawings/drawing1.xml', CHART].map((path) => file.part(path)),
    ).toEqual([undefined, undefined, undefined]);
  });
});

describe('comments and controls on cells that move', () => {
  const vmlShape = (id: number, data: string): string =>
    `<v:shape id="_x0000_s${id}" type="#t"><v:fill/><x:ClientData ObjectType=${data}</x:ClientData></v:shape>`;
  const note = (row: number, col: number, anchor: string): string =>
    `"Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${anchor}</x:Anchor><x:Row>${row}</x:Row><x:Column>${col}</x:Column>`;
  const vml = (...shapes: string[]): string =>
    `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:x="urn:schemas-microsoft-com:office:excel">${shapes.join('')}</xml>`;
  const VML = 'xl/drawings/vmlDrawing1.vml';

  it('takes each comment and its box along, and those of deleted cells out', async () => {
    const comment = (ref: string): string =>
      `<comment ref="${ref}" authorId="0"><text><t>${ref}</t></text></comment>`;
    const list = (inner: string): string =>
      `<comments><authors><author>x</author></authors><commentList>${inner}</commentList></comments>`;
    const thread = (ref: string): string =>
      `<threadedComment ref="${ref}" id="{1}"><text>t</text></threadedComment>`;
    const file = await after(
      {
        sheets: [
          one(
            [
              ['rId1', 'comments', '../comments1.xml'],
              ['rId2', 'vmlDrawing', '../drawings/vmlDrawing1.vml'],
              ['rId3', 'threadedComment', '../threadedComments/threadedComment1.xml'],
            ],
            '<legacyDrawing r:id="rId2"/>',
          ),
        ],
        parts: {
          'xl/comments1.xml': list(comment('A1') + comment('B3') + comment('C5')),
          'xl/threadedComments/threadedComment1.xml': `<ThreadedComments>${thread('B3')}${thread('C5')}</ThreadedComments>`,
          [VML]: vml(
            vmlShape(1, note(0, 0, '1, 15, 0, 2, 3, 15, 4, 1')),
            vmlShape(2, note(2, 1, '2, 15, 1, 10, 4, 15, 5, 4')),
            vmlShape(3, note(4, 2, '3, 15, 3, 10, 5, 15, 7, 4')),
          ),
        },
      },
      deleteRows(2),
      insertCols(1),
      insertRows(1, 3),
    );
    expect(file.part('xl/comments1.xml')).toBe(
      list(comment('A1') + comment('C5').replace('ref="C5"', 'ref="D7"')),
    );
    expect(file.part('xl/threadedComments/threadedComment1.xml')).toBe(
      `<ThreadedComments>${thread('D7')}</ThreadedComments>`,
    );
    expect(file.part(VML)).toBe(
      vml(
        vmlShape(1, note(0, 0, '1, 15, 0, 2, 3, 15, 4, 1')),
        vmlShape(3, note(6, 3, '4, 15, 5, 10, 6, 15, 9, 4')),
      ),
    );
  });

  it('keeps what a control is linked to', async () => {
    const check = (hold: string, anchor: string, link: string): string =>
      `"Checkbox">${hold}<x:Anchor>${anchor}</x:Anchor><x:FmlaLink>${link}</x:FmlaLink>`;
    const control = (row: number, linked: string): string =>
      `<controls><control shapeId="1025" r:id="rId3" name="Check 1"><controlPr linkedCell="${linked}"><anchor moveWithCells="1"><from><xdr:col ${DRAWING_NS}>0</xdr:col><xdr:colOff ${DRAWING_NS}>0</xdr:colOff><xdr:row ${DRAWING_NS}>${row}</xdr:row><xdr:rowOff ${DRAWING_NS}>5</xdr:rowOff></from></anchor></controlPr></control></controls>`;
    const file = await after(
      {
        sheets: [
          one(
            [
              ['rId2', 'vmlDrawing', '../drawings/vmlDrawing1.vml'],
              ['rId3', 'ctrlProp', '../ctrlProps/ctrlProp1.xml'],
            ],
            `<legacyDrawing r:id="rId2"/>${control(3, '$F$4')}`,
          ),
        ],
        parts: {
          'xl/ctrlProps/ctrlProp1.xml': '<formControlPr objectType="CheckBox" fmlaLink="$F$4" lockText="1"/>',
          [VML]: vml(
            vmlShape(1, check('', '0, 0, 1, 5, 1, 9, 4, 5', '$F$4')),
            vmlShape(2, check('<x:SizeWithCells/>', '0, 0, 1, 5, 1, 9, 4, 5', '$F$4')),
            vmlShape(3, check('<x:MoveWithCells/><x:SizeWithCells/>', '0, 0, 1, 5, 1, 9, 4, 5', '$F$4')),
            vmlShape(4, check('<x:MoveWithCells>False</x:MoveWithCells>', '0, 0, 1, 5, 1, 9, 4, 5', '')),
          ),
        },
      },
      insertRows(2),
    );
    expect(file.part('xl/ctrlProps/ctrlProp1.xml')).toContain('fmlaLink="$F$5"');
    expect(file.sheet()).toContain(control(4, '$F$5'));
    expect(file.part(VML)).toBe(
      vml(
        vmlShape(1, check('', '0, 0, 1, 5, 1, 9, 5, 5', '$F$5')),
        vmlShape(2, check('<x:SizeWithCells/>', '0, 0, 1, 5, 1, 9, 4, 5', '$F$5')),
        vmlShape(3, check('<x:MoveWithCells/><x:SizeWithCells/>', '0, 0, 1, 5, 1, 9, 4, 5', '$F$5')),
        vmlShape(4, check('<x:MoveWithCells>False</x:MoveWithCells>', '0, 0, 1, 5, 1, 9, 5, 5', '')),
      ),
    );
  });
});

describe('pivot tables and slicers', () => {
  const CACHE = 'xl/pivotCache/pivotCacheDefinition1.xml';
  const TABLE = 'xl/pivotTables/pivotTable1.xml';
  const SALES = 'xl/tables/table1.xml';
  const cache = (source: string): string =>
    `<pivotCacheDefinition><cacheSource type="worksheet"><worksheetSource ${source}/></cacheSource></pivotCacheDefinition>`;
  const pivot = (ref: string): string =>
    `<pivotTableDefinition name="P"><location ref="${ref}" firstHeaderRow="1"/></pivotTableDefinition>`;
  const book = (): TestBook => ({
    sheets: [
      {
        name: 'Data',
        xml: `${TEN}<tableParts count="1"><tablePart r:id="rId1"/></tableParts>`,
        rels: [['rId1', 'table', '../tables/table1.xml']],
      },
      { ...one([['rId1', 'pivotTable', '../pivotTables/pivotTable1.xml']]), name: 'Pivot' },
    ],
    parts: {
      'xl/_rels/workbook.xml.rels': relsXml([
        ['rId1', 'worksheet', 'worksheets/sheet1.xml'],
        ['rId2', 'worksheet', 'worksheets/sheet2.xml'],
        ['rId3', 'pivotCacheDefinition', 'pivotCache/pivotCacheDefinition1.xml'],
        ['rId4', 'slicerCache', 'slicerCaches/slicerCache1.xml'],
      ]),
      [CACHE]: cache('ref="A1:C5" sheet="Data"'),
      [TABLE]: pivot('B2:D6'),
      [SALES]:
        '<table id="7" name="Sales" displayName="Sales" ref="A8:B10"><tableColumns count="2"><tableColumn id="1" name="a"/><tableColumn id="2" name="b"/></tableColumns></table>',
      'xl/slicerCaches/slicerCache1.xml': `<slicerCacheDefinition xmlns:r="${REL_NS}"><extLst><ext><tableSlicerCache tableId="7" column="2"/></ext></extLst></slicerCacheDefinition>`,
    },
  });
  const onPivot =
    (change: Change): Change =>
    (open) =>
      change(open.select(1));

  it('follow their source and their own cells', async () => {
    const file = await after(book(), insertRows(3), rename(0, 'Raw'), onPivot(insertCols(0)));
    expect(file.losses).toEqual([]);
    // With another row in it, which it is to be computed with (`pivot-sources.test.ts`).
    const own = cache('ref="A1:C6" sheet="Raw"');
    expect(file.part(CACHE)).toBe(own.replace('Definition>', 'Definition refreshOnLoad="1">'));
    expect(file.part(TABLE)).toBe(pivot('C2:E6'));
  });

  it('are not taken apart', async () => {
    const open = await OpenXlsx.open(await xlsxFile(book()));
    expect(onPivot(insertRows(3))(open)).toBeTruthy();
    expect(await open.losses()).toEqual(['blocked', 'pivotMoved: 1 at Pivot!B2']);
  });

  it('go when all of their cells do', async () => {
    const file = await after(book(), onPivot(deleteRows(0, 6)));
    expect([file.part(TABLE), file.part(CACHE)]).toEqual([undefined, book().parts![CACHE]]);
  });

  it('keep the columns and the worksheets that slicers filter by', async () => {
    const open = await OpenXlsx.open(await xlsxFile(book()));
    expect(deleteCols(0)(open)).toBeTruthy();
    expect(await open.losses()).toEqual(['blocked', 'slicerMoved: 1 at Data!A8']);
    const other = await OpenXlsx.open(await xlsxFile(book()));
    expect(removeSheet(0)(other)).toBeTruthy();
    expect(await other.losses()).toEqual(['blocked', 'slicerMoved: 1 at Data']);
  });
});
