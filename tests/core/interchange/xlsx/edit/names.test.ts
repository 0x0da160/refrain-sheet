// SPDX-License-Identifier: MIT
/** Defined names that are added, changed and deleted, saved back into an `.xlsx` file. */
import { describe, expect, it } from 'vitest';
import { addName, changeName, deleteName } from '../../../../../src/app/state/names';
import type { WorkbookName } from '../../../../../src/core/workbook/names';
import {
  axes,
  bars,
  CELLS,
  chartFrame,
  chartPart,
  DRAWING,
  DRAWING_RELS,
  drawingXml,
  series,
} from '../../../../support/xlsx-drawings';
import { OpenXlsx } from '../../../../support/xlsx-edits';
import { relsXml, rowsXml, type TestBook, TYPES, typesXml, xlsxFile } from '../../../../support/xlsx-files';

const BOOK = 'xl/workbook.xml';
const SHEET = 'xl/worksheets/sheet1.xml';
const n = (value: number): string => `<c><v>${value}</v></c>`;
const f = (formula: string, value: number): string => `<c><f>${formula}</f><v>${value}</v></c>`;

const NAMES =
  '<definedNames>' +
  '<definedName name="_xlnm.Print_Area" localSheetId="0">Data!$A$1:$C$3</definedName>' +
  '<definedName name="Amounts" comment="All" xr:uid="{1}">Data!$A$1:$A$3</definedName>' +
  '<definedName name="Elsewhere">[1]Data!$A$1</definedName>' +
  '<definedName name="Own" localSheetId="1">Other!$A$1</definedName>' +
  '<definedName name="Rate">  2</definedName>' +
  '</definedNames>';
const FILE: TestBook = {
  sheets: [
    {
      name: 'Data',
      xml: rowsXml([[n(1), f('SUM(Amounts)', 6), f('Rate*SUM(Amounts)', 12)], [n(2)], [n(3)]]),
    },
    { name: 'Other', xml: rowsXml([[n(7), f('Own+Rate', 9)]]) },
  ],
  after: NAMES,
  parts: { [TYPES]: typesXml(2) },
};
const open = async (book: TestBook = FILE): Promise<OpenXlsx> => OpenXlsx.open(await xlsxFile(book));

const named = ({ doc }: OpenXlsx, name: string): WorkbookName =>
  doc.names.list.find((own) => own.name === name)!;
const add = (book: OpenXlsx, name: string, formula: string, sheet?: number): boolean =>
  addName(book.state, book.tab, book.doc, {
    name,
    formula,
    sheetId: sheet === undefined ? null : book.doc.sheets[sheet].id,
  });
const change = (book: OpenXlsx, name: string, now: Partial<WorkbookName>): boolean =>
  changeName(book.state, book.tab, book.doc, named(book, name), { ...named(book, name), ...now });
const remove = (book: OpenXlsx, name: string): boolean =>
  deleteName(book.state, book.tab, book.doc, named(book, name));

/** The `<definedName>` elements of a workbook part, one by one. */
const elements = (xml: string): string[] =>
  xml.match(/<definedName .*?<\/definedName>/gs)?.map((own) => own.replaceAll('</definedName>', '')) ?? [];

