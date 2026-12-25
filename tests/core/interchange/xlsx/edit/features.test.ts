// SPDX-License-Identifier: MIT
/** What a worksheet has beside its cells, changed in the app and saved back into an `.xlsx` file. */
import { describe, expect, it } from 'vitest';
import type {
  CellConditionalFormat,
  ConditionalFormatRule,
} from '../../../../../src/core/workbook/conditional/rule';
import type { CellValidation, ValidationRule } from '../../../../../src/core/workbook/validation/rule';
import type { ColumnFilter, SheetFilter } from '../../../../../src/core/workbook/filter';
import { OpenXlsx, place, type SavedXlsx } from '../../../../support/xlsx-edits';
import {
  rowsXml,
  type TestBook,
  type TestSheet,
  TYPES,
  typesXml,
  xlsxFile,
} from '../../../../support/xlsx-files';

const BOOK = 'xl/workbook.xml';
const SHEET = 'xl/worksheets/sheet1.xml';
const STYLES = 'xl/styles.xml';

const open = async (book: TestBook): Promise<OpenXlsx> =>
  OpenXlsx.open(await xlsxFile({ ...book, parts: { [TYPES]: typesXml(book.sheets.length), ...book.parts } }));

const n = (value: number): string => `<c><v>${value}</v></c>`;
const text = (value: string): string => `<c t="inlineStr"><is><t>${value}</t></is></c>`;
/** Three columns, a header and four rows. */
const TABLE = rowsXml([
  [text('Name'), text('Kind'), text('Count')],
  [text('a'), text('x'), n(10)],
  [text('b'), text('y'), n(20)],
  [text('c'), text('x'), n(30)],
  [text('d'), text('y'), n(40)],
]);
const openSheet = (
  after: string,
  more: Partial<TestSheet> = {},
  book: Partial<TestBook> = {},
): Promise<OpenXlsx> => open({ sheets: [{ name: 'S', xml: TABLE + after, ...more }], ...book });

/** What is written once nothing is lost by it. */
async function saved(book: OpenXlsx): Promise<SavedXlsx> {
  expect(await book.losses()).toEqual([]);
  return book.save();
}

/** The elements of the file after the cells. */
const beside = (file: SavedXlsx, sheet = 1): string =>
  /<\/sheetData>(.*)<\/worksheet>/s.exec(file.sheet(sheet))![1];

const range = (from: string, to = from): { top: number; left: number; bottom: number; right: number } => {
  const [[top, left], [bottom, right]] = [place(from), place(to)];
  return { top, left, bottom, right };
};

/** Save, and expect the file opened again to have what the app has. */
async function sameAgain(book: OpenXlsx, file: SavedXlsx): Promise<void> {
  const { doc } = await file.back();
  book.doc.sheets.forEach((sheet, i) => {
    const again = doc.sheets[i];
    expect(again.collectComments()).toEqual(sheet.collectComments());
    expect(again.validations).toEqual(sheet.validations);
    expect(again.conditionalFormats).toEqual(sheet.conditionalFormats);
    expect(again.filter).toEqual(sheet.filter);
    expect(again.printArea ?? null).toEqual(sheet.printArea ?? null);
    expect(again.locked).toBe(sheet.locked);
  });
}

describe('the elements after the cells', () => {
  it('are found when a formula after them names a worksheet like the one for the cells', async () => {
    const link = '<hyperlinks><hyperlink ref="A1" location="sheetData!A1"/></hyperlinks>';
    const merged = '<mergeCells count="1"><mergeCell ref="B5:C5"/></mergeCells>';
    const rule =
      '<dataValidations count="1"><dataValidation type="custom" sqref="A2"><formula1>sheetData!row&gt;1</formula1></dataValidation></dataValidations>';
    const book = await openSheet(merged + rule + link);
    book.type({ C5: 'x' });
    expect(await book.losses()).toEqual(['merged: 1 at S!C5']);
    book.type({ C5: '40' });
    book.state.setSheetLocked(book.tab, book.doc.activeSheetId, true);
    expect(beside(await saved(book))).toBe(
      `<sheetProtection sheet="1" objects="1" scenarios="1"/>${merged}${rule}${link}`,
    );
  });
});

