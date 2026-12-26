// SPDX-License-Identifier: MIT
/** Buttons, checkboxes and the other parts of forms: read from `.xlsx` files, left alone in them, and written into new ones. */
import { beforeAll, describe, expect, it } from 'vitest';
import { initCsvEngine, setCsvEngineForTesting } from '../../../../src/core/csv/engine';
import { exportWorkbook } from '../../../../src/core/interchange/xlsx/export';
import { importXlsx } from '../../../../src/core/interchange/xlsx/import';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { SheetObject } from '../../../../src/core/workbook/sheet/objects';
import { setObjects } from '../../../support/xlsx-drawings';
import { OpenXlsx, partsOf } from '../../../support/xlsx-edits';
import {
  exportBothWays,
  opened,
  readBook,
  rowsXml,
  type TestBook,
  TYPES,
  typesXml,
  xlsxFile,
} from '../../../support/xlsx-files';

beforeAll(async () => {
  await initCsvEngine();
  setCsvEngineForTesting('wasm');
});

const SHAPES = 'xl/drawings/vmlDrawing1.vml';
/** From 5 pixels into B2 to 10 pixels into D4. */
const PLACE = '1, 5, 1, 2, 3, 10, 3, 4';

interface TestControl {
  /** Attributes of the shape, and its label as the format has it. */
  shape?: string;
  label?: string;
  anchor?: string;
  /** What else is said of the control. */
  says?: string;
}

/** The shapes of these controls, each as `[ObjectType, …]`, numbered from 1025. */
const shapes = (own: ReadonlyArray<readonly [type: string, control?: TestControl]>): string =>
  '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" ' +
  'xmlns:x="urn:schemas-microsoft-com:office:excel">' +
  own
    .map(
      ([type, { shape = '', label = '', anchor = PLACE, says = '' } = {}], i) =>
        `<v:shape id="_x0000_s${1025 + i}" type="#_x0000_t201" ${shape}>` +
        (label === '' ? '' : `<v:textbox style='mso-direction-alt:auto'>${label}</v:textbox>`) +
        `<x:ClientData ObjectType="${type}"><x:SizeWithCells/><x:Anchor>\n ${anchor}</x:Anchor>${says}</x:ClientData></v:shape>`,
    )
    .join('') +
  '</xml>';

/** A worksheet of 6 by 5 cells with these shapes, and what `beside` its cells says of them. */
const book = (own: Parameters<typeof shapes>[0], beside = ''): TestBook => ({
  sheets: [
    {
      name: 'S',
      xml:
        rowsXml(Array.from({ length: 6 }, (_, r) => Array.from({ length: 5 }, () => `<c><v>${r}</v></c>`))) +
        `<legacyDrawing r:id="rId7"/>${beside}`,
      rels: [['rId7', 'vmlDrawing', '../drawings/vmlDrawing1.vml']],
    },
  ],
  parts: {
    [SHAPES]: shapes(own),
    [TYPES]: typesXml(1).replace(
      '<Default',
      '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/><Default',
    ),
  },
});

const OPTIONS: Parameters<typeof exportWorkbook>[1] = {
  ...{ font: 'Arial', values: false },
  look: () => ({ wrap: false, gridlines: true, font: null }),
};

const DIV = (words: string, look = ''): string =>
  `<div style='text-align:left'><font ${look}>${words}</font></div>`;

