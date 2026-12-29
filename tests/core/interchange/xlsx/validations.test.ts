// SPDX-License-Identifier: MIT
/** Data validation read from `.xlsx` files, and written into new ones. */
import { beforeAll, describe, expect, it } from 'vitest';
import { initCsvEngine, setCsvEngineForTesting } from '../../../../src/core/csv/engine';
import { exportWorkbook } from '../../../../src/core/interchange/xlsx/export';
import { importXlsx } from '../../../../src/core/interchange/xlsx/import';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { CellValidation, ValidationRule } from '../../../../src/core/workbook/validation/rule';
import { partsOf } from '../../../support/xlsx-edits';
import { opened, readBook, rowsXml, type TestBook } from '../../../support/xlsx-files';

beforeAll(async () => {
  await initCsvEngine();
  setCsvEngineForTesting('wasm');
});

const values = rowsXml(
  Array.from({ length: 9 }, (_, r) => Array.from({ length: 4 }, (_, c) => `<c><v>${r * 4 + c}</v></c>`)),
);
/** A rule that refuses what it does not allow and lets blanks be. */
const dv = (attrs: string, formulas = '', sqref = 'B2'): string =>
  `<dataValidation ${attrs} allowBlank="1" showErrorMessage="1" sqref="${sqref}">${formulas}</dataValidation>`;
const f1 = (text: string): string => `<formula1>${text}</formula1>`;
const f2 = (text: string): string => `<formula2>${text}</formula2>`;

const read = (more: string, book: Partial<TestBook> = {}) =>
  readBook({
    sheets: [{ name: 'S', xml: values + more }],
    ...book,
  });
const list = (rules: string): string => `<dataValidations>${rules}</dataValidations>`;

/** The rules of a file, of which nothing is lost. */
async function rulesIn(rules: string, book: Partial<TestBook> = {}): Promise<readonly CellValidation[]> {
  const { first, losses } = await read(list(rules), book);
  expect(losses).toEqual([]);
  return first.validations;
}
const ruleOf = async (rule: string, book: Partial<TestBook> = {}): Promise<ValidationRule> =>
  (await rulesIn(rule, book))[0].rule;