describe('the lock and the print area saved into an .xlsx file', () => {
  const lock = ({ state, tab, doc }: OpenXlsx, locked: boolean, at = 0): void => {
    state.setSheetLocked(tab, doc.sheets[at].id, locked);
  };

  it('locks a worksheet and unlocks it, and changes nothing else', async () => {
    const book = await openSheet('<mergeCells count="1"><mergeCell ref="A7:B7"/></mergeCells>');
    lock(book, true);
    const locked = await saved(book);
    expect(locked.changed()).toEqual([SHEET]);
    expect(beside(locked)).toBe(
      '<sheetProtection sheet="1" objects="1" scenarios="1"/><mergeCells count="1"><mergeCell ref="A7:B7"/></mergeCells>',
    );
    lock(book, false);
    expect(beside(await saved(book))).toBe('<mergeCells count="1"><mergeCell ref="A7:B7"/></mergeCells>');
  });

  it('keeps what a protected worksheet allows, and one that takes a password protected', async () => {
    const own = '<sheetProtection sheet="1" objects="1" formatCells="0"/>';
    const book = await openSheet(own);
    lock(book, false);
    lock(book, true);
    expect((await saved(book)).bytes).toBe(book.original.bytes);
    lock(book, false);
    expect(beside(await saved(book))).toBe('');

    const withPassword =
      '<sheetProtection algorithmName="SHA-512" hashValue="aa==" saltValue="bb==" spinCount="1" sheet="1"/>';
    const other = await openSheet(withPassword);
    lock(other, false);
    expect(await other.losses()).toEqual(['lock: 1 at S']);
    expect(beside(await other.save())).toBe(withPassword);
  });

  const print = ({ state, tab, doc }: OpenXlsx, area: ReturnType<typeof range> | null): void => {
    const { id: sheetId, printArea } = doc.activeSheet;
    state.pushEntry(tab, {
      label: 'x',
      sheetId,
      ops: [{ type: 'printArea', before: printArea ?? null, after: area, sheetId }],
    });
  };

  it('sets, changes and clears the print area of one worksheet', async () => {
    const book = await open({
      sheets: [
        { name: 'S', xml: TABLE },
        { name: "T's", xml: TABLE },
      ],
      after:
        '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">S!$A$1</definedName><definedName name="Rate">S!$C$2</definedName></definedNames>',
    });
    book.select(1);
    print(book, range('A1', 'C3'));
    const names = (file: SavedXlsx): string | undefined =>
      /<definedNames>(.*)<\/definedNames>/.exec(file.part(BOOK))?.[1];
    const first = await saved(book);
    expect(first.changed()).toEqual([BOOK]);
    expect(names(first)).toBe(
      '<definedName name="_xlnm.Print_Area" localSheetId="0">S!$A$1</definedName><definedName name="Rate">S!$C$2</definedName>' +
        `<definedName name="_xlnm.Print_Area" localSheetId="1">'T''s'!$A$1:$C$3</definedName>`,
    );
    await sameAgain(book, first);
    print(book, null);
    book.select(0);
    print(book, range('B2'));
    const second = await saved(book);
    expect(names(second)).toBe(
      `<definedName name="_xlnm.Print_Area" localSheetId="0">'S'!$B$2</definedName><definedName name="Rate">S!$C$2</definedName>`,
    );
    await sameAgain(book, second);
  });

  it('puts the first name of a workbook where the format wants it, and takes the last one away', async () => {
    const book = await openSheet('', {}, { after: '<calcPr calcId="1"/>' });
    print(book, range('A1', 'B2'));
    const first = await saved(book);
    expect(first.part(BOOK)).toContain(
      `</sheets><definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">'S'!$A$1:$B$2</definedName></definedNames><calcPr calcId="1"/>`,
    );
    print(book, null);
    expect((await saved(book)).part(BOOK)).toContain('</sheets><calcPr calcId="1"/>');
  });
});

