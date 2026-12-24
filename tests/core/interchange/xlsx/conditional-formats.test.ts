// SPDX-License-Identifier: MIT
/** Conditional formats read from `.xlsx` files, and written into new ones. */
import { beforeAll, describe, expect, it } from 'vitest';
import { initCsvEngine, setCsvEngineForTesting } from '../../../../src/core/csv/engine';
import { exportWorkbook } from '../../../../src/core/interchange/xlsx/export';
import { importXlsx } from '../../../../src/core/interchange/xlsx/import';
import type {
  CellConditionalFormat,
  ConditionalFormatRule,
} from '../../../../src/core/workbook/conditional/rule';
import { RsfDocument } from '../../../../src/core/rsf/document';
import { everyRule } from '../../../support/conditional-rules';
import { partsOf } from '../../../support/xlsx-edits';
import { opened, readBook, rowsXml, type TestBook } from '../../../support/xlsx-files';

beforeAll(async () => {
  await initCsvEngine();
  setCsvEngineForTesting('wasm');
});

const X14 = 'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"';
const XM = 'xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"';
const LIST = '{78C0D931-6437-407d-A8EE-F0AAD7539E65}';
const TIE = '{B025F937-C7B1-47D3-B67F-A62EFF666E3E}';

const values = rowsXml(
  Array.from({ length: 9 }, (_, r) => Array.from({ length: 4 }, (_, c) => `<c><v>${r * 4 + c}</v></c>`)),
);
const block = (sqref: string, rules: string): string =>
  `<conditionalFormatting sqref="${sqref}">${rules}</conditionalFormatting>`;
const later = (...blocks: Array<readonly [sqref: string, rules: string]>): string =>
  `<extLst><ext ${X14} uri="${LIST}"><x14:conditionalFormattings>${blocks
    .map(
      ([sqref, rules]) =>
        `<x14:conditionalFormatting ${XM}>${rules}<xm:sqref>${sqref}</xm:sqref></x14:conditionalFormatting>`,
    )
    .join('')}</x14:conditionalFormattings></ext></extLst>`;
const tied = (id: string): string => `<extLst><ext ${X14} uri="${TIE}"><x14:id>${id}</x14:id></ext></extLst>`;

const RED = { textColor: '#9c0006' };
const read = (more: string, book: Partial<TestBook> = {}) =>
  readBook({
    sheets: [{ name: 'S', xml: values + more }],
    styles: '<cellXfs><xf/></cellXfs><dxfs><dxf><font><color rgb="FF9C0006"/></font></dxf></dxfs>',
    ...book,
  });

/** The rules of the file from the first to count on. */
async function rulesIn(more: string, book: Partial<TestBook> = {}): Promise<CellConditionalFormat[]> {
  const { first, losses } = await read(more, book);
  expect(losses).toEqual([]);
  return [...first.conditionalFormats].reverse();
}

