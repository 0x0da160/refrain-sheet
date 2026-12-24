// SPDX-License-Identifier: MIT
/** Operators and functions of single values given ranges and arrays, and arrays written out (`{1,2;3,4}`). */
import { describe, expect, it } from 'vitest';
import { evaluateAstArray, EMPTY_VALUE, functionCompletions, parseFormula } from '../../../src/core/formula';
import { callAtCaret } from '../../../src/core/formula/completion';
import { RsfDocument } from '../../../src/core/rsf/document';
import { formulaTable, shownBy } from '../../support/workbook-values';

const ROWS = [
  ['1', '', 'x'],
  ['2', '', 'x'],
  ['3', '5', 'y'],
];

/** Each line is a formula and the rows it shows, with ` / ` between rows and `|` between columns. */
const answers = (table: string): void => {
  it.each(formulaTable(table))('%s shows %s', (formula, shown) => {
    expect(shownBy(formula, ROWS).join(' / ')).toBe(shown);
  });
};

describe('operators and arrays written out', () => {
  answers(`
    SUM((A1:A3>1)*A1:A3) → 5
    (A1:A3>1)*1 → 0 / 1 / 1
    A1:A3*{1,10} → 1|10 / 2|20 / 3|30
    {1,2}+{10;20;30} → 11|12 / 21|22 / 31|32
    A1:A3*{1;10} → 1 / 20 / #N/A
    -A1:A3 → -1 / -2 / -3
    A1:A3% → 0.01 / 0.02 / 0.03
    C1:C3&"-"&A1:A3 → x-1 / x-2 / y-3
    A1:A3^2>3 → FALSE / TRUE / TRUE
    {1,2;3,4} → 1|2 / 3|4
    {5} → 5
    {"a""b",TRUE;#N/A,-1.5} → a"b|TRUE / #N/A|-1.5
  `);
});

describe('choosing for each cell', () => {
  answers(`
    IF(A1:A3>1,"big","small") → small / big / big
    IF(A1:A3>1,B1:B3) → FALSE / 0 / 5
    IF(A1:A3>1,B1:B3,A1:A3) → 1 / 0 / 5
    IF(A1,A1:A2,1/0) → 1 / 2
    IF(FALSE,1/0,{1,2}) → 1|2
    IFS(A1:A3=1,"one",A1:A3=2,"two") → one / two / #N/A
    SWITCH(C1:C3,"x",A1:A3,"-") → 1 / 2 / -
    CHOOSE({2,1},A1:A3,C1:C3) → x|1 / x|2 / y|3
    IFERROR(1/B1:B3,A1:A3) → 1 / 2 / 0.2
    IFERROR(A1:A3,1/0) → 1 / 2 / 3
  `);
});

describe('totals of what a condition leaves', () => {
  answers(`
    SUM(IF(C1:C3="x",A1:A3)) → 3
    MIN(IF(C1:C3="x",B1:B3)) → 0
    AVERAGE(IF(C1:C3="x",A1:A3)) → 1.5
    COUNT(IF(C1:C3="x",A1:A3)) → 2
    MEDIAN(IF(C1:C3="x",A1:A3)) → 1.5
    SUM(A1:A3>1) → 0
    COUNT(1/(C1:C3="x")) → 2
    SUMPRODUCT(--(C1:C3="x"),A1:A3) → 3
    SUMPRODUCT((C1:C3="x")*(A1:A3>1)*A1:A3) → 2
    SUMPRODUCT(1/COUNTIF(C1:C3,C1:C3)) → 2
    SUM(COUNTIFS(C1:C3,{"x","y"},A1:A3,">1")) → 2
    SUM(SUMIF(C1:C3,{"x","y"},A1:A3)) → 6
    SUMIFS(A1:A3,C1:C3,{"x";"y"}) → 3 / 3
  `);
});