describe('data validation saved into an .xlsx file', () => {
  const validate = (
    { state, tab }: OpenXlsx,
    area: ReturnType<typeof range>,
    rule: ValidationRule,
    more: Partial<CellValidation> = {},
  ): boolean => state.setValidation(tab, { ...area, rule, ...more });
  const whole = (min: number, max: number): ValidationRule => ({
    kind: 'integer',
    operator: 'between',
    value1: String(min),
    value2: String(max),
  });

  /** A list in cells with a message, a rule the app has nothing like, and numbers with a warning. */
  const own = {
    list: '<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" promptTitle="Kind" prompt="x or y" sqref="B2:B5"><formula1>$B$2:$B$3</formula1></dataValidation>',
    custom:
      '<dataValidation type="custom" allowBlank="1" showErrorMessage="1" sqref="A2:A5"><formula1>LEN(A2)&lt;9</formula1></dataValidation>',
    count:
      '<dataValidation type="whole" allowBlank="1" showErrorMessage="1" sqref="C2:C1048576 E2:E3"><formula1>1</formula1><formula2>99</formula2></dataValidation>',
  };
  const OWN = `<dataValidations count="3">${own.list}${own.custom}${own.count}</dataValidations>`;

  it('adds a rule and keeps every other as the file has it', async () => {
    const book = await openSheet(`${OWN}<pageMargins left="1"/>`);
    book.type({ E9: '1' });
    validate(book, range('D2', 'D5'), { kind: 'list', values: ['yes', 'no'] }, { required: true });
    const file = await saved(book);
    expect(beside(file)).toBe(
      `<dataValidations count="4">${own.list}${own.custom}${own.count}` +
        '<dataValidation type="list" showInputMessage="1" showErrorMessage="1" sqref="D2:D5"><formula1>&quot;yes,no&quot;</formula1></dataValidation>' +
        '</dataValidations><pageMargins left="1"/>',
    );
    await sameAgain(book, file);
  });

  it('takes one away, or only the range of it that was cleared', async () => {
    const book = await openSheet(OWN);
    const { state, tab, doc } = book;
    expect(doc.validations).toHaveLength(3);
    state.clearValidation(tab, [range('B2', 'B5')]);
    state.clearValidation(tab, [range('E2', 'E3')]);
    const file = await saved(book);
    expect(beside(file)).toBe(
      `<dataValidations count="2">${own.custom}${own.count.replace('C2:C1048576 E2:E3', 'C2:C1048576')}</dataValidations>`,
    );
    const column = doc.validations.find(({ rule }) => rule.kind === 'integer')!;
    state.clearValidation(tab, [column]);
    expect(beside(await saved(book))).toBe(`<dataValidations count="1">${own.custom}</dataValidations>`);
  });

  it('gives a cell the last rule made for it only, like the app', async () => {
    const book = await openSheet(OWN);
    validate(book, range('A3', 'B3'), whole(1, 5));
    const file = await saved(book);
    expect(beside(file)).toBe(
      `<dataValidations count="4">${own.list.replace('B2:B5', 'B2 B4:B5')}${own.custom.replace('A2:A5', 'A2 A4:A5')}${own.count}` +
        '<dataValidation type="whole" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="A3:B3"><formula1>1</formula1><formula2>5</formula2></dataValidation></dataValidations>',
    );
    // Clearing it leaves the cells without a rule; undoing it would give them the ones before.
    book.state.clearValidation(book.tab, [range('A3', 'B3')]);
    const again = await saved(book);
    expect(beside(again)).toBe(
      `<dataValidations count="3">${own.list.replace('B2:B5', 'B2 B4:B5')}${own.custom.replace('A2:A5', 'A2 A4:A5')}${own.count}</dataValidations>`,
    );
  });

  it('writes formulas for the first cell that is left', async () => {
    const book = await openSheet(OWN);
    validate(book, range('A2', 'A3'), whole(1, 5));
    const file = await saved(book);
    expect(beside(file)).toContain(
      'type="custom" allowBlank="1" showErrorMessage="1" sqref="A4:A5"><formula1>LEN(A4)&lt;9</formula1>',
    );
  });

  it('changes rules among the later settings where they are', async () => {
    const later = (rules: string, count: number): string =>
      `<extLst><ext uri="{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}" xmlns:x14="urn:x14"><x14:dataValidations count="${count}" xmlns:xm="urn:xm">${rules}</x14:dataValidations></ext></extLst>`;
    const rule = (sqref: string): string =>
      `<x14:dataValidation type="list" allowBlank="1" showErrorMessage="1"><x14:formula1><xm:f>S!$B$2:$B$3</xm:f></x14:formula1><xm:sqref>${sqref}</xm:sqref></x14:dataValidation>`;
    const book = await openSheet(later(rule('B2:B5') + rule('A2:A3'), 2));
    book.state.clearValidation(book.tab, [range('A2', 'A3')]);
    validate(book, range('B2'), whole(1, 5));
    expect(beside(await saved(book))).toBe(
      '<dataValidations count="1"><dataValidation type="whole" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="B2"><formula1>1</formula1><formula2>5</formula2></dataValidation></dataValidations>' +
        later(rule('B3:B5'), 1),
    );
    book.state.clearValidation(book.tab, [range('B2', 'B5')]);
    book.state.clearValidation(book.tab, [range('B2')]);
    expect(beside(await saved(book))).toBe('');
  });

  it('follows rows and columns that moved in the same session', async () => {
    const book = await openSheet(OWN);
    const { state, tab, doc } = book;
    state.insertRows(tab, 0, 1);
    state.clearValidation(tab, [range('E3', 'E4')]);
    state.insertCols(tab, 0, 1);
    const file = await saved(book);
    expect([...beside(file).matchAll(/sqref="([^"]*)"/g)].map(([, sqref]) => sqref)).toEqual([
      'C3:C6',
      'B3:B6',
      'D3:D1048576',
    ]);
    const again = await file.back();
    expect(again.doc.validations).toEqual(doc.validations);
  });

  it('says so when a list has no way to be written', async () => {
    const book = await openSheet(OWN);
    validate(book, range('B2', 'B5'), { kind: 'list', values: [' a'] });
    expect(await book.losses()).toEqual(['validation: 1 at S!B2']);
    expect(beside(await book.save())).toBe(
      `<dataValidations count="2">${own.custom}${own.count}</dataValidations>`,
    );
  });
});

