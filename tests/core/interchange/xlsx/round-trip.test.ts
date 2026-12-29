// SPDX-License-Identifier: MIT
/** A workbook written to `.xlsx` and read back, with everything the format can hold. */
import { beforeAll, describe, expect, it } from 'vitest';
import { initCsvEngine, setCsvEngineForTesting } from '../../../../src/core/csv/engine';
import {
  exportWorkbook,
  type XlsxExport,
  type XlsxExportOptions,
} from '../../../../src/core/interchange/xlsx/export';
import { descendants, parseXml, type XmlNode } from '../../../../src/core/interchange/xlsx/xml';
import { ZipArchive } from '../../../../src/core/interchange/xlsx/zip';
import type { CellStyle } from '../../../../src/core/workbook/cell/style';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { SheetObject } from '../../../../src/core/workbook/sheet/objects';
import { Worksheet } from '../../../../src/core/workbook/worksheet';
import { FINER_LOOKS } from '../../../support/finer-looks';
import { exportBothWays, importBothWays, opened, type ReadBook } from '../../../support/xlsx-files';

beforeAll(async () => {
  await initCsvEngine();
  setCsvEngineForTesting('wasm');
});

/** The start of an 8 × 8 PNG: enough for its type and size. */
const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 8, 0, 0, 0, 8,
  8, 2, 0, 0, 0,
]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>');

function write(doc: RsfDocument, options: Partial<XlsxExportOptions> = {}): Promise<XlsxExport | null> {
  return exportBothWays(() =>
    exportWorkbook(doc, {
      font: 'BIZ UDGothic',
      values: false,
      toPng: () => Promise.resolve(PNG),
      look: (sheet) => ({
        wrap: sheet.displayWrap ?? false,
        gridlines: sheet.displayLook?.gridlines ?? true,
        zeros: !sheet.displayLook.hidesZeros,
        zoom: sheet.displayZoom,
        font: null,
        colWidths: sheet.displayColWidths,
        freeze: sheet.view.freeze,
      }),
      ...options,
    }),
  );
}

interface Trip {
  back: ReadBook;
  /** What the export reported, as `kind: count at place`. */
  losses: string[];
  /** One part of the file as a tree. */
  part(path: string): XmlNode;
  has(path: string): boolean;
}

async function trip(doc: RsfDocument, options: Partial<XlsxExportOptions> = {}): Promise<Trip> {
  const made = (await write(doc, options))!;
  const archive = ZipArchive.open(made.bytes)!;
  return {
    back: opened(await importBothWays(made.bytes, 'back.rsf', doc.displayLanguage)),
    losses: made.losses.map(
      ({ kind, count, sheet, cell }) => `${kind}: ${count} at ${sheet}${cell === null ? '' : `!${cell}`}`,
    ),
    has: (path) => archive.has(path),
    part: (path) => {
      const read = archive.read(path);
      const tree = read.ok ? parseXml(new TextDecoder().decode(read.bytes)) : null;
      expect(tree, path).not.toBeNull();
      return tree!;
    },
  };
}

const book = (rows: string[][], ...more: Array<{ name: string; rows: string[][] }>): RsfDocument =>
  RsfDocument.fromSheetValues(
    'book.rsf',
    [{ name: 'Data', rows }, ...more].map((s) => ({
      ...s,
      columnCount: Math.max(...s.rows.map((r) => r.length)),
    })),
    'ja',
  );

/** Every cell's input and shown text. */
const contents = (doc: RsfDocument): unknown =>
  doc.sheets.map((sheet) =>
    Array.from({ length: sheet.rowCount }, (_, r) =>
      Array.from({ length: sheet.columnCount }, (_, c) => [
        sheet.getValue(r, c),
        doc.getSheetDisplayValue(sheet.id, r, c),
      ]),
    ),
  );