describe('the controls of an .xlsx file', () => {
  it('are shown where they are, with what they are and whether they are chosen', async () => {
    const own = await readBook(
      book(
        [
          ['Button', { label: DIV('Run', 'face="Calibri" size="220" color="#000000"') }],
          ['Checkbox', { label: DIV('Yes'), says: '<x:Checked>1</x:Checked>' }],
          ['Radio', { says: '<x:Checked>2</x:Checked>' }],
          ['Checkbox', { says: '<x:Checked>0</x:Checked>' }],
          ['GBox', { label: DIV('Kind') }],
          ['Spin'],
          ['Scroll', { label: DIV('not a label') }],
        ],
        '<controls><control shapeId="1026" r:id="rId8" name="Ask first"/></controls>',
      ),
    );
    expect(own.losses).toEqual([]);
    expect(own.first.objects[0]).toMatchObject({
      row: 1,
      col: 1,
      dx: 5,
      dy: 2,
      kind: 'rect',
      lockEdit: true,
    });
    expect(own.first.objects.map(({ name, text, control }) => [name, text, control])).toEqual([
      ['Button', 'Run', { type: 'button' }],
      ['Ask first', 'Yes', { type: 'checkbox', state: 'on' }],
      ['Option Button', undefined, { type: 'radio', state: 'mixed' }],
      ['Check Box', undefined, { type: 'checkbox' }],
      ['Group Box', 'Kind', { type: 'group' }],
      ['Spinner', undefined, { type: 'spinner' }],
      ['Scroll Bar', undefined, { type: 'scrollbar' }],
    ]);
  });

  it('have the look and the place of their label', async () => {
    const { first, losses } = await readBook(
      book([
        [
          'Button',
          {
            // Lines as a web page has them, which no element ends.
            label: `<div style='text-align:center'><font face="Arial" size="180" color="#ff0000"><b>Go\n   <u>now</u><br>\n and &amp; then</b></font></div>`,
            says: '<x:TextHAlign>Center</x:TextHAlign><x:TextVAlign>Center</x:TextVAlign>',
          },
        ],
        [
          'Checkbox',
          {
            shape: 'filled="f" stroked="f"',
            label: `${DIV('One', 'color="#000000"')}${DIV('Two')}`,
            says: '<x:TextHAlign>Right</x:TextHAlign><x:TextVAlign>Bottom</x:TextVAlign>',
          },
        ],
        ['Checkbox', { shape: 'fillcolor="#00FF00 [11]"' }],
      ]),
    );
    expect(losses).toEqual([]);
    expect(first.objects[0]).toMatchObject({
      ...{ text: 'Go now\nand & then', fontFamily: 'Arial', fontSize: 9, textColor: '#ff0000' },
      ...{ bold: true, underline: true, align: 'center', valign: 'middle', fill: '#f0f0f0' },
    });
    expect(first.objects[1]).toMatchObject({
      text: 'One\nTwo',
      align: 'right',
      valign: 'bottom',
      fill: 'none',
    });
    // The color of text without a color is that of the theme.
    expect(first.objects[1].textColor).toBeUndefined();
    expect(first.objects[2]).toMatchObject({ align: 'left', valign: 'top', fill: '#00ff00' });
  });

  it('are left out of print, or out of sight, where the file says so', async () => {
    const { first } = await readBook(
      book([
        ['Button', { says: '<x:PrintObject>False</x:PrintObject>' }],
        ['Button', { says: '<x:PrintObject/>', shape: 'style="position:absolute;visibility:hidden"' }],
      ]),
    );
    expect(first.objects.map(({ control, hidden }) => [control, hidden])).toEqual([
      [{ type: 'button', unprinted: true }, undefined],
      [{ type: 'button' }, true],
    ]);
  });

  it('show the choices of a list, and the one chosen in a drop-down list', async () => {
    const list = (type: string, says: string): readonly [string, TestControl] => [
      type,
      { says: `<x:FmlaRange>$B$2:$B$4</x:FmlaRange>${says}` },
    ];
    const { first } = await readBook(
      book([
        list('List', '<x:Val>1</x:Val>'),
        list('Drop', '<x:Sel>2</x:Sel>'),
        list('Drop', '<x:Sel>0</x:Sel>'),
      ]),
    );
    expect(first.objects.map(({ text }) => text)).toEqual(['2\n3', '2', undefined]);
  });

  it('are on a worksheet as large as a new one when it has no cell', async () => {
    const own = book([['Button']]);
    const [sheet] = own.sheets;
    const { first } = await readBook({
      ...own,
      sheets: [{ ...sheet, xml: sheet.xml.replace(/<row.*<\/row>/s, '') }],
    });
    expect([first.rowCount, first.columnCount, first.objects.length]).toEqual([100, 26, 1]);
  });

  it('stop at the edge of the cell they end in', async () => {
    const { first } = await readBook(book([['Checkbox', { anchor: '1, 9000, 1, 9000, 2, 10, 2, 9000' }]]));
    const [{ row, col, width, height }] = first.objects;
    expect([row, col, width]).toEqual([1, 1, 10]);
    expect(height).toBeLessThan(40);
  });

  it('are said to be left out when they are not shown, but for the arrows of a filter and those without a size', async () => {
    const named = (id: number): string =>
      `<control shapeId="${id}" r:id="rId${id}"><controlPr><anchor><from><col>2</col><row>3</row></from></anchor></controlPr></control>`;
    const { first, losses } = await readBook(
      book(
        [
          ['Drop', { says: '<x:UIObj/>' }],
          ['Button', { anchor: '1, 5, 1, 2, 3, 10, 1, 2' }],
          ['Pict'],
          ['Edit'],
          ['Button', { anchor: 'somewhere' }],
        ],
        `<controls>${named(1026)}${named(1027)}</controls>`,
      ),
    );
    expect(first.objects).toEqual([]);
    // The picture of another application's control, the field of a dialog, and the button that is nowhere.
    expect(losses).toEqual(['control: 3 at S']);
  });
});