describe('conditional formats saved into an .xlsx file', () => {
  const styles =
    '<dxfs count="2"><dxf><font><color rgb="FF9C0006"/></font></dxf><dxf><fill><patternFill><bgColor rgb="FF00FF00"/></patternFill></fill></dxf></dxfs>';
  const block = (sqref: string, rules: string): string =>
    `<conditionalFormatting sqref="${sqref}">${rules}</conditionalFormatting>`;
  const over = (priority: number, limit: string, dxf = 0): string =>
    `<cfRule type="cellIs" dxfId="${dxf}" priority="${priority}" operator="greaterThan"><formula>${limit}</formula></cfRule>`;
  const bars = (priority: number): string =>
    `<cfRule type="dataBar" priority="${priority}"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar></cfRule>`;
  const color = { backgroundColor: '#ffeb9c' };
  const format = (book: OpenXlsx, area: ReturnType<typeof range>, rule: ConditionalFormatRule): void => {
    expect(book.state.setConditionalFormat(book.tab, { ...area, rule })).toBe(true);
  };
  const clear = ({ state, tab, doc }: OpenXlsx, at: number): void => {
    const before = doc.activeSheet.conditionalFormats;
    const sheetId = doc.activeSheetId;
    const after = before.filter((_, i) => i !== at);
    state.pushEntry(tab, {
      label: 'x',
      sheetId,
      ops: [{ type: 'conditionalFormats', before, after, sheetId }],
    });
  };
  const less = (value1: string): ConditionalFormatRule => ({
    kind: 'compare',
    operator: 'lessThan',
    value1,
    style: color,
  });
  const twice: ConditionalFormatRule = { kind: 'repeat', which: 'duplicate', style: color };
  const colors = (low: string, high: string): ConditionalFormatRule => ({
    kind: 'colorScale',
    stops: [
      { type: 'min', color: low },
      { type: 'max', color: high },
    ],
  });

  it('adds one that counts before the others, with its look behind those of the file', async () => {
    const book = await openSheet(block('C2:C5', bars(1) + over(2, '25')), {}, { styles });
    expect(book.doc.activeSheet.conditionalFormats).toHaveLength(2);
    format(book, range('C2', 'C3'), less('15'));
    const file = await saved(book);
    expect(file.changed().sort()).toEqual([STYLES, SHEET].sort());
    expect(beside(file)).toBe(
      block('C2:C5', bars(2) + over(3, '25')) +
        block(
          'C2:C3',
          '<cfRule type="cellIs" dxfId="2" priority="1" operator="lessThan"><formula>15</formula></cfRule>',
        ),
    );
    expect(file.part(STYLES)).toContain(
      '<dxfs count="3"><dxf><font><color rgb="FF9C0006"/></font></dxf><dxf><fill><patternFill><bgColor rgb="FF00FF00"/></patternFill></fill></dxf>' +
        '<dxf><fill><patternFill patternType="solid"><fgColor rgb="FFFFEB9C"/><bgColor rgb="FFFFEB9C"/></patternFill></fill></dxf></dxfs>',
    );
    await sameAgain(book, file);
  });

  it('leaves the numbers of the others alone where there is room', async () => {
    const book = await openSheet(block('C2:C5', over(4, '25')), {}, { styles });
    format(book, range('A2', 'A3'), twice);
    const file = await saved(book);
    expect(beside(file)).toBe(
      block('C2:C5', over(4, '25')) +
        block('A2:A3', '<cfRule type="duplicateValues" dxfId="2" priority="1"/>'),
    );
    await sameAgain(book, file);
  });

  it('takes away one rule of several for the same cells, whatever its ranges', async () => {
    const book = await openSheet(
      block('C2:C3 C5', over(1, '25') + bars(2) + over(3, '5', 1)) + block('A1:A3', bars(4)),
      {},
      { styles },
    );
    const { conditionalFormats } = book.doc.activeSheet;
    expect(
      conditionalFormats.map(({ top, rule }) => [top, 'value1' in rule ? rule.value1 : rule.kind]),
    ).toEqual([
      [0, 'dataBar'],
      [1, '5'],
      [1, 'dataBar'],
      [1, '25'],
    ]);
    clear(book, 1);
    expect(beside(await saved(book))).toBe(
      block('C2:C3 C5', over(1, '25') + bars(2)) + block('A1:A3', bars(4)),
    );
    clear(book, 0);
    clear(book, 0);
    expect(beside(await saved(book))).toBe(block('C2:C3 C5', over(1, '25')));
    clear(book, 0);
    expect(beside(await saved(book))).toBe('');
  });

  it('gives rules in another order each other’s numbers', async () => {
    const book = await openSheet(
      block('C2:C5', over(2, '25') + bars(5)) +
        block('A1:A3', bars(7) + '<cfRule type="later" priority="6"/>'),
      {},
      { styles },
    );
    const { state, tab, doc } = book;
    // From the bars of A1:A3, which count last, to the front.
    expect(state.moveConditionalFormat(tab, doc.activeSheet.conditionalFormats[0], 1)).toBe(true);
    expect(state.moveConditionalFormat(tab, doc.activeSheet.conditionalFormats[1], 1)).toBe(true);
    const file = await saved(book);
    expect(beside(file)).toBe(
      block('C2:C5', over(5, '25') + bars(7)) +
        block('A1:A3', bars(2) + '<cfRule type="later" priority="6"/>'),
    );
    await sameAgain(book, file);
  });

  it('knows a rule again whose limit is a cell with another value now', async () => {
    const book = await openSheet(
      block('C2:C5', over(1, '$E$1')) + block('B2:B5', over(2, '7')),
      {},
      { styles },
    );
    book.type({ E1: 'none' });
    clear(book, 0);
    const file = await saved(book);
    expect(beside(file)).toBe(block('C2:C5', over(1, '$E$1')));
  });

  it('puts a rule with other words in the place of the one it was', async () => {
    const rule = (cell: string, priority = 1): string =>
      `<cfRule type="expression" dxfId="0" priority="${priority}"><formula>${cell}&gt;3</formula></cfRule>`;
    const book = await openSheet(
      block('B2:B3 C4:C5', rule('B2')) + block('A2', over(2, '7')),
      {},
      { styles },
    );
    const { state, tab, doc } = book;
    const own = doc.activeSheet.conditionalFormats[1];
    expect(own.rule).toMatchObject({ kind: 'formula', formula: '=B2>3' });
    const after: CellConditionalFormat = {
      ...own,
      rule: { ...less('5'), value1: '=$A2+1' } as ConditionalFormatRule,
    };
    expect(state.setConditionalFormat(tab, after, own)).toBe(true);
    const file = await saved(book);
    expect(beside(file)).toBe(
      block('A2', over(2, '7')) +
        block(
          'B2:B3 C4:C5',
          '<cfRule type="cellIs" dxfId="2" priority="1" operator="lessThan"><formula>$A2+1</formula></cfRule>',
        ),
    );
    await sameAgain(book, file);
  });

  it('tells pivot tables of the new numbers', async () => {
    const pivot = 'xl/pivotTables/pivotTable1.xml';
    const book = await openSheet(
      block('C2:C5', over(1, '25')),
      { rels: [['rId1', 'pivotTable', '../pivotTables/pivotTable1.xml']] },
      {
        styles,
        parts: {
          [TYPES]: typesXml(1),
          [pivot]:
            '<pivotTableDefinition><location ref="H1:I3"/><conditionalFormats count="1"><conditionalFormat priority="1"/></conditionalFormats></pivotTableDefinition>',
        },
      },
    );
    format(book, range('A2', 'A3'), colors('#ffffff', '#ff0000'));
    const file = await saved(book);
    expect(file.part(pivot)).toContain('<conditionalFormat priority="2"/>');
    expect(beside(file)).toContain('<cfRule type="colorScale" priority="1">');
    await sameAgain(book, file);
  });

  it('knows the rules it wrote again, whatever words they were made in', async () => {
    const book = await openSheet('', {}, { styles });
    const both = { textColor: '#FF0000', backgroundColor: '#00ff00' };
    format(book, range('C2', 'C5'), { kind: 'compare', operator: 'equal', value1: '020', style: both });
    format(book, range('B2', 'B5'), {
      kind: 'compare',
      operator: 'between',
      value1: '9',
      value2: '1.0',
      numbersOnly: true,
      style: color,
    });
    format(book, range('A2', 'A5'), colors('#FFFFFF', '#ff0000'));
    format(book, range('A2', 'A3'), twice);
    expect(beside(await saved(book)).match(/<cfRule/g)).toHaveLength(4);
    for (let left = 3; left >= 0; left--) {
      clear(book, 0);
      expect(beside(await saved(book)).match(/<cfRule/g) ?? []).toHaveLength(left);
    }
  });

  it('takes away a rule with the largest numbers there are', async () => {
    const book = await openSheet('', {}, { styles });
    const any = { kind: 'compare', operator: 'between', value1: '-1e308', value2: '1e308' } as const;
    format(book, range('C2', 'C5'), { ...any, numbersOnly: true, style: color });
    expect(beside(await saved(book))).toContain('AND(ISNUMBER(C2),C2&gt;=-1e+308,C2&lt;=1e+308)');
    clear(book, 0);
    expect(await book.losses()).toEqual([]);
    expect(beside(await saved(book))).toBe('');
  });

  it('says so when a text to look for is too long', async () => {
    const book = await openSheet('', {}, { styles });
    format(book, range('A2'), {
      kind: 'text',
      operator: 'contains',
      text: 'x'.repeat(300),
      style: color,
    });
    expect(await book.losses()).toEqual(['conditionalFormat: 1 at S!A2']);
    expect(beside(await book.save())).toBe('');
  });
});