describe('values and formulas', () => {
  it('come back as they were', async () => {
    const doc = book(
      [
        ['りんご', '10', '120.5', '=B1*C1', '=\'明細 2\'!A1&" <&>"'],
        ['="00123"', '=TRUE', '=#N/A', '=1/0', '=IF(B1>5,"多い","少ない")'],
        [' space ', 'two\nlines', '-0.1', '=SUM(B:B)', '=COUNTIF($A$1:$A$3,"りんご")'],
        ['=10%+2^3', '2026-01-05', '1e3', '１２', "'quoted"],
      ],
      { name: '明細 2', rows: [['X & Y']] },
    );
    const { back, losses } = await trip(doc);
    expect(back.losses).toEqual([]);
    expect(losses).toEqual([]);
    const [before, after] = [contents(doc), contents(back.doc)] as string[][][][][];
    // A number typed another way is the same number.
    before[0][3][2] = ['1000', '1000'];
    expect(after[0].map((row) => row.map(([, shown]) => shown))).toEqual(
      before[0].map((row) => row.map(([, shown]) => shown)),
    );
    expect(after[0].map((row) => row[3][0])).toEqual(before[0].map((row) => row[3][0]));
    expect(after[0][1][0][0]).toBe('="00123"');
    expect(after[1]).toEqual(before[1]);
  });

  it('writes the values of formulas that would connect to a server, filled down or not', async () => {
    const doc = book(
      Array.from({ length: 4 }, (_, r) => [`${r}`, `=WEBSERVICE("https://example.com/?"&A${r + 1})`]),
    );
    const { back, losses, part } = await trip(doc);
    expect(descendants(part('xl/worksheets/sheet1.xml'), 'f')).toEqual([]);
    expect([back.input('B1'), back.input('B4')]).toEqual(['=#NAME?', '=#NAME?']);
    expect(losses).toEqual(['formula: 4 at Data!B1']);
  });

  it('keeps an array formula with the range it fills', async () => {
    const doc = book([
      ['c', '=SORT(A1:A3)', '=IFERROR(A1,"-")'],
      ['a', '', ''],
      ['b', '', ''],
    ]);
    const { back, part, has } = await trip(doc);
    expect(back.input('B1')).toBe('=SORT(A1:A3)');
    expect([back.input('B2'), back.shown('B2'), back.shown('B3')]).toEqual(['', 'b', 'c']);
    const formulas = descendants(part('xl/worksheets/sheet1.xml'), 'f');
    expect(formulas.map((f) => [f.text, f.attrs.t, f.attrs.ref])).toEqual([
      ['_xlfn._xlws.SORT(A1:A3)', 'array', 'B1:B3'],
      // One that gives a single value is an ordinary formula.
      ['IFERROR(A1,"-")', undefined, undefined],
    ]);
    expect(has('xl/metadata.xml')).toBe(true);
  });

  it('writes a formula the format cannot hold as its value, and says where', async () => {
    const doc = book([
      ['2', '=COUNTIF(SORT(A1:A1),2)'],
      ['3', '=SUM('],
    ]);
    const { back, losses, has } = await trip(doc);
    expect(losses).toEqual(['formula: 2 at Data!B1']);
    expect(back.input('B1')).toBe(doc.getDisplayValue(0, 1));
    expect(has('xl/metadata.xml')).toBe(false);
  });

  it('writes results in place of formulas when asked', async () => {
    const doc = book([
      ['2', '=A1*3', '="007"', '=SORT(A1:A2)'],
      ['1', '', '', ''],
    ]);
    const { back, losses, part } = await trip(doc, { values: true });
    expect(['B1', 'C1', 'D1', 'D2'].map(back.input)).toEqual(['6', '="007"', '1', '2']);
    expect(losses).toEqual([]);
    expect(descendants(part('xl/worksheets/sheet1.xml'), 'f')).toEqual([]);
  });

  it('leaves the result of a function it does not have to the application that has it', async () => {
    const { back, part } = await trip(book([['2', '=EASTERSUNDAY(A1)']]));
    const [cell] = descendants(part('xl/worksheets/sheet1.xml'), 'c').slice(-1);
    expect(cell.children.map((c) => c.name)).toEqual(['f']);
    expect(back.input('B1')).toBe('=EASTERSUNDAY(A1)');
  });

  it('cuts text longer than a cell holds, and says so', async () => {
    const doc = book([['x'.repeat(40_000), 'ok']]);
    const { back, losses } = await trip(doc);
    expect(back.input('A1')).toHaveLength(32_767);
    expect(losses).toEqual(['longText: 1 at Data!A1']);
  });
});