describe('functions of single values', () => {
  answers(`
    VLOOKUP(A1:A3,A1:C3,3,FALSE) → x / x / y
    VLOOKUP(2,A1:C3,{1,3},FALSE) → 2|x
    VLOOKUP("y",IF({1,0},C1:C3,A1:A3),2,FALSE) → 3
    INDEX(A1:A3,MATCH(1,(C1:C3="x")*(A1:A3>1),0)) → 2
    INDEX(A1:C3,{1;3},{1,3}) → 1|x / 3|y
    LOOKUP(2,1/(C1:C3="x"),A1:A3) → 2
    XLOOKUP({3,1},A1:A3,C1:C3) → y|x
    RANK.EQ(A1:A3,A1:A3) → 3 / 2 / 1
    ROUND(A1:A3/3,{0,1}) → 0|0.3 / 1|0.7 / 1|1
    LEFT(C1:C3&"abc",{1,2}) → x|xa / x|xa / y|ya
    LEN(C1:C3) → 1 / 1 / 1
    YEAR(DATE(2024+A1:A3,1,1)) → 2025 / 2026 / 2027
    TEXT(A1:A3,"0.0") → 1.0 / 2.0 / 3.0
  `);
});

describe('SORT by an array of columns', () => {
  answers(`
    SORT(A1:C3,{3,1},{1,-1}) → 2|0|x / 1|0|x / 3|5|y
    SORT(A1:C3,{3,1},-1) → 3|5|y / 2|0|x / 1|0|x
    SORT(A1:C3,{3,1},{1,-1,1}) → #VALUE!
    SORT(A1:C3,{3,9}) → #VALUE!
    SORT(A1:C3,1,0) → #VALUE!
    SORT(A1:C3,1,FALSE) → #VALUE!
    SORT({3,1,2;"a","b","c"},,,TRUE) → 1|2|3 / b|c|a
    SORT({3,1,2;"a","b","c"},2,-1,TRUE) → 2|1|3 / c|b|a
  `);
});

describe('arrays that are not written right', () => {
  it.each(['{}', '{1,2;3}', '{1,,2}', '{A1}', '{1+1}', '{+1}', '{{1}}', '{1', '1}', '{1:2}', '{-"a"}'])(
    '%s is an error',
    (text) => {
      expect(parseFormula(`=${text}`)).toEqual({ ok: false, code: '#ERROR!' });
    },
  );
});

describe('typing an array', () => {
  it('counts the arguments of the call around it', () => {
    const at = (text: string) => callAtCaret(text, text.length);
    expect(at('=VLOOKUP(A1,{1,2;3,4},')).toMatchObject({ info: { name: 'VLOOKUP' }, argIndex: 2 });
    expect(at('=VLOOKUP(A1,{1,2')).toMatchObject({ info: { name: 'VLOOKUP' }, argIndex: 1 });
  });

  it('offers functions after it', () => {
    expect(functionCompletions('={1,2}*SUMP', 11).matches.map(({ name }) => name)).toEqual(['SUMPRODUCT']);
  });
});

describe('how much one array may take', () => {
  const evaluate = (src: string, rows: number) => {
    const parsed = parseFormula(src);
    const sheet = { getCell: () => EMPTY_VALUE, rowCount: rows, columnCount: 3 };
    return parsed.ok ? evaluateAstArray(parsed.ast, sheet) : null;
  };

  it('is as large as the range it is made of', () => {
    expect(evaluate('=A1:A200000+1', 200_000)?.grid).toMatchObject({ rows: 200_000, cols: 1 });
  });

  it('is an error where a column and a row, or a list and a long range, would take too long', () => {
    expect(evaluate('=A1:A200000*TRANSPOSE(A1:A200)', 200_000)?.value).toMatchObject({ code: '#NUM!' });
    expect(evaluate('=COUNTIF(A1:A20000,A1:A20000)', 20_000)?.value).toMatchObject({ code: '#NUM!' });
  });

  it('does not work out thousands of copies that have no room', () => {
    const doc = RsfDocument.empty('t.rsf', 4000, 3);
    for (let row = 0; row < doc.rowCount; row++) {
      doc.setCell(row, 0, String(row));
      doc.setCell(row, 1, '=A:A*2');
    }
    const start = performance.now();
    expect(doc.getDisplayValue(3999, 1)).toBe('#SPILL!');
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