describe('data validation of an .xlsx file', () => {
  it('has every kind of value with every comparison', async () => {
    expect(await ruleOf(dv('type="whole"', f1('1') + f2('9')))).toEqual({
      ...{ kind: 'integer', operator: 'between', value1: '1', value2: '9' },
    });
    expect(await ruleOf(dv('type="decimal" operator="notEqual"', f1('-0.5')))).toEqual({
      ...{ kind: 'number', operator: 'notEqual', value1: '-0.5' },
    });
    expect(await ruleOf(dv('type="textLength" operator="lessThan"', f1('LEN($A$1)')))).toEqual({
      ...{ kind: 'textLength', operator: 'lessThan', value1: '=LEN($A$1)' },
    });
    expect(await ruleOf(dv('type="custom"', f1('COUNTIF(B$2:B$9,B2)=1')))).toEqual({
      ...{ kind: 'formula', formula: '=COUNTIF(B$2:B$9,B2)=1' },
    });
  });

  it('has dates and times as they are typed, or as numbers when they are none exactly', async () => {
    const date = dv('type="date" operator="notBetween"', f1('46023') + f2('46023.5'));
    expect(await ruleOf(date)).toMatchObject({ value1: '2026-01-01', value2: '2026-01-01 12:00' });
    const old = { before: '<workbookPr date1904="1"/>' };
    expect(await ruleOf(dv('type="date" operator="equal"', f1('44561')), old)).toMatchObject({
      value1: '2026-01-01',
    });
    const time = dv('type="time"', f1('0.375') + f2('0.70001'));
    expect(await ruleOf(time)).toMatchObject({ value1: '09:00', value2: '0.70001' });
    expect(await ruleOf(dv('type="time" operator="greaterThanOrEqual"', f1('0')))).toEqual({ kind: 'time' });
  });

  it('has lists written out, in cells and under a name', async () => {
    expect(await ruleOf(dv('type="list"', f1('"a, b,,a,1"')))).toEqual({
      ...{ kind: 'list', values: ['a', 'b', '1'] },
    });
    expect(await ruleOf(dv('type="list"', f1('$D$2:$D$4')))).toEqual({
      ...{ kind: 'source', formula: '=$D$2:$D$4' },
    });
    const names = {
      after: '<definedNames><definedName name="Kinds">S!$C$1:$C$3</definedName></definedNames>',
    };
    const { first } = await read(list(dv('type="list"', f1('Kinds'))), names);
    expect(first.validations[0].rule).toEqual({ kind: 'source', formula: '=Kinds' });
    const indirect = dv('type="list"', f1('INDIRECT("D"&amp;ROW())'));
    expect(await ruleOf(indirect)).toEqual({ kind: 'source', formula: '=INDIRECT("D"&ROW())' });
  });

  it('has a list whose values have commas from the element of later versions', async () => {
    const written =
      '<mc:AlternateContent xmlns:x12ac="http://schemas.microsoft.com/office/spreadsheetml/2011/1/ac" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
      '<mc:Choice Requires="x12ac"><x12ac:list>1,"2,3", 4 ,"say ""hi"""</x12ac:list></mc:Choice>' +
      '<mc:Fallback><formula1>"1,2,3,4"</formula1></mc:Fallback></mc:AlternateContent>';
    expect(await ruleOf(dv('type="list"', written))).toEqual({
      ...{ kind: 'list', values: ['1', '2,3', '4', 'say "hi"'] },
    });
  });

  it('finds the cells of a table whose column name has a line break', async () => {
    const table =
      '<table id="1" name="T" displayName="T" ref="A1:B9"><tableColumns count="2"><tableColumn id="1" name="a"/><tableColumn id="2" name="two_x000a_lines"/></tableColumns></table>';
    const { first, doc } = await readBook({
      sheets: [
        {
          name: 'S',
          xml: `${values}${list(dv('type="list"', f1('Lines'), 'D2'))}`,
          rels: [['t', 'table', '../tables/table1.xml']],
        },
      ],
      after: '<definedNames><definedName name="Lines">T[two\r\nlines]</definedName></definedNames>',
      parts: { 'xl/tables/table1.xml': table },
    });
    expect(first.validations[0]?.rule).toEqual({ kind: 'source', formula: '=Lines' });
    expect(doc.names.list).toMatchObject([{ name: 'Lines', formula: '=S!$B$2:$B$9' }]);
  });

  it('are for several ranges, down to the last row, with formulas for the first cell of them all', async () => {
    const [own] = await rulesIn(dv('type="custom"', f1('A2&gt;0'), 'C4:C6 A2:A1048576 XFD1'));
    expect(own).toEqual({
      ...{ top: 1, left: 0, bottom: 8, right: 2, toEnd: true },
      areas: [
        { top: 3, left: 2, bottom: 5, right: 2 },
        { top: 1, left: 0, bottom: 8, right: 0 },
      ],
      // The first cell of the three is A1.
      rule: { kind: 'formula', formula: '=A3>0' },
    });
  });

  it('say what they do beside allowing values', async () => {
    const words = 'errorTitle="No" error="a_x000a_b&#10;c" promptTitle="Yes" prompt="&lt;any&gt;"';
    const [warns, hides, tells] = await rulesIn(
      `<dataValidation type="whole" errorStyle="warning" ${words} showInputMessage="1" showErrorMessage="1" sqref="A1">${f1('1')}${f2('2')}</dataValidation>` +
        `<dataValidation type="list" allowBlank="1" showDropDown="1" prompt="unseen" sqref="A2">${f1('"a"')}</dataValidation>` +
        `<dataValidation showInputMessage="1" showErrorMessage="1" prompt="Hello" sqref="A3"/>`,
    );
    expect(warns).toMatchObject({
      required: true,
      reaction: 'warning',
      error: { title: 'No', text: 'a\nb\nc' },
      prompt: { title: 'Yes', text: '<any>' },
    });
    expect(hides).toEqual({
      ...{ top: 1, left: 0, bottom: 1, right: 0 },
      rule: { kind: 'list', values: ['a'] },
      reaction: 'none',
      hidesList: true,
    });
    expect(tells).toMatchObject({ rule: { kind: 'any' }, prompt: { text: 'Hello' } });
    // One that allows everything and says nothing is no rule, and nobody misses it.
    expect(await rulesIn(dv('type="none"'))).toEqual([]);
  });

  it('are told apart from what the app has nothing like', async () => {
    const { first, losses } = await read(
      list(
        dv('type="list"', f1('[1]Sheet1!$A$1:$A$3')) +
          dv('type="later"', f1('1')) +
          dv('type="whole" operator="like"', f1('1')) +
          dv('type="whole" operator="equal"'),
      ),
    );
    expect(first.validations).toEqual([]);
    expect(losses).toEqual(['validation: 4 at S!B2']);
  });
});

// ----- New files -----

const AREA = { top: 1, left: 1, bottom: 5, right: 1 };
const own = (rule: ValidationRule, more: Partial<CellValidation> = {}): CellValidation => ({
  ...AREA,
  rule,
  ...more,
});