describe('merged cells', () => {
  it('come back with the look of the first cell and the edges of the last ones', async () => {
    const doc = book([
      ['Title', '', ''],
      ['a', '1', '2'],
      ['', '3', '4'],
    ]);
    const merges = [
      { top: 0, left: 0, bottom: 0, right: 2 },
      { top: 1, left: 0, bottom: 2, right: 0 },
    ];
    doc.setMergesOn(undefined, merges);
    doc.setCellStyleOn(undefined, 0, 0, { bold: true, horizontalAlign: 'center' });
    doc.setCellStyleOn(undefined, 0, 2, { borderRight: '#c00000' });
    const { back, losses, part } = await trip(doc);
    expect([losses, back.losses]).toEqual([[], []]);
    const [list] = descendants(part('xl/worksheets/sheet1.xml'), 'mergeCells');
    expect(list.attrs.count).toBe('2');
    expect(list.children.map(({ attrs }) => attrs.ref)).toEqual(['A1:C1', 'A2:A3']);
    expect(back.first.merges).toEqual(merges);
    expect(back.first.getStyle(0, 0)).toMatchObject({ bold: true, horizontalAlign: 'center' });
    expect(back.first.getStyle(0, 2)?.borderRight).toBe('#c00000');
    // Where the text of a tall one sits is the app's own, before and after.
    expect(back.first.getStyle(1, 0)?.verticalAlign ?? 'middle').toBe('middle');
  });
});

describe('looks', () => {
  const number = { kind: 'number', decimals: 0, thousands: false } as const;
  const STYLES: CellStyle[] = [
    { bold: true, italic: true, underline: true, textColor: '#c00000', backgroundColor: '#ffff00' },
    { fontFamily: 'Meiryo', fontSize: 14, horizontalAlign: 'right', verticalAlign: 'top' },
    { borderTop: '#000000', borderLeft: '#00ff00', borderLeftStyle: 'dashed', borderBottom: '#0000ff' },
    {
      borderRight: '#000000',
      borderRightWidth: 'thick',
      borderBottom: '#ff0000',
      borderBottomStyle: 'dotted',
    },
    { numberFormat: { ...number, decimals: 2, thousands: true } },
    { numberFormat: { kind: 'percent', decimals: 1, thousands: false } },
    { numberFormat: { kind: 'currency', decimals: 0, thousands: true, currencySymbol: '¥' } },
    { numberFormat: { ...number, dateFormat: 'yyyy-mm-dd hh:mm' } },
  ];

  it('of cells come back as they were', async () => {
    const doc = book([STYLES.map((_, i) => String(i + 0.5)), STYLES.map(() => '')]);
    const sheet = doc.sheets[0];
    STYLES.forEach((style, c) => {
      sheet.setStyle(0, c, style);
      sheet.setStyle(1, c, style);
    });
    const { back } = await trip(doc);
    STYLES.forEach((style, c) => {
      expect(back.first.getStyle(0, c), `column ${c}`).toEqual(style);
      expect(back.first.getStyle(1, c), `blank, column ${c}`).toEqual(style);
    });
    expect(back.font).toBe('BIZ UDGothic');
    expect(contents(back.doc)).toEqual(contents(doc));
  });

  it('of the parts of a text come back', async () => {
    const runs = [{ text: '赤', textColor: '#ff0000', bold: true }, { text: 'い花' }];
    const doc = book([['赤い花', '赤い花']]);
    doc.sheets[0].setStyle(0, 0, { runs });
    doc.sheets[0].setStyle(0, 1, { runs, italic: true });
    const { back } = await trip(doc);
    expect(back.first.getStyle(0, 0)).toEqual({ runs });
    expect(back.first.getStyle(0, 1)).toMatchObject({ italic: true });
  });

  it('turns a date typed as text into a date, where its format shows it as one', async () => {
    const doc = book([['2026-12-22', '2026-12-22', 'soon']]);
    const style: CellStyle = { numberFormat: { ...number, dateFormat: 'yyyy/m/d' } };
    doc.sheets[0].setStyle(0, 0, style);
    doc.sheets[0].setStyle(0, 2, style);
    const { back } = await trip(doc);
    expect(['A1', 'B1', 'C1'].map(back.input)).toEqual(['46378', '2026-12-22', 'soon']);
    expect(back.shown('A1')).toBe('2026/12/22');
  });

  it('of the worksheet come back', async () => {
    const doc = book([
      ['1', '2', '3'],
      ['4', '5', '6'],
    ]);
    const [sheet] = doc.sheets;
    sheet.displayColWidths = [200, 60, 104];
    sheet.rowHeights = new Map([[1, 48]]);
    sheet.view.freeze = { rows: 1, cols: 0 };
    sheet.displayZoom = 75;
    sheet.displayLook = { gridlines: false, hidesZeros: true };
    sheet.tabColor = '#00b050';
    sheet.printArea = { top: 0, left: 0, bottom: 1, right: 1 };
    sheet.locked = true;
    sheet.setComment(0, 1, '確認\nしてください');
    const { back } = await trip(doc);
    const { first } = back;
    expect(first.displayColWidths).toEqual([200, 60, 104]);
    expect([...first.rowHeights]).toEqual([[1, 48]]);
    expect(first.view.freeze).toEqual({ rows: 1, cols: 0 });
    expect(first.displayZoom).toBe(75);
    expect(first.displayLook).toEqual({ gridlines: false, hidesZeros: true });
    expect(first.tabColor).toBe('#00b050');
    expect(first.printArea).toEqual(sheet.printArea);
    expect(first.locked).toBe(true);
    expect(first.collectComments()).toEqual([[0, 1, '確認\nしてください']]);
  });
});