describe('conditional formats of an .xlsx file', () => {
  it('are for several ranges, with formulas for the first cell of them all', async () => {
    const formula = '<formula>$A2&gt;B$2</formula>';
    const [cf] = await rulesIn(
      block(
        'B4:B6 C2',
        `<cfRule type="expression" dxfId="0" priority="1" stopIfTrue="1">${formula}</cfRule>`,
      ),
    );
    expect(cf).toEqual({
      ...{ top: 1, left: 1, bottom: 5, right: 2 },
      areas: [
        { top: 3, left: 1, bottom: 5, right: 1 },
        { top: 1, left: 2, bottom: 1, right: 2 },
      ],
      stop: true,
      rule: { kind: 'formula', formula: '=$A2>B$2', style: RED },
    });
  });

  it('keep to the cells the sheet has, and go on with rows added below', async () => {
    const [cf] = await rulesIn(
      block(
        'Z1 A3:A1048576',
        '<cfRule type="expression" dxfId="0" priority="1"><formula>A1=B1</formula></cfRule>',
      ),
    );
    expect(cf).toEqual({
      ...{ top: 2, left: 0, bottom: 8, right: 0, toEnd: true },
      // Written for A1, the first cell of the two ranges together.
      rule: { kind: 'formula', formula: '=A3=B3', style: RED },
    });
  });

  it('are known by their formulas, whatever is said beside them', async () => {
    const rule = (type: string, formula: string, more = ''): string =>
      `<cfRule type="${type}" dxfId="0" priority="1" ${more}><formula>${formula}</formula></cfRule>`;
    const one = async (type: string, formula: string, more = ''): Promise<ConditionalFormatRule> =>
      (await rulesIn(block('B2:B5', rule(type, formula, more))))[0].rule;
    const text = 'operator="containsText" text="old"';
    expect(await one('containsText', 'NOT(ISERROR(SEARCH("new",B2)))', text)).toMatchObject({ text: 'new' });
    expect(await one('containsText', 'NOT(ISERROR(SEARCH($D$1,B2)))', text)).toMatchObject({ text: '=$D$1' });
    expect(await one('containsText', 'NOT(ISERROR(SEARCH("a",C2)))', text)).toMatchObject({
      ...{ kind: 'formula', formula: '=NOT(ISERROR(SEARCH("a",C2)))' },
    });
    expect(await one('beginsWith', 'LEFT(B2,2)="ab"', 'text="ab"')).toMatchObject({
      ...{ kind: 'text', operator: 'beginsWith', text: 'ab' },
    });
    expect(await one('beginsWith', 'LEFT(B2,3)="ab"', 'text="ab"')).toMatchObject({ kind: 'formula' });
    expect(await one('containsBlanks', 'LEN(TRIM(B2))=0')).toMatchObject({ kind: 'content', holds: 'blank' });
    expect(await one('containsBlanks', 'LEN(TRIM(C2))=0')).toMatchObject({ kind: 'formula' });
  });

  it('are rules without a formula too', async () => {
    const [text, blank, top, average] = await rulesIn(
      block(
        'B2:B5',
        '<cfRule type="beginsWith" priority="1" operator="beginsWith" text="ab"/>' +
          '<cfRule type="notContainsBlanks" priority="2"/><cfRule type="top10" priority="3"/>' +
          '<cfRule type="aboveAverage" priority="4" aboveAverage="0" stdDev="1"/>',
      ),
    );
    expect(text.rule).toEqual({ kind: 'text', operator: 'beginsWith', text: 'ab', style: {} });
    expect(blank.rule).toEqual({ kind: 'content', holds: 'notBlank', style: {} });
    expect(top.rule).toEqual({ kind: 'rank', from: 'top', count: 10, style: {} });
    expect(average.rule).toEqual({ kind: 'average', side: 'below', deviations: 1, style: {} });
  });

  it('have bars of the first kind, and what later versions add to them', async () => {
    const bar = (id: string, priority: number): string =>
      `<cfRule type="dataBar" priority="${priority}"><dataBar><cfvo type="min"/><cfvo type="num" val="9"/><color rgb="FF638EC6"/></dataBar>${id && tied(id)}</cfRule>`;
    const [first, second, attributes] = await rulesIn(
      block('A1:A5', bar('', 1)) +
        block('B1:B5', bar('{1}', 2)) +
        later([
          'B1:B5',
          '<x14:cfRule type="dataBar" id="{1}"><x14:dataBar minLength="0" maxLength="100" border="1" negativeBarBorderColorSameAsPositive="0" direction="rightToLeft">' +
            '<x14:cfvo type="autoMin"/><x14:cfvo type="num"><xm:f>9</xm:f></x14:cfvo><x14:borderColor rgb="FF000001"/>' +
            '<x14:negativeFillColor rgb="FFFF0000"/><x14:negativeBorderColor rgb="FF000002"/><x14:axisColor rgb="FF000003"/></x14:dataBar></x14:cfRule>',
        ]) +
        // Some programs write the limits of the later settings as attributes.
        block('C1:C5', bar('{2}', 3)) +
        later([
          'C1:C5',
          '<x14:cfRule type="dataBar" id="{2}"><x14:dataBar><x14:cfvo type="percent" value="5"/><x14:cfvo type="num" value="8"/></x14:dataBar></x14:cfRule>',
        ]),
    );
    expect(attributes.rule).toMatchObject({
      min: { type: 'percent', value: '5' },
      max: { type: 'number', value: '8' },
    });
    expect(first.rule).toEqual({
      ...{ kind: 'dataBar', min: { type: 'min' }, max: { type: 'number', value: '9' }, color: '#638ec6' },
      ...{ axis: 'none', gradient: true, shortest: 10, longest: 90 },
    });
    expect(second.rule).toEqual({
      ...{ kind: 'dataBar', min: { type: 'auto' }, max: { type: 'number', value: '9' }, color: '#638ec6' },
      ...{ gradient: true, border: '#000001', negativeColor: '#ff0000', negativeBorder: '#000002' },
      ...{ axisColor: '#000003', fromRight: true },
    });
  });

  it('stand in the later list alone when they name another worksheet or have its icons', async () => {
    const icon = (set: string, id: number): string => `<x14:cfIcon iconSet="${set}" iconId="${id}"/>`;
    const limit = (value: number): string => `<x14:cfvo type="percent"><xm:f>${value}</xm:f></x14:cfvo>`;
    const book = await read('', {
      sheets: [
        {
          name: 'S',
          xml:
            values +
            block('A1:A3', '<cfRule type="duplicateValues" dxfId="0" priority="2"/>') +
            later(
              [
                'B2:B3',
                '<x14:cfRule type="cellIs" priority="1" operator="lessThan" id="{2}"><xm:f>Other!$B$2</xm:f><x14:dxf><font><b/><color rgb="FFFF0000"/></font></x14:dxf></x14:cfRule>',
              ],
              [
                'C1:C9',
                `<x14:cfRule type="iconSet" priority="3" id="{3}"><x14:iconSet iconSet="3Stars" showValue="0" custom="1">${limit(0)}${limit(20)}${limit(40)}` +
                  `${icon('NoIcons', 0)}${icon('3Flags', 1)}${icon('5Boxes', 4)}</x14:iconSet></x14:cfRule>`,
              ],
              [
                'D1:D9',
                '<x14:cfRule type="containsText" priority="4" operator="containsText" id="{4}"><xm:f>NOT(ISERROR(SEARCH($A$1,D1)))</xm:f><xm:f>$A$1</xm:f></x14:cfRule>',
              ],
            ),
        },
        { name: 'Other', xml: '<sheetData/>' },
      ],
    });
    expect(book.losses).toEqual([]);
    expect(book.first.conditionalFormats.map(({ rule }) => rule).reverse()).toEqual([
      {
        ...{ kind: 'compare', operator: 'lessThan', value1: '=Other!$B$2' },
        style: { bold: true, textColor: '#ff0000' },
      },
      { kind: 'repeat', which: 'duplicate', style: RED },
      {
        ...{ kind: 'iconSet', set: '3Stars', iconOnly: true },
        limits: [
          { type: 'percent', value: '20' },
          { type: 'percent', value: '40' },
        ],
        icons: [null, { set: '3Flags', index: 1 }, { set: '5Boxes', index: 4 }],
      },
      { kind: 'text', operator: 'contains', text: '=$A$1', style: {} },
    ]);
  });

  it('are reported when they are of an unknown kind or read another file', async () => {
    const { first, losses } = await read(
      block('A1:A3', '<cfRule type="sparkle" priority="1"/>') +
        block(
          'B1',
          '<cfRule type="cellIs" priority="2" operator="equal"><formula>[1]S!A1</formula></cfRule>',
        ) +
        block(
          'C1',
          '<cfRule type="iconSet" priority="3"><iconSet iconSet="9Moons"><cfvo type="max"/></iconSet></cfRule>',
        ),
    );
    expect(first.conditionalFormats).toEqual([]);
    expect(losses).toEqual(['conditionalFormat: 3 at S!A1']);
  });
});

