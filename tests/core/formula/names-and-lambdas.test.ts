// SPDX-License-Identifier: MIT
/** Names inside a formula (`LET`), functions written in one (`LAMBDA`), and what takes them. */
import { describe, expect, it } from 'vitest';
import { RsfDocument } from '../../../src/core/rsf/document';
import { formulaTable, shownBy } from '../../support/workbook-values';

const ROWS = [
  ['1', '10', 'a'],
  ['2', '20', 'b'],
  ['3', '30', 'c'],
];
const shows = (table: string): void => {
  it.each(formulaTable(table))('%s shows %s', (formula, shown) => {
    expect(shownBy(formula, ROWS).join(' / ')).toBe(shown);
  });
};

describe('LET', () => {
  shows(`
    LET(x,2,y,x+1,x*y) → 6
    LET(X,2,x*x) → 4
    LET(x,1,LET(x,x+1,x*10)+x) → 21
    LET(cells,A1:A3,SUM(cells)*ROWS(cells)) → 18
    LET(f,LAMBDA(n,n*2),f(f(3))) → 12
    LET(all,A1:B3,FILTER(all,INDEX(all,0,1)>1)) → 2|20 / 3|30
    LET(x,1/0,5) → 5
    LET(売上,B1:B3,MAX(売上)) → 30
    LET(c,2,c*SUM(A:A)) → 12
  `);
});

describe('LAMBDA', () => {
  shows(`
    LAMBDA(x,x*1.1)(10) → 11
    LAMBDA(a,b,a-b)(5,3) → 2
    LAMBDA(a,[b],IF(ISOMITTED(b),a,a+b))(5) → 5
    LAMBDA(a,[b],IF(ISOMITTED(b),a,a+b))(5,3) → 8
    LAMBDA(a,b,a-b)(5) → #VALUE!
    LAMBDA(a,a)(1,2) → #VALUE!
    LAMBDA(x,LAMBDA(y,x*y))(3)(4) → 12
    LAMBDA(x,x) → #CALC!
    LAMBDA(7)() → 7
  `);

  it('that calls itself without end stops with an error', () => {
    expect(shownBy('=LET(f,LAMBDA(me,n,me(me,n+1)),f(f,1))')).toEqual(['#NUM!']);
    expect(shownBy('=LET(f,LAMBDA(me,n,IF(n<2,1,n*me(me,n-1))),f(f,10))')).toEqual(['3628800']);
  });
});

describe('functions that take a function', () => {
  shows(`
    MAP(A1:A3,LAMBDA(x,x*x)) → 1 / 4 / 9
    MAP(A1:A3,B1:B3,LAMBDA(x,y,x+y)) → 11 / 22 / 33
    BYROW(A1:B3,LAMBDA(row,SUM(row))) → 11 / 22 / 33
    BYCOL(A1:B3,LAMBDA(col,MAX(col))) → 3|30
    BYROW(A1:B3,SUM) → 11 / 22 / 33
    REDUCE(100,A1:A3,LAMBDA(total,x,total+x)) → 106
    REDUCE(,A1:A3,LAMBDA(total,x,total*x)) → 6
    SCAN(0,A1:A3,LAMBDA(total,x,total+x)) → 1 / 3 / 6
    SCAN("",C1:C3,LAMBDA(text,x,text&x)) → a / ab / abc
    MAKEARRAY(2,3,LAMBDA(r,c,r*10+c)) → 11|12|13 / 21|22|23
    BYROW(A1:B3,LAMBDA(row,row)) → #CALC! / #CALC! / #CALC!
    MAP(A1:A3,5) → #VALUE!
    MAKEARRAY(0,3,LAMBDA(r,c,1)) → #VALUE!
  `);
});

describe('cells named by operators', () => {
  shows(`
    SUM(A1:B2 B1:C3) → 30
    A1:A3 B1:B3 → #NULL!
    SUM((A1:A2,B3)) → 33
    AREAS((A1:A2,B3)) → 2
    SUM(@A1:A3) → 1
    @B1:B3 → 10
    SUM(A1:INDEX(A1:A3,2)) → 3
  `);

  it('take in all an array fills, also when it grows', () => {
    const doc = RsfDocument.empty('t.rsf', 12, 6);
    doc.setCell(0, 0, '3');
    doc.setCell(0, 1, '=SEQUENCE(A1)');
    doc.setCell(0, 2, '=SUM(B1#)');
    doc.setCell(1, 2, '=ROWS(B1#)');
    doc.setCell(2, 2, '=SUM(A1#)');
    const shown = (): string[] => [0, 1, 2].map((row) => doc.getDisplayValue(row, 2));
    expect(shown()).toEqual(['6', '3', '#REF!']);
    doc.setCell(0, 0, '5');
    expect(shown()).toEqual(['15', '5', '#REF!']);
  });

  it('take in the same cells of several worksheets', () => {
    const doc = RsfDocument.empty('t.rsf', 5, 5, 'Jan');
    for (const [index, name] of ['Feb', 'Mar 2', 'Total'].entries()) {
      doc.insertSheetAt(index + 1, doc.createWorksheet(name, 5, 5));
    }
    doc.sheets.slice(0, 3).forEach((sheet, index) => doc.setCellOn(sheet.id, 0, 0, String(10 ** index)));
    const total = doc.sheets[3];
    doc.setCellOn(total.id, 0, 0, "=SUM('Jan:Mar 2'!A1)");
    doc.setCellOn(total.id, 0, 1, "=MAX('Jan:Mar 2'!A1:B2)-AVERAGE('Mar 2:Jan'!A1)");
    doc.setCellOn(total.id, 0, 2, "='Jan:Mar 2'!A1");
    const shown = (): string[] => [0, 1, 2].map((col) => doc.getSheetDisplayValue(total.id, 0, col));
    expect(shown()).toEqual(['111', '63', '#VALUE!']);
    doc.setCellOn(doc.sheets[1].id, 0, 0, '20');
    expect(shown().slice(0, 1)).toEqual(['121']);
  });
});
