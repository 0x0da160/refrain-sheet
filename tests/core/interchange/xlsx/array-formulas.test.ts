// SPDX-License-Identifier: MIT
/** Formulas over ranges in an `.xlsx` file: which are arrays there, and which mean one cell of each range. */
import { describe, expect, it } from 'vitest';
import { withOneCells } from '../../../../src/core/interchange/xlsx/one-cell';
import { formulaTable } from '../../../support/workbook-values';
import { OpenXlsx } from '../../../support/xlsx-edits';
import { rowsXml, type TestSheet, TYPES, typesXml, xlsxFile } from '../../../support/xlsx-files';

const n = (value: number): string => `<c><v>${value}</v></c>`;
const s = (value: string): string => `<c t="inlineStr"><is><t>${value}</t></is></c>`;
const f = (formula: string, value: number | string, attrs = ''): string => {
  const type = typeof value === 'string' ? (value.startsWith('#') ? ' t="e"' : ' t="str"') : '';
  return `<c${type}><f${attrs}>${formula}</f><v>${value}</v></c>`;
};

const open = async (...sheets: TestSheet[]): Promise<OpenXlsx> =>
  OpenXlsx.open(await xlsxFile({ sheets, parts: { [TYPES]: typesXml(sheets.length) } }));
const openRows = (...rows: string[][]): Promise<OpenXlsx> => open({ name: 'S', xml: rowsXml(rows) });

describe('a range where a formula takes one value', () => {
  // As the formula of C5.
  it.each(
    formulaTable(`
      A:A*2 → =A5*2
      $A$1:$A$9*B1:B9 → =$A5*B5
      1:1&"x" → =C1&"x"
      $A$2:$E$2+1 → =C$2+1
      $A$2:$A$2+1 → =$A$2+1
      (A1:A9)*2 → =(A5)*2
      -'My "S"'!$B:$B → =-'My "S"'!$B5
      SUM(A1:A9) → =SUM(A1:A9)
      SUM(A1:A9*2) → =SUM(A5*2)
      LEN(A1:A9)&"A1:A9" → =LEN(A5)&"A1:A9"
      VLOOKUP(A:A,A1:B9,2,FALSE) → =VLOOKUP(A5,A1:B9,2,FALSE)
      COUNTIF(A:A,A:A) → =COUNTIF(A:A,A5)
      IF(A1:A9>1,B1:B9,0) → =IF(A5>1,B5,0)
      SUM(IF(A1>1,B1:B9,D1:D9)) → =SUM(IF(A1>1,B1:B9,D1:D9))
      SUMPRODUCT((A1:A9>1)*B1:B9) → =SUMPRODUCT((A1:A9>1)*B1:B9)
      SUMPRODUCT(IF(A1:A9>1,1,0)) → =SUMPRODUCT(IF(A5>1,1,0))
      MATCH(1,INDEX((A1:A9="x")*(B1:B9="y"),0),0) → =MATCH(1,INDEX((A1:A9="x")*(B1:B9="y"),0),0)
      LOOKUP(2,1/(A1:A9="x"),B1:B9) → =LOOKUP(2,1/(A1:A9="x"),B1:B9)
      ROW(A1:A9) → =ROW(A1:A9)
      SUM(LARGE(A1:A9,{1,2})) → =SUM(LARGE(A1:A9,{1,2}))
      A1:B9*2 → =@A1:B9*2
      A6:A9*2 → =@A6:A9*2
    `),
  )('%s means %s', (formula, means) => {
    expect(String(withOneCells(formula, 4, 2))).toBe(means);
  });

  it('is read as its cell, which then counts again when it changes', async () => {
    const book = await openRows(
      [n(1), f('A:A*2', 2), f('A1:A3+10', 11, ' t="shared" ref="C1:C3" si="0"')],
      [n(2), f('A:A*2', 4), f('', 12, ' t="shared" si="0"')],
      [n(3), f('A:A*2', 6), f('', 13, ' t="shared" si="0"')],
    );
    const shown = (): string[][] =>
      [0, 1, 2].map((row) => [1, 2].map((col) => book.doc.activeSheet.getValue(row, col)));
    expect(shown()).toEqual([
      ['=A1*2', '=A1+10'],
      ['=A2*2', '=A2+10'],
      ['=A3*2', '=A3+10'],
    ]);
    expect(await book.losses()).toEqual([]);
    book.type({ A2: '7' });
    const saved = await book.save();
    // The formula stays as the file has it, with the result it has now.
    expect(saved.cells()).toContain('<f>A:A*2</f><v>14</v>');
    expect(saved.cells()).toContain('<v>17</v>');
  });

  it('says that one value is meant where there is no such cell', async () => {
    const book = await openRows([n(1), n(2), n(3)], [n(4), n(5), f('A1:B2*2', '#VALUE!')]);
    expect(book.doc.activeSheet.getValue(1, 2)).toBe('=@A1:B2*2');
    expect(book.doc.getDisplayValue(1, 2)).toBe('#VALUE!');
    expect(await book.losses()).toEqual([]);
  });
});