describe('comments saved into an .xlsx file', () => {
  const COMMENTS = 'xl/comments1.xml';
  const VML = 'xl/drawings/vmlDrawing1.vml';
  const THREADS = 'xl/threadedComments/threadedComment1.xml';
  const RELS = 'xl/worksheets/_rels/sheet1.xml.rels';

  const bold = '<r><rPr><b/><sz val="9"/></rPr><t xml:space="preserve">Ann:\n</t></r>';
  const note = (ref: string, inner: string, author = 0): string =>
    `<comment ref="${ref}" authorId="${author}" shapeId="0"><text>${inner}</text></comment>`;
  const plain = (value: string): string => `<r><rPr><sz val="8"/></rPr><t>${value}</t></r>`;
  const comments = (inner: string, authors = '<author>Ann</author>'): string =>
    `<comments xmlns="urn:s"><authors>${authors}</authors><commentList>${inner}</commentList></comments>`;
  const box = (id: number, row: number, col: number): string =>
    `<v:shape id="_x0000_s${id}" type="#_x0000_t202" fillcolor="red"><x:ClientData ObjectType="Note"><x:Row>${row}</x:Row><x:Column>${col}</x:Column></x:ClientData></v:shape>`;
  const button =
    '<v:shape id="_x0000_s1030" type="#_x0000_t201"><x:ClientData ObjectType="Button"></x:ClientData></v:shape>';
  const vml = (inner: string, data = '1'): string =>
    '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">' +
    `<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${data}"/></o:shapelayout><v:shapetype id="_x0000_t202"/>${inner}</xml>`;

  const withNotes = (notes: string, boxes: string, threads?: string): Promise<OpenXlsx> =>
    openSheet(
      '<pageMargins left="1"/><legacyDrawing r:id="rId2"/>',
      {
        rels: [
          ['rId1', 'comments', '../comments1.xml'],
          ['rId2', 'vmlDrawing', '../drawings/vmlDrawing1.vml'],
          ...(threads
            ? [['rId3', 'threadedComment', '../threadedComments/threadedComment1.xml'] as const].map(
                ([a, b, c]): [string, string, string] => [a, b, c],
              )
            : []),
        ],
      },
      {
        parts: {
          [TYPES]: typesXml(1),
          [COMMENTS]: comments(notes),
          [VML]: vml(boxes),
          ...(threads ? { [THREADS]: threads } : {}),
        },
      },
    );
  const comment = ({ state, tab, doc }: OpenXlsx, cell: string, after: string | null): void => {
    const [row, col] = place(cell);
    const before = doc.getComment(row, col);
    state.pushEntry(tab, { label: 'x', ops: [{ type: 'comments', changes: [{ row, col, before, after }] }] });
  };

  it('replaces a text and keeps who wrote it in bold, and leaves the others and the boxes alone', async () => {
    const other = note('B3', plain('other'));
    const book = await withNotes(note('A2', bold + plain('old')) + other, box(1025, 1, 0) + box(1026, 2, 1));
    expect(book.doc.getComment(1, 0)).toBe('Ann:\nold');
    comment(book, 'A2', 'Ann:\nnew & <b>');
    const file = await saved(book);
    expect(file.changed()).toEqual([COMMENTS]);
    expect(file.part(COMMENTS)).toBe(comments(note('A2', bold + plain('new &amp; &lt;b&gt;')) + other));
    await sameAgain(book, file);
  });

  it('takes one out with its box, adds one beside a button, and the last one takes the parts along', async () => {
    const book = await withNotes(note('A2', plain('old')), box(1025, 1, 0) + button);
    comment(book, 'A2', null);
    comment(book, 'C4', 'here');
    const file = await saved(book);
    expect(file.changed().sort()).toEqual([COMMENTS, VML].sort());
    expect(file.part(COMMENTS)).toBe(
      comments(
        '<comment ref="C4" authorId="1"><text><r><rPr><sz val="9"/><rFont val="Arial"/></rPr><t>here</t></r></text></comment>',
        '<author>Ann</author><author></author>',
      ),
    );
    const shapes = file.part(VML);
    expect(shapes).not.toContain('_x0000_s1025');
    expect(shapes).toContain(button);
    expect(shapes).toMatch(/<v:shape id="_x0000_s1031" type="#_x0000_t202".*<x:Row>3<\/x:Row><x:Column>2</s);
    expect(shapes.match(/<v:shapetype/g)).toHaveLength(1);
    await sameAgain(book, file);

    comment(book, 'C4', null);
    const none = await saved(book);
    expect(none.part(VML)).toBe(vml(button));
    expect(beside(none)).toBe('<pageMargins left="1"/><legacyDrawing r:id="rId2"/>');
    expect(none.part(RELS)).not.toContain('comments1.xml');
  });

  it('forgets the part with the boxes once it has none', async () => {
    const book = await withNotes(note('A2', plain('old')), box(1025, 1, 0));
    comment(book, 'A2', null);
    const file = await saved(book);
    expect(beside(file)).toBe('<pageMargins left="1"/>');
    expect(file.part(RELS)).not.toMatch(/comments1|vmlDrawing1/);
    await sameAgain(book, file);
  });

  it('keeps the part for a drawing in it that is no box, and takes out a box with loose HTML in it', async () => {
    const drawn = '<v:shape id="line" style="x"/><v:rect id="_x0000_s1027" style="x"></v:rect>';
    const loose = box(1025, 1, 0).replace('<x:ClientData', '<v:textbox><br></v:textbox><x:ClientData');
    const book = await withNotes(note('A2', plain('old')), drawn + loose);
    comment(book, 'A2', null);
    const file = await saved(book);
    expect(file.part(VML)).toBe(vml(drawn));
    expect(beside(file)).toBe('<pageMargins left="1"/><legacyDrawing r:id="rId2"/>');
    await sameAgain(book, file);
  });

  it('makes the parts when the worksheet has none, once', async () => {
    const book = await open({
      sheets: [
        { name: 'S', xml: TABLE },
        { name: 'T', xml: TABLE + '<pageMargins left="1"/><tableParts count="0"/>' },
      ],
    });
    book.select(1);
    comment(book, 'B2', 'two\n  lines');
    const file = await saved(book);
    expect(file.changed().sort()).toEqual(
      [
        TYPES,
        'xl/comments1.xml',
        'xl/drawings/vmldrawing1.vml',
        'xl/worksheets/_rels/sheet2.xml.rels',
        'xl/worksheets/sheet2.xml',
      ].sort(),
    );
    expect(beside(file, 2)).toMatch(
      /^<pageMargins left="1"\/><legacyDrawing r:id="(rId\d+)"\/><tableParts count="0"\/>$/,
    );
    expect(file.part(TYPES)).toContain(
      '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/><Default Extension="xml"',
    );
    expect(file.part(TYPES)).toContain('<Override PartName="/xl/comments1.xml"');
    await sameAgain(book, file);

    book.select(0);
    comment(book, 'A1', 'first');
    book.select(1);
    comment(book, 'C3', 'second');
    const again = await saved(book);
    expect(again.part('xl/comments2.xml')).toContain('first');
    expect(again.part(TYPES).match(/"vml"/g)).toHaveLength(1);
    expect(again.part('xl/comments1.xml')).toContain('second');
    expect(again.part('xl/drawings/vmldrawing2.vml')).toContain('_x0000_s1025');
    await sameAgain(book, again);
  });

  it('names the boxes by the prefix the worksheet has for relationships, not by one much like it', async () => {
    const space = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const names = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${space.replace('.', '-')}" xmlns:rel='${space}'`;
    const book = await open({
      sheets: [{ name: 'S', xml: '' }],
      parts: { 'xl/worksheets/sheet1.xml': `<worksheet ${names}>${TABLE}</worksheet>` },
    });
    comment(book, 'B2', 'here');
    const file = await saved(book);
    expect(beside(file)).toMatch(/^<legacyDrawing rel:id="rId\d+"\/>$/);
    await sameAgain(book, file);
  });

  it('makes a note of a thread that is changed, and says so', async () => {
    const thread = (ref: string, id: number, value: string, more = ''): string =>
      `<threadedComment ref="${ref}" dT="2026-01-01T00:00:00.00" personId="{P}" id="{${id}}"${more}><text>${value}</text></threadedComment>`;
    const threads = (inner: string): string => `<ThreadedComments xmlns="urn:t">${inner}</ThreadedComments>`;
    const kept = thread('B3', 3, 'stay');
    const book = await withNotes(
      note('A2', plain('[Threaded comment] ask')) + note('B3', plain('[Threaded comment] stay')),
      box(1025, 1, 0) + box(1026, 2, 1),
      threads(thread('A2', 1, 'ask') + thread('A2', 2, 'answer', ' parentId="{1}"') + kept),
    );
    expect(book.doc.getComment(1, 0)).toContain('answer');
    comment(book, 'A2', 'settled');
    expect(await book.losses()).toEqual(['threadedComment: 1 at S!A2']);
    const file = await book.save();
    expect(file.part(THREADS)).toBe(threads(kept));
    expect(file.part(COMMENTS)).toContain('settled');
    expect(file.part(COMMENTS)).not.toContain('ask');
    await sameAgain(book, file);

    comment(book, 'B3', null);
    const none = await saved(book);
    expect(none.part(RELS)).not.toContain('threadedComment1');
    await sameAgain(book, none);
  });

  it('follows the cells that moved in the same session', async () => {
    const book = await withNotes(
      note('A2', plain('one')) + note('B3', plain('two')),
      box(1025, 1, 0) + box(1026, 2, 1),
    );
    const { state, tab, doc } = book;
    state.insertRows(tab, 0, 2);
    comment(book, 'B5', 'two, later');
    comment(book, 'C1', 'new');
    state.deleteCols(tab, 0, 1);
    const file = await saved(book);
    expect([...file.part(COMMENTS).matchAll(/ref="(\w+)"/g)].map(([, ref]) => ref)).toEqual(['A5', 'B1']);
    expect(doc.getComment(4, 0)).toBe('two, later');
    await sameAgain(book, file);
  });

  it('copies them with a worksheet that is duplicated', async () => {
    const book = await withNotes(note('A2', plain('one')), box(1025, 1, 0));
    book.state.duplicateSheet(book.tab, book.doc.sheets[0].id, 'S (2)');
    book.select(1);
    comment(book, 'A2', 'the copy');
    const file = await saved(book);
    expect(file.part(COMMENTS)).toBe(comments(note('A2', plain('one'))));
    await sameAgain(book, file);
  });
});