async function written(rules: CellValidation[]) {
  const doc = RsfDocument.empty('t.rsf', 9, 4);
  doc.setCell(8, 3, 'x');
  doc.setValidationsOn(undefined, rules);
  const { bytes, losses } = (await exportWorkbook(doc, {
    font: 'Arial',
    values: false,
    look: () => ({ wrap: false, gridlines: true, font: null, colWidths: [] }),
  }))!;
  const xml = partsOf(bytes)['xl/worksheets/sheet1.xml'];
  return { xml, losses, back: opened(await importXlsx(bytes, 'back.rsf', 'en')) };
}

describe('data validation in a new .xlsx file', () => {
  it('is read back the same, of every kind', async () => {
    const rules: CellValidation[] = [
      own({ kind: 'any' }, { prompt: { title: 'A & "B"', text: 'one\ntwo_x0041_\u000bthree <4>' } }),
      own({ kind: 'list', values: ['x', '1', 'say "hi"'] }, { hidesList: true }),
      own({ kind: 'list', values: ['x, y', 'z', 'a "b", c'] }, { required: true }),
      own({ kind: 'source', formula: '=$D$1:$D$3' }, { reaction: 'warning' }),
      own({ kind: 'formula', formula: '=B2<>A2' }, { reaction: 'none', error: { text: 'x' } }),
      own({ kind: 'number' }),
      own({ kind: 'integer' }),
      own({ kind: 'date' }),
      own({ kind: 'time' }),
      own({ kind: 'number', operator: 'between', value1: '-1.5', value2: '=$D$2' }),
      own({ kind: 'integer', operator: 'notBetween', value1: '1', value2: '2' }, { reaction: 'information' }),
      own({ kind: 'date', operator: 'equal', value1: '2026-01-05' }),
      own({ kind: 'date', operator: 'greaterThan', value1: '=TODAY()-7' }),
      own({ kind: 'time', operator: 'lessThanOrEqual', value1: '17:30' }),
      own({ kind: 'textLength', operator: 'greaterThanOrEqual', value1: '2' }),
    ].map((rule, i) => ({ ...rule, left: i % 4, right: i % 4, top: i, bottom: i }));
    const doc = RsfDocument.empty('t.rsf', 20, 4);
    doc.setValidationsOn(undefined, rules);
    const { bytes, losses } = (await exportWorkbook(doc, {
      font: 'Arial',
      values: false,
      look: () => ({ wrap: false, gridlines: true, font: null, colWidths: [] }),
    }))!;
    expect(losses).toEqual([]);
    const back = opened(await importXlsx(bytes, 'back.rsf', 'en'));
    // A rule reaches down to the last row in the sheet that is read, which ends where its cells do.
    const says = (all: readonly CellValidation[]) =>
      all.map(({ top, left, bottom: _b, right: _r, toEnd: _e, ...rest }) => ({ top, left, ...rest }));
    expect(says(back.first.validations)).toEqual(says(rules));
  });

  it('has a value with a comma in both of the ways applications read', async () => {
    const { xml, losses } = await written([own({ kind: 'list', values: ['1', '2,3'] })]);
    expect(losses).toEqual([]);
    expect(xml).toContain(
      '<mc:Choice Requires="x12ac"><x12ac:list>1,&quot;2,3&quot;</x12ac:list></mc:Choice>' +
        '<mc:Fallback><formula1>&quot;1,2,3&quot;</formula1></mc:Fallback>',
    );
  });

  it('writes the words of a message once escaped', async () => {
    const { xml } = await written([own({ kind: 'any' }, { prompt: { text: 'a "b" & c' } })]);
    expect(xml).toContain('prompt="a &quot;b&quot; &amp; c"');
  });

  it('gives each cell to the last rule for it only', async () => {
    const { back } = await written([
      own({ kind: 'formula', formula: '=B2>0' }),
      own({ kind: 'number' }, { top: 1, bottom: 2 }),
    ]);
    expect(back.first.validations).toMatchObject([
      { top: 3, bottom: 5, rule: { kind: 'formula', formula: '=B4>0' } },
      { top: 1, bottom: 2, rule: { kind: 'number' } },
    ]);
  });

  it('says which rules other applications would refuse the file for', async () => {
    const long = 'x'.repeat(300);
    const { losses, xml } = await written([
      own({ kind: 'list', values: [long] }, { left: 0, right: 0 }),
      own({ kind: 'formula', formula: `=B2<>"${long}"` }),
      own({ kind: 'formula', formula: '=SUM({1,2})=B2' }, { left: 2, right: 2 }),
    ]);
    expect(xml).not.toContain('dataValidation');
    expect(losses).toMatchObject([{ kind: 'validation', count: 3 }]);
  });
});