describe('rules, filters and objects', () => {
  const rows = [
    ['品名', '数量'],
    ['りんご', '10'],
    ['みかん', '-3'],
    ['ぶどう', '25'],
  ];

  it('of conditional formatting and data validation come back in their order', async () => {
    const doc = book(rows);
    const [sheet] = doc.sheets;
    const style = { textColor: '#ff0000', backgroundColor: '#ffdddd' };
    const area = { top: 1, left: 1, bottom: 3, right: 1 };
    sheet.conditionalFormats = [
      {
        ...area,
        stop: true,
        rule: { kind: 'compare', numbersOnly: true, operator: 'lessThan', value1: '0', style },
      },
      {
        ...area,
        stop: true,
        rule: { kind: 'compare', numbersOnly: true, operator: 'between', value1: '1', value2: '10', style },
      },
      {
        ...area,
        left: 0,
        right: 0,
        stop: true,
        rule: { kind: 'text', operator: 'contains', text: 'ん', style },
      },
      {
        ...area,
        left: 0,
        right: 0,
        stop: true,
        rule: { kind: 'repeat', which: 'duplicate', style: { backgroundColor: '#ffeb9c' } },
      },
      {
        ...area,

        rule: {
          kind: 'colorScale',
          stops: [
            { type: 'min', color: '#ffffff' },
            { type: 'max', color: '#63be7b' },
          ],
        },
      },
    ];
    sheet.validations = [
      { ...area, rule: { kind: 'integer', operator: 'greaterThanOrEqual', value1: '-5' } },
      {
        ...area,
        left: 0,
        right: 0,
        rule: { kind: 'list', values: ['りんご', 'みかん', 'ぶどう'] },
        required: true,
      },
      { ...area, bottom: 1, rule: { kind: 'textLength', operator: 'lessThanOrEqual', value1: '4' } },
    ];
    const { back, losses } = await trip(doc);
    expect(losses).toEqual([]);
    expect(back.first.conditionalFormats).toEqual(sheet.conditionalFormats);
    // Rules that never meet may trade places; the last one still wins where they do.
    expect(back.first.validations.map((v) => v.rule)).toEqual(
      expect.arrayContaining(sheet.validations.map((v) => v.rule)),
    );
    expect(back.losses).toEqual([]);
  });

  it('of a filter hide the same rows', async () => {
    const doc = book(rows);
    const range = { top: 0, left: 0, bottom: 3, right: 1, headerRow: true };
    doc.sheets[0].filter = {
      ...range,
      columns: [
        { col: 1, join: 'and', conditions: [{ kind: 'number', op: 'numGreater', value: 0 }], values: null },
      ],
    };
    const { back, part } = await trip(doc);
    expect(back.first.filter).toMatchObject({
      ...range,
      columns: [{ col: 1, conditions: [{ kind: 'number', op: 'numGreater', value: 0 }] }],
    });
    const hidden = descendants(part('xl/worksheets/sheet1.xml'), 'row').filter((r) => r.attrs.hidden);
    expect(hidden.map((r) => r.attrs.r)).toEqual(['3']);
  });

  it('come back as objects of the same kind, place and look', async () => {
    const doc = book(rows);
    const [sheet] = doc.sheets;
    const image = doc.images.add({ type: 'image/png', bytes: PNG });
    const drawing = doc.images.add({ type: 'image/svg+xml', bytes: SVG });
    const place = { row: 5, dx: 4, dy: 6, width: 90, height: 60 };
    const line = { stroke: '#c00000', strokeWidth: 2 };
    sheet.objects = [
      { id: 'a', name: '四角', kind: 'rect', col: 0, ...place, ...line, fill: '#ddebf7', rotation: 30 },
      { id: 'b', name: '矢印', kind: 'arrow', col: 1, ...place, ...line, flipV: true },
      {
        id: 'c',
        name: '画像',
        kind: 'image',
        col: 2,
        ...place,
        image,
        crop: { top: 10, right: 0, bottom: 0, left: 5 },
      },
      { id: 'd', name: '絵', kind: 'image', col: 3, ...place, image: drawing },
      { id: 'e', name: '左', kind: 'ellipse', col: 4, ...place, ...line, fill: '#ffffff', group: 'g1' },
      { id: 'f', name: '右', kind: 'text', col: 5, ...place, text: '文字', group: 'g1' },
      {
        id: 'g',
        name: 'グラフ',
        kind: 'chart',
        col: 6,
        ...place,
        width: 300,
        height: 200,
        chart: {
          type: 'line',
          source: { sheetId: sheet.id, top: 0, left: 0, bottom: 3, right: 1 },
          title: '数量',
          yTitle: '個',
        },
      },
    ];
    const { back, losses } = await trip(doc);
    expect(losses).toEqual([]);
    expect(back.losses).toEqual([]);
    const { objects } = back.first;
    expect(objects.map((o) => [o.kind, o.name, o.row, o.col, o.dx, o.dy, o.width, o.height])).toEqual(
      sheet.objects.map((o) => [o.kind, o.name, o.row, o.col, o.dx, o.dy, o.width, o.height]),
    );
    expect(objects[0]).toMatchObject({ ...line, fill: '#ddebf7', rotation: 30 });
    expect(objects[1]).toMatchObject({ ...line, flipV: true });
    expect(objects[2].crop).toEqual({ top: 10, right: 0, bottom: 0, left: 5 });
    expect(back.doc.images.get(objects[3].image!)).toEqual({ type: 'image/svg+xml', bytes: SVG });
    expect(objects[4].group).toBe(objects[5].group);
    expect(objects[5].text).toBe('文字');
    expect(objects[6].chart).toEqual(sheet.objects[6].chart);
  });

  it('come back with their figures, lines, fills and texts', async () => {
    const doc = book(rows);
    const [sheet] = doc.sheets;
    const stops = [
      { at: 0, color: '#ff0000' },
      { at: 1, color: '#0000ff' },
    ];
    const own: Array<Partial<SheetObject>> = [
      { shape: 'wedgeRoundRectCallout', handles: [-20_000, 70_000, 10_000], flipH: true },
      { outline: [{ d: 'M0 0.123456L1 0.25C1 0.5 0.5 1 0 1Z', fill: 'darken' }], flipV: true },
      { fill: '#ff0000', fillGradient: { angle: 45, stops }, dash: 'dash' },
      { kind: 'ellipse', fill: '#ff0000', fillGradient: { center: { x: 0.5, y: 0.25 }, stops } },
      { kind: 'arrow', shape: 'bentConnector3', handles: [25_000], startHead: 'oval', endHead: 'none' },
      { kind: 'arrow', dash: 'dot', startHead: 'diamond', endHead: 'open' },
      { kind: 'line', shape: 'curvedConnector2', flipV: true },
      { text: 'down', fontFamily: 'Yu Gothic', underline: true, strike: true, textDirection: 'vertical' },
      {
        ...{ text: 'one two\nthree', bold: true, noWrap: true, textInsets: [0, 1, 2, 30.5] },
        runs: [
          { text: 'one ' },
          { text: 'two\n', bold: false, script: 'sub', textColor: '#ff0000' },
          { text: 'three', fontFamily: 'Georgia' },
        ],
      },
    ];
    sheet.objects = own.map((look, i) => ({
      ...{
        id: `o${i}`,
        name: `Shape ${i}`,
        kind: 'rect',
        row: i,
        col: 0,
        dx: 0,
        dy: 0,
        width: 90,
        height: 60,
      },
      ...{ stroke: '#404040', strokeWidth: 1 },
      ...look,
    }));
    const { back, losses } = await trip(doc);
    expect(losses).toEqual([]);
    expect(back.losses).toEqual([]);
    expect(back.first.objects).toHaveLength(own.length);
    back.first.objects.forEach((object, i) => expect(object).toMatchObject(own[i]));
  });

  it('leaves out a picture that cannot be drawn, and says so', async () => {
    const doc = book(rows);
    const image = doc.images.add({ type: 'image/svg+xml', bytes: SVG });
    doc.sheets[0].objects = [
      { id: 'a', name: '絵', kind: 'image', row: 1, col: 2, dx: 0, dy: 0, width: 9, height: 9, image },
    ];
    const { losses, has } = await trip(doc, { toPng: () => Promise.resolve(null) });
    expect(losses).toEqual(['picture: 1 at Data!C2']);
    expect(has('xl/drawings/drawing1.xml')).toBe(false);
  });
});