describe('a filter saved into an .xlsx file', () => {
  const columns = (...list: ColumnFilter[]): ColumnFilter[] => list;
  const kind = (...values: string[]): ColumnFilter => ({ col: 1, join: 'and', conditions: [], values });
  const above = (value: number): ColumnFilter => ({
    col: 2,
    join: 'and',
    conditions: [{ kind: 'number', op: 'numGreater', value }],
    values: null,
  });
  const filtered = (from: string, to: string, ...list: ColumnFilter[]): SheetFilter => ({
    ...range(from, to),
    headerRow: true,
    columns: columns(...list),
  });
  const hiddenRows = (file: SavedXlsx, sheet = 1): string[] =>
    [...file.sheet(sheet).matchAll(/<row r="(\d+)"[^>]*\shidden="1"/g)].map(([, r]) => r);
  const NAME = (area: string): string =>
    `<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">${area}</definedName>`;

  it('adds one with its rows, its name and what the worksheet says of it', async () => {
    const book = await openSheet('<mergeCells count="1"><mergeCell ref="A9:B9"/></mergeCells>');
    book.state.setFilter(book.tab, filtered('A1', 'C5', kind('x')));
    const file = await saved(book);
    expect(file.changed().sort()).toEqual([BOOK, SHEET].sort());
    expect(beside(file)).toBe(
      '<autoFilter ref="A1:C5"><filterColumn colId="1"><filters><filter val="x"/></filters></filterColumn></autoFilter>' +
        '<mergeCells count="1"><mergeCell ref="A9:B9"/></mergeCells>',
    );
    expect(hiddenRows(file)).toEqual(['3', '5']);
    expect(file.sheet()).toContain('<sheetPr filterMode="1"/>');
    expect(file.part(BOOK)).toContain(NAME("'S'!$A$1:$C$5"));
    await sameAgain(book, file);

    // Without its criteria every row is there again, and without the filter nothing is left of it.
    book.state.setFilter(book.tab, filtered('A1', 'C5'));
    const open = await saved(book);
    expect(hiddenRows(open)).toEqual([]);
    expect(open.sheet()).not.toContain('filterMode');
    expect(beside(open)).toContain('<autoFilter ref="A1:C5"/>');
    book.state.setFilter(book.tab, null);
    const none = await saved(book);
    expect(beside(none)).toBe('<mergeCells count="1"><mergeCell ref="A9:B9"/></mergeCells>');
    expect(none.part(BOOK)).not.toContain('_FilterDatabase');
  });

  /** Rows 3 and 5 are hidden by two columns with criteria, one of which says it in years too. */
  const rows = TABLE.replace(/<row r="[35]"/g, '$& hidden="1"');
  const byDate =
    '<filterColumn colId="0"><filters><filter val="a"/><filter val="c"/><dateGroupItem year="2026" dateTimeGrouping="year"/></filters></filterColumn>';
  const byKind =
    '<filterColumn colId="1" hiddenButton="1"><filters><filter val="x"/></filters></filterColumn>';
  const own = (inner: string): string =>
    `<autoFilter ref="A1:C5" xr:uid="{1}" xmlns:xr="urn:xr">${inner}</autoFilter>`;

  it('keeps the criteria of the other columns as the file has them', async () => {
    const book = await open({
      sheets: [{ name: 'S', xml: `<sheetPr filterMode="1"/>${rows}${own(byDate + byKind)}` }],
      after: `<definedNames>${NAME('S!$A$1:$C$5')}</definedNames>`,
    });
    const { state, tab, doc } = book;
    expect(doc.filter?.columns).toHaveLength(2);
    state.setFilter(tab, { ...doc.filter!, columns: [doc.filter!.columns[0], above(15)] });
    const file = await saved(book);
    expect(beside(file)).toBe(
      own(
        byDate +
          '<filterColumn colId="2"><customFilters><customFilter operator="greaterThan" val="15"/></customFilters></filterColumn>',
      ),
    );
    expect(hiddenRows(file)).toEqual(['2', '3', '5']);
    expect(file.part(BOOK)).toContain(NAME("'S'!$A$1:$C$5"));
  });

  it('does not filter again because a value changed, like the app', async () => {
    const book = await open({ sheets: [{ name: 'S', xml: `${rows}${own(byKind)}` }] });
    expect(book.doc.filter?.columns).toHaveLength(1);
    book.type({ B2: 'y' });
    const file = await saved(book);
    expect(hiddenRows(file)).toEqual(['3', '5']);
    expect(beside(file)).toBe(own(byKind));
  });

  const TABLE_PART = 'xl/tables/table1.xml';
  const table = (filter: string, more = ''): string =>
    `<table xmlns="urn:s" id="1" name="T" displayName="T" ref="A1:C5"${more}>${filter}<tableColumns count="3"><tableColumn id="1" name="Name"/><tableColumn id="2" name="Kind"/><tableColumn id="3" name="Count"/></tableColumns></table>`;
  const withTable = (part: string, xml = TABLE): Promise<OpenXlsx> =>
    open({
      sheets: [
        {
          name: 'S',
          xml: `${xml}<tableParts count="1"><tablePart r:id="rId1"/></tableParts>`,
          rels: [['rId1', 'table', '../tables/table1.xml']],
        },
      ],
      parts: { [TYPES]: typesXml(1), [TABLE_PART]: part },
    });

  it('filters a table where the filter is over one', async () => {
    const book = await withTable(table('<autoFilter ref="A1:C5"/>'));
    const { state, tab, doc } = book;
    state.setFilter(tab, { ...doc.filter!, columns: [kind('y')] });
    const file = await saved(book);
    expect(file.changed().sort()).toEqual([SHEET, TABLE_PART].sort());
    expect(file.part(TABLE_PART)).toBe(
      table(
        '<autoFilter ref="A1:C5"><filterColumn colId="1"><filters><filter val="y"/></filters></filterColumn></autoFilter>',
      ),
    );
    expect(hiddenRows(file)).toEqual(['2', '4']);
    expect(file.sheet()).not.toContain('filterMode');
    await sameAgain(book, file);

    state.setFilter(tab, null);
    const none = await saved(book);
    expect(none.part(TABLE_PART)).toBe(table(''));
    expect(hiddenRows(none)).toEqual([]);

    state.setFilter(tab, filtered('A1', 'C5', kind('x')));
    const again = await saved(book);
    expect(again.part(TABLE_PART)).toContain('ref="A1:C5"><autoFilter ref="A1:C5"><filterColumn colId="1">');
    await sameAgain(book, again);
  });

  it('leaves the totals of a table out of its filter', async () => {
    const book = await withTable(table('', ' totalsRowCount="1"'));
    book.state.setFilter(book.tab, filtered('A1', 'C4', kind('x')));
    expect((await saved(book)).part(TABLE_PART)).toContain('<autoFilter ref="A1:C4">');
  });

  it('does not save one the format has no place for, and leaves the file as it is', async () => {
    const over = await withTable(table('<autoFilter ref="A1:C5"/>'));
    over.state.setFilter(over.tab, filtered('A1', 'B4', kind('x')));
    expect(await over.losses()).toEqual(['filter: 1 at S!A1']);
    expect((await over.save()).bytes).toBe(over.original.bytes);

    // Without a header there has to be a row above, which has the buttons.
    const top = await openSheet('');
    top.state.setFilter(top.tab, { ...filtered('A1', 'C5', kind('x')), headerRow: false });
    expect(await top.losses()).toEqual(['filter: 1 at S!A1']);
    top.state.setFilter(top.tab, { ...filtered('A2', 'C5', kind('x')), headerRow: false });
    expect(beside(await saved(top))).toContain('<autoFilter ref="A1:C5">');
  });
});