// ----- New files -----

function bookWith(rules: CellConditionalFormat[]): RsfDocument {
  const doc = RsfDocument.empty('book.rsf', 8, 5, 'Rules');
  doc.setCell(7, 4, '1');
  doc.insertSheetAt(1, doc.createWorksheet('Other one', 9, 2));
  doc.setConditionalFormatsOn(undefined, rules);
  return doc;
}

async function written(rules: CellConditionalFormat[]) {
  const made = (await exportWorkbook(bookWith(rules), {
    ...{ font: 'Arial', values: true, toPng: () => Promise.resolve(null) },
    look: () => ({ wrap: false, gridlines: true, zoom: 1, font: null }),
  }))!;
  const parts = partsOf(made.bytes);
  const xml = parts['xl/worksheets/sheet1.xml'];
  return {
    losses: made.losses.map(({ kind, count, cell }) => `${kind}: ${count} at ${cell}`),
    main: xml.match(/<conditionalFormatting.*<\/conditionalFormatting>/)?.[0] ?? '',
    later: xml.match(/<extLst><ext [^>]*uri="\{78C0.*<\/extLst>/)?.[0] ?? '',
    back: opened(await importXlsx(made.bytes, 'book.xlsx', 'ja')),
  };
}

const at = { top: 1, left: 1, bottom: 5, right: 1 };

describe('conditional formats written to an .xlsx file', () => {
  it('come back as they were, each kind of them', async () => {
    const rules = everyRule();
    const { back, losses } = await written(rules);
    expect(losses).toEqual([]);
    expect(back.losses).toEqual([]);
    expect(back.first.conditionalFormats).toEqual(rules);
  });

  it('have the formulas that other applications go by', async () => {
    const style = {};
    const { main } = await written([
      { ...at, rule: { kind: 'period', period: 'today', style } },
      { ...at, rule: { kind: 'content', holds: 'error', style } },
      { ...at, rule: { kind: 'text', operator: 'beginsWith', text: 'a"b', style } },
      {
        ...at,
        stop: true,
        rule: { kind: 'compare', operator: 'lessThan', value1: '0', numbersOnly: true, style },
      },
    ]);
    const rule = (attrs: string, formula: string): string =>
      block('B2:B6', `<cfRule ${attrs}><formula>${formula}</formula></cfRule>`);
    expect(main).toBe(
      rule('type="expression" priority="1" stopIfTrue="1"', 'AND(ISNUMBER(B2),B2&lt;0)') +
        rule(
          'type="beginsWith" priority="2" operator="beginsWith" text="a&quot;b"',
          'LEFT(B2,LEN(&quot;a&quot;&quot;b&quot;))=&quot;a&quot;&quot;b&quot;',
        ) +
        rule('type="containsErrors" priority="3"', 'ISERROR(B2)') +
        rule('type="timePeriod" priority="4" timePeriod="today"', 'FLOOR(B2,1)=TODAY()'),
    );
  });

  it('go to the later list where the first one cannot hold them, and a bar to both', async () => {
    const { main, later: more } = await written([
      { ...at, rule: { kind: 'dataBar', min: { type: 'auto' }, max: { type: 'auto' }, color: '#638ec6' } },
      { ...at, rule: { kind: 'formula', formula: "='Other one'!A1=1", style: RED } },
    ]);
    const id = '{5EF7A1E5-0000-4000-8000-000000000002}';
    expect(main).toBe(
      block(
        'B2:B6',
        `<cfRule type="dataBar" priority="2"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar>${tied(id)}</cfRule>`,
      ),
    );
    expect(more.match(/<x14:cfRule.*?<\/x14:cfRule>/g)).toEqual([
      '<x14:cfRule type="expression" priority="1" id="{5EF7A1E5-0000-4000-8000-000000000001}"><xm:f>\'Other one\'!A1=1</xm:f><x14:dxf><font><color rgb="FF9C0006"/></font></x14:dxf></x14:cfRule>',
      `<x14:cfRule type="dataBar" id="${id}"><x14:dataBar minLength="0" maxLength="100" gradient="0" negativeBarColorSameAsPositive="1">` +
        '<x14:cfvo type="autoMin"/><x14:cfvo type="autoMax"/><x14:axisColor rgb="FF000000"/></x14:dataBar></x14:cfRule>',
    ]);
  });

  it('are left out, and said to be, where the format has no way to say them', async () => {
    const rule = (formula: string): CellConditionalFormat => ({
      ...at,
      rule: { kind: 'formula', formula, style: RED },
    });
    const { losses, main } = await written([
      ...['=SUM({1,2})>B2', '=SUM((A1,A2))>1', '=SUM(A1# )>1', '=1+'].map(rule),
      { ...at, rule: { kind: 'text', operator: 'contains', text: 'x'.repeat(256), style: RED } },
      rule('=B2>1'),
    ]);
    expect(losses).toEqual(['conditionalFormat: 5 at B2']);
    expect(main.match(/<cfRule/g)).toHaveLength(1);
  });

  it('fix the cells a limit names, which is the same for all cells', async () => {
    const { main } = await written([
      {
        ...at,
        rule: {
          kind: 'colorScale',
          stops: [
            { type: 'formula', value: '=MIN(A1:B2,D:D)', color: '#ffffff' },
            { type: 'max', color: '#ff0000' },
          ],
        },
      },
    ]);
    expect(main).toContain('<cfvo type="formula" val="MIN($A$1:$B$2,$D:$D)"/>');
  });
});