describe('the workbook', () => {
  it('writes a text worksheet line by line and opens on the active one', async () => {
    const doc = book([['1']]);
    doc.insertSheetAt(1, Worksheet.markdown('md', 'Notes', '# 見出し\n\n=A1\n007'));
    doc.setActiveSheetId('md');
    const { back, losses, part } = await trip(doc);
    const notes = back.doc.sheets[1];
    expect([0, 1, 2, 3].map((r) => back.doc.getSheetDisplayValue(notes.id, r, 0))).toEqual([
      '# 見出し',
      '',
      '=A1',
      '007',
    ]);
    expect(back.doc.activeSheetId).toBe(notes.id);
    expect(descendants(part('xl/workbook.xml'), 'workbookView')[0].attrs.activeTab).toBe('1');
    expect(losses).toEqual(['textSheet: 1 at Notes']);
  });

  it('stops when told to, and gives the same bytes every time', async () => {
    const doc = book(Array.from({ length: 9000 }, (_, i) => [String(i)]));
    expect(await write(doc, { shouldStop: () => true })).toBeNull();
    const progress: number[] = [];
    const first = (await write(doc, { onProgress: (done) => progress.push(done) }))!;
    const second = (await write(doc))!;
    expect(progress.length).toBeGreaterThan(0);
    expect(Buffer.from(first.bytes).equals(Buffer.from(second.bytes))).toBe(true);
  });

  it('leaves the document as it was', async () => {
    const doc = book([['1', '=A1+1']]);
    const before = JSON.stringify(contents(doc));
    const { isDirty } = doc;
    await write(doc);
    expect(JSON.stringify(contents(doc))).toBe(before);
    expect(doc.isDirty).toBe(isDirty);
  });
});