describe('the controls of an .xlsx file that is edited', () => {
  const own = (): Promise<Uint8Array> =>
    xlsxFile(
      book([
        ['Button', { label: DIV('Run') }],
        ['Checkbox', { says: '<x:Checked>1</x:Checked>' }],
      ]),
    );

  it('stay as they are, and move with their cells', async () => {
    const file = await OpenXlsx.open(await own());
    const before = file.doc.objects.length;
    file.type({ A1: 'x' });
    expect(await file.losses()).toEqual([]);
    const saved = await file.save();
    expect(saved.changed()).toEqual(['xl/worksheets/sheet1.xml']);
    expect((await saved.back()).first.objects).toHaveLength(before);

    file.state.insertRows(file.tab, 0, 2);
    expect(await file.losses()).toEqual([]);
    const moved = (await (await file.save()).back()).first.objects;
    expect(moved.map(({ row, control }) => [row, control?.type])).toEqual([
      [3, 'button'],
      [3, 'checkbox'],
    ]);
  });

  it('stay out of the drawing of the shapes beside them', async () => {
    const file = await OpenXlsx.open(await own());
    const shape: SheetObject = {
      ...{ id: 'new', name: 'Box', kind: 'rect', row: 0, col: 0, dx: 0, dy: 0, width: 40, height: 20 },
      ...{ fill: '#ffffff', stroke: '#000000', text: 'added' },
    };
    setObjects(file, (objects) => [...objects, shape]);
    expect(await file.losses()).toEqual([]);
    const saved = await file.save();
    const drawing = Object.keys(partsOf(saved.bytes)).filter((path) => /drawings\/drawing/.test(path));
    expect(drawing).toHaveLength(1);
    expect(saved.part(drawing[0]).match(/<xdr:sp\b/g)).toHaveLength(1);
    const back = (await saved.back()).first.objects;
    expect(back.map(({ text, control }) => [text, control?.type])).toEqual([
      ['added', undefined],
      ['Run', 'button'],
      [undefined, 'checkbox'],
    ]);
  });

  it('are not changed in the file, which is said; a lock is not', async () => {
    const file = await OpenXlsx.open(await own());
    setObjects(file, ([button, checkbox]) => [{ ...button, lockEdit: undefined }, checkbox]);
    expect(await file.losses()).toEqual([]);
    setObjects(file, ([button]) => [{ ...button, row: 4 }]);
    // The button that moved, and the checkbox that went.
    expect(await file.losses()).toEqual(['object: 2 at S!B2']);
    expect((await file.save()).changed()).toEqual([]);
  });
});