describe('array formulas of a file', () => {
  const rows = [
    [
      s('x'),
      n(1),
      f('SUM((A1:A3="x")*B1:B3)', 4, ' t="array" ref="C1"'),
      f('B1:B3*{1,10}', 1, ' t="array" ref="D1:E3"'),
      n(10),
    ],
    [s('y'), n(2), f('AVERAGE(IF(A1:A3="x",B1:B3))', 2, ' t="array" ref="C2"'), n(2), n(20)],
    [s('x'), n(3), f('SUMPRODUCT(--(A1:A3="x"),B1:B3)', 4), n(3), n(30)],
  ];

  it('are worked out, and filled in again when what they read changes', async () => {
    const book = await openRows(...rows);
    expect([0, 1, 2].map((row) => book.doc.activeSheet.getValue(row, 2))).toEqual([
      '=SUM((A1:A3="x")*B1:B3)',
      '=AVERAGE(IF(A1:A3="x",B1:B3))',
      '=SUMPRODUCT(--(A1:A3="x"),B1:B3)',
    ]);
    expect(book.doc.activeSheet.getValue(0, 3)).toBe('=B1:B3*{1,10}');
    book.type({ B3: '5' });
    expect(await book.losses()).toEqual([]);
    const saved = await book.save();
    expect(saved.cells()).toContain('<f t="array" ref="C1">SUM((A1:A3="x")*B1:B3)</f><v>6</v>');
    expect(saved.cells()).toContain('<f t="array" ref="C2">AVERAGE(IF(A1:A3="x",B1:B3))</f><v>3</v>');
    expect(saved.cells()).toContain('<c r="E3"><v>50</v></c>');
    const back = await saved.back();
    expect(back.input('D1')).toBe('=B1:B3*{1,10}');
  });

  it('move with rows put in above them', async () => {
    const book = await openRows(...rows);
    expect(book.state.insertRows(book.tab, 0, 1)).toBe(true);
    expect(book.doc.getDisplayValue(3, 4)).toBe('30');
    expect(await book.losses()).toEqual([]);
    expect((await book.save()).cells()).toContain('<f t="array" ref="D2:E4">B2:B4*{1,10}</f>');
  });

  it('are worked out from the cells that others fill', async () => {
    const book = await openRows(
      [n(1), f('A1:A3*10', 10, ' t="array" ref="B1:B3"'), f('B1:B3+1', 11, ' t="array" ref="C1:C3"')],
      [n(2), n(20), n(21)],
      [n(3), n(30), n(31)],
    );
    // Both stay formulas, as what they give is what the file has.
    expect([book.doc.activeSheet.getValue(0, 1), book.doc.activeSheet.getValue(0, 2)]).toEqual([
      '=A1:A3*10',
      '=B1:B3+1',
    ]);
    book.type({ A3: '7', E1: '=SORT(C1:C3,1,-1)' });
    expect(await book.losses()).toEqual([]);
    const saved = await book.save();
    expect(saved.cells()).toContain('<c r="C3"><v>71</v></c>');
    const back = await saved.back();
    expect(back.input('E1')).toBe('=SORT(C1:C3,1,-1)');
    expect(['E1', 'E2', 'E3'].map((ref) => back.shown(ref))).toEqual(['71', '21', '11']);
  });
});

describe('formulas typed over ranges', () => {
  it.each(
    formulaTable(`
      SUM((A1:A3="x")*B1:B3) → array
      SUM(IF(A1:A3="x",B1:B3)) → array
      MATCH(1,(A1:A3="x")*(B1:B3>1),0) → array
      SUM(LEN(A1:A3)) → array
      IF(B1:B3>1,"a","b") → array
      A1:A1 → array
      SUMPRODUCT(IF(A1:A3="x",1,0)) → array
      SUMPRODUCT((A1:A3="x")*B1:B3) → plain
      SUMPRODUCT(--(LEN(A1:A3)>0)) → plain
      LOOKUP(2,1/(A1:A3="x"),B1:B3) → plain
      INDEX((A1:A3="x")*B1:B3,2) → plain
      SUM(IF(B1>1,B1:B3,A1:A3)) → plain
      VLOOKUP(A1,A1:B3,2,FALSE) → plain
      MATCH("y",{"x","y"},0) → plain
    `),
  )('%s is written as an %s formula', async (formula, kind) => {
    const book = await openRows([s('x'), n(1)], [s('y'), n(2)], [s('x'), n(3)]);
    book.type({ D1: formula });
    expect(await book.losses()).toEqual([]);
    const [, attrs] = /<c r="D1"[^>]*><f([^>]*)>/.exec((await book.save()).cells())!;
    expect(attrs.includes('t="array"') ? 'array' : 'plain').toBe(kind);
  });
});