describe('finer looks', () => {
  it('come back as they were, of cells and of parts of a text', async () => {
    const styles: CellStyle[] = [
      ...FINER_LOOKS,
      {
        strike: true,
        script: 'super',
        runs: [
          { text: 'a', strike: false, script: 'baseline' },
          { text: 'b', underline: true, doubleUnderline: true, script: 'sub' },
          { text: 'c' },
        ],
      },
    ];
    const doc = book([styles.map((_, i) => (i === styles.length - 1 ? 'abc' : `text ${i}`))]);
    styles.forEach((style, col) => doc.sheets[0].setStyle(0, col, style));
    const { back, losses } = await trip(doc);
    expect([losses, back.losses]).toEqual([[], []]);
    expect(styles.map((_, col) => back.first.getStyle(0, col))).toEqual(
      styles.map((style) => (style.verticalAlign ? style : expect.objectContaining(style))),
    );
  });

  it('gives rows the height that wrapped and turned text needs, on a sheet that wraps nothing', async () => {
    const long = 'a text much longer than its column is wide';
    const doc = book([[long], [long], [long], ['x']]);
    doc.sheets[0].setStyle(1, 0, { wrap: true });
    doc.sheets[0].setStyle(2, 0, { rotation: 90 });
    const { part } = await trip(doc);
    const heights = descendants(part('xl/worksheets/sheet1.xml'), 'row').map((row) => row.attrs.ht);
    expect(heights[0]).toBeUndefined();
    expect(Number(heights[1])).toBeGreaterThan(30);
    expect(Number(heights[2])).toBeGreaterThan(Number(heights[1]));
    expect(heights[3]).toBeUndefined();
  });
});