describe('the controls of a new .xlsx file', () => {
  it('are written as controls, and read back', async () => {
    const doc = RsfDocument.empty('new.rsf', 12, 6);
    const base = { kind: 'rect', dx: 3, dy: 2, width: 120, height: 24, lockEdit: true } as const;
    const label = {
      fill: 'none',
      stroke: 'none',
      textInsets: [3, 1, 2, 1] as [number, number, number, number],
    };
    const objects: SheetObject[] = [
      {
        ...base,
        ...{ id: 'a', name: 'Button', row: 1, col: 1, control: { type: 'button', unprinted: true } },
        ...{ fill: '#f0f0f0', stroke: '#8c8c8c', textInsets: [3, 1, 2, 1], text: 'Run <all>\n& more' },
        ...{
          fontFamily: 'Arial',
          fontSize: 10,
          bold: true,
          textColor: '#aa0000',
          align: 'center',
          valign: 'middle',
        },
      },
      {
        ...{ ...base, ...label, id: 'b', name: 'Check Box', row: 3, col: 1 },
        ...{ control: { type: 'checkbox', state: 'on' }, text: 'Yes', align: 'left', valign: 'middle' },
      },
      {
        ...{ ...base, ...label, id: 'c', name: 'Option Button', row: 5, col: 1, hidden: true },
        ...{ control: { type: 'radio', state: 'mixed' }, text: 'No', align: 'right', valign: 'top' },
      },
      {
        ...{ ...base, ...label, id: 'd', name: 'Group Box', row: 7, col: 1 },
        ...{ control: { type: 'group' }, stroke: '#8c8c8c', text: 'Kind', align: 'left', valign: 'top' },
      },
    ];
    doc.setObjectsOn(undefined, objects);
    doc.setCell(0, 0, 'x');
    doc.setCommentOn(undefined, 0, 0, 'A comment beside them');
    const { bytes, losses } = (await exportBothWays(() => exportWorkbook(doc, OPTIONS)))!;
    expect(losses).toEqual([]);
    const parts = partsOf(bytes);
    const vml = parts[Object.keys(parts).find((path) => path.endsWith('.vml'))!];
    expect(vml.match(/ObjectType="\w+"/g)).toEqual(
      ['Note', 'Button', 'Checkbox', 'Radio', 'GBox'].map((type) => `ObjectType="${type}"`),
    );
    expect(Object.keys(parts).filter((path) => /drawings\/drawing/.test(path))).toEqual([]);
    const back = opened(await importXlsx(bytes, 'back.rsf', 'ja'));
    expect(back.losses).toEqual([]);
    expect(back.first.objects.map((own, i) => ({ ...own, id: objects[i].id }))).toEqual(objects);
    expect(back.first.getComment(0, 0)).toBe('A comment beside them');
  });

  it('have no choices in a list, which is said', async () => {
    const doc = RsfDocument.empty('new.rsf', 12, 6);
    const base = { kind: 'rect', row: 1, col: 1, dx: 0, dy: 0, width: 80, height: 40 } as const;
    doc.setObjectsOn(undefined, [
      { ...base, id: 'a', name: 'Any', control: { type: 'list' } },
      { ...base, id: 'b', name: 'One', row: 4, control: { type: 'dropdown' }, text: 'b' },
    ]);
    const { bytes, losses } = (await exportBothWays(() => exportWorkbook(doc, OPTIONS)))!;
    expect(losses).toMatchObject([{ kind: 'controlChoices', count: 1, cell: 'B5' }]);
    const back = opened(await importXlsx(bytes, 'back.rsf', 'ja'));
    expect(back.first.objects.map(({ text, control }) => [text, control])).toEqual([
      [undefined, { type: 'list' }],
      [undefined, { type: 'dropdown' }],
    ]);
  });
});