describe('defined names saved into the file they came from', () => {
  it('leave the file as it is when nothing changed', async () => {
    const book = await open();
    expect(book.doc.names.list.map(({ name }) => name)).toEqual(['Amounts', 'Own', 'Rate']);
    expect(elements((await book.type({ A9: 'x' }).save()).part(BOOK))).toEqual(elements(NAMES));
    expect(add(book, 'Passing', '=1')).toBe(true);
    book.state.undo(book.tab);
    expect((await book.save()).changed()).toEqual([]);
  });

  it('are added, for the workbook or one worksheet, and formulas use them', async () => {
    const book = await open();
    add(book, 'Largest', '=MAX(Amounts)');
    add(book, 'Amounts', '=Other!$A$1', 1);
    add(book, 'Before', '=Data!XFD1');
    book.type({ D1: '=Largest+1', E1: '=Before' });
    expect(await book.losses()).toEqual([]);
    const saved = await book.save();
    expect(saved.changed()).toEqual([BOOK, SHEET]);
    expect(elements(saved.part(BOOK))).toEqual([
      ...elements(NAMES),
      '<definedName name="Largest">MAX(Amounts)',
      `<definedName name="Amounts" localSheetId="1">'Other'!$A$1`,
      `<definedName name="Before">'Data'!XFD1`,
    ]);
    expect(saved.cells()).toContain(
      '<c r="D1"><f>Largest+1</f><v>4</v></c><c r="E1"><f>Before</f><v>4</v></c>',
    );
    const back = await saved.back();
    expect(back.doc.names.list).toHaveLength(6);
    expect([back.shown('D1'), back.shown('E1'), back.losses]).toEqual(['4', '4', ['definedName: 1']]);
  });

  it('stand for something else: only the element and the results change', async () => {
    const book = await open();
    change(book, 'Rate', { formula: '=0.5' });
    change(book, 'Amounts', { comment: 'x > y', formula: '=Data!$A$1:$A$2' });
    const saved = await book.save();
    expect(saved.changed()).toEqual([BOOK, SHEET, 'xl/worksheets/sheet2.xml']);
    const before = elements(NAMES);
    expect(elements(saved.part(BOOK))).toEqual([
      before[0],
      `<definedName name="Amounts" comment="x &gt; y" xr:uid="{1}">'Data'!$A$1:$A$2`,
      ...before.slice(2, 4),
      '<definedName name="Rate">0.5',
    ]);
    expect(saved.part(BOOK)).toContain('fullCalcOnLoad="1"');
    expect(saved.cells()).toContain(
      '<f>SUM(Amounts)</f><v>3</v></c><c r="C1"><f>Rate*SUM(Amounts)</f><v>1.5</v>',
    );
    expect(saved.cells(2)).toContain('<f>Own+Rate</f><v>7.5</v>');
  });

  it('are called something else, in formulas too', async () => {
    const book = await open();
    change(book, 'Amounts', { name: 'Totals' });
    const saved = await book.save();
    expect(elements(saved.part(BOOK)).map((own) => own.slice(19, 27))).toEqual([
      '_xlnm.Pr',
      'Elsewher',
      'Own" loc',
      'Rate">  ',
      'Totals" ',
    ]);
    expect(saved.cells()).toContain(
      '<f>SUM(Totals)</f><v>6</v></c><c r="C1"><f>Rate*SUM(Totals)</f><v>12</v>',
    );
    change(book, 'Totals', { name: 'Amounts' });
    const again = await book.save();
    expect(again.cells()).toContain('<f>SUM(Amounts)</f><v>6</v>');
    expect((await again.back()).doc.names.list.map(({ name }) => name).sort()).toEqual([
      'Amounts',
      'Own',
      'Rate',
    ]);
  });

  it('are deleted, and formulas that use them give an error as they do here', async () => {
    const book = await open();
    remove(book, 'Rate');
    expect(book.doc.getDisplayValue(0, 2)).toBe('#NAME?');
    const saved = await book.save();
    expect(elements(saved.part(BOOK))).toEqual(elements(NAMES).slice(0, 4));
    expect(saved.cells()).toContain('t="e"><f>Rate*SUM(Amounts)</f><v>#NAME?</v>');
    const back = await saved.back();
    expect(back.shown('C1')).toBe('#NAME?');
  });

  it('are added, changed and deleted back when that is undone after they were saved', async () => {
    const book = await open();
    const file = await book.type({ A9: 'x' }).save();
    const { state, tab, doc } = book;
    const steps: Array<() => unknown> = [
      () => add(book, 'Largest', '=MAX(Amounts)'),
      () => change(book, 'Amounts', { name: 'Totals', formula: '=Data!$A$1:$A$2' }),
      () => remove(book, 'Rate'),
      () => state.insertRows(tab, 1, 2),
      () => state.duplicateSheet(tab, doc.sheets[1].id, 'Copy'),
    ];
    for (const step of steps) {
      step();
      expect((await book.save()).part(BOOK)).not.toBe(file.part(BOOK));
      state.undo(tab);
      const after = await book.save();
      const back = await after.back();
      const list = back.doc.names.list.map(({ name, formula }) => `${name}${formula}`).sort();
      expect(list).toEqual(['Amounts=Data!$A$1:$A$3', 'Own=Other!$A$1', 'Rate=2']);
      expect([back.input('B1'), back.shown('C1')]).toEqual(['=SUM(Amounts)', '12']);
    }
    state.redo(tab);
    const { doc: last } = await (await book.save()).back();
    expect(last.names.list.map(({ formula }) => formula)).toContain('=Copy!$A$1');
  });

  it('go with their worksheet, and a copy has its own', async () => {
    const book = await open();
    const { state, tab, doc } = book;
    state.duplicateSheet(tab, doc.sheets[1].id, 'Copy');
    state.renameSheet(tab, doc.sheets[0].id, 'New data');
    const saved = await book.save();
    const back = await saved.back();
    expect(
      back.doc.names.list.map(({ name, sheetId, formula }) => [
        name,
        sheetId && back.doc.sheetById(sheetId)?.name,
        formula,
      ]),
    ).toEqual([
      ['Amounts', null, "='New data'!$A$1:$A$3"],
      ['Own', 'Other', '=Other!$A$1'],
      ['Rate', null, '=2'],
      ['Own', 'Copy', '=Copy!$A$1'],
    ]);
    const copy = back.doc.sheets.findIndex(({ name }) => name === 'Copy');
    expect(back.doc.evaluateInSheet(back.doc.sheets[copy], 0, 1)).toMatchObject({ value: 9 });

    state.deleteSheet(tab, doc.sheets[1].id);
    const without = await (await book.save()).back();
    expect(without.doc.names.list.map(({ name }) => name)).toEqual(['Amounts', 'Rate', 'Own']);
  });

  it('follow inserted rows as the file has them follow', async () => {
    const book = await open();
    add(book, 'Before', '=Data!XFD1');
    book.type({ D3: '=Before' });
    expect(book.state.insertRows(book.tab, 1, 2)).toBe(true);
    const saved = await book.save();
    const texts = elements(saved.part(BOOK));
    expect(texts[1]).toContain('Data!$A$1:$A$5');
    expect(texts[texts.length - 1]).toBe(`<definedName name="Before">'Data'!XFD1`);
    const back = await saved.back();
    expect([back.shown('B1'), back.input('D5')]).toEqual(['6', '=Before']);
    // Told once more, there is nothing left to write.
    expect((await book.type({ A9: 'y' }).save()).changed()).toEqual([SHEET]);
  });

  it('stay when something the app does not write goes by them', async () => {
    const chart = chartPart(bars(series(0)) + axes()).replace(/\$B\$2:\$B\$5/, '[0]!Values');
    const names = ['Values', 'Linked', 'Asked', 'Known', 'Spare']
      .map((name) => `<definedName name="${name}">S!$B$2:$B$5</definedName>`)
      .join('');
    const more =
      `${CELLS}<hyperlinks><hyperlink ref="A1" location="linked"/></hyperlinks><drawing r:id="rId1"/>`.replace(
        '</row>',
        `${f('SUM(Known)', 100).replace('<c>', '<c r="E1">')}${f('CUBEVALUE(Asked)', 5).replace('<c>', '<c r="F1">')}</row>`,
      );
    const book = await open({
      sheets: [{ name: 'S', xml: more, rels: [['rId1', 'drawing', '../drawings/drawing1.xml']] }],
      after: `<definedNames>${names}</definedNames>`,
      parts: {
        [TYPES]: typesXml(1),
        [DRAWING]: drawingXml(chartFrame('Chart', 'rId1')),
        [DRAWING_RELS]: relsXml([['rId1', 'chart', '../charts/chart1.xml']]),
        'xl/charts/chart1.xml': chart,
      },
    });
    expect(chart).toContain('[0]!Values');
    expect(book.doc.names.list).toHaveLength(5);
    change(book, 'Values', { name: 'Shown' });
    for (const name of ['Linked', 'Asked', 'Known', 'Spare']) remove(book, name);
    expect(await book.losses()).toEqual(['definedNameUsed: 3']);
    const kept = elements((await book.save()).part(BOOK)).map((own) => /name="(\w+)"/.exec(own)![1]);
    expect(kept).toEqual(['Values', 'Linked', 'Asked', 'Shown']);
  });
});
