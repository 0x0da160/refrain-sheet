// SPDX-License-Identifier: MIT
/**
 * What the functions of ranges and arrays answer: statistics, finance,
 * lookups, and arrays given another order or shape.
 */
import { describe, expect, it } from 'vitest';
import { formulaTable, shownBy } from '../../support/workbook-values';

type Rows = readonly (readonly string[])[];

/** The values of an array are written `a|b / c|d`: its cells and its rows. */
const answers = (table: string, rows?: Rows): void => {
  it.each(formulaTable(table))('%s shows %s', (formula, shown) => {
    expect(shownBy(formula, rows).join(' / ')).toBe(shown);
  });
};

/** `values` down one column per list. */
const columns = (...lists: readonly (readonly (string | number)[])[]): string[][] =>
  Array.from({ length: Math.max(...lists.map((list) => list.length)) }, (_row, r) =>
    lists.map((list) => String(list[r] ?? '')),
  );

describe('ranks and spreads', () => {
  answers(
    `
    LARGE(A1:A9,1) → 9
    LARGE(A1:A9,3) → 5
    SMALL(A1:A9,2) → 2
    LARGE(A1:A9,9) → #NUM!
    SMALL(A1:A9,0) → #NUM!
    SUM(LARGE(A1:A9,SEQUENCE(3))) → 21
    PERCENTILE.INC(B1:B4,0.3) → 1.9
    PERCENTILE.INC(B1:B4,1.1) → #NUM!
    PERCENTILE.EXC(B1:B4,0.3) → 1.5
    PERCENTILE.EXC(B1:B4,0.1) → #NUM!
    QUARTILE.INC(C1:C8,1) → 3.5
    QUARTILE.EXC(C1:C8,1) → 2.5
    QUARTILE.INC(C1:C8,5) → #NUM!
    ROUND(TRIMMEAN(D1:D11,0.2),6) → 3.777778
    ROUND(GEOMEAN(E1:E7),6) → 5.476987
    ROUND(HARMEAN(E1:E7),6) → 5.028376
    HARMEAN(B1:B4,0) → #NUM!
    GEOMEAN(B1:B4,-1) → #NUM!
    ROUND(AVEDEV(E1:E7),6) → 2.285714
    DEVSQ(F1:F7) → 48
    MAXA(G1:G4) → 1
    MINA(G1:G4) → 0
    AVERAGEA(G1:G4) → 0.375
    RANK.AVG(94,H1:H8) → 4
    RANK.AVG(89,H1:H8) → 6.5
    RANK.AVG(88,H1:H8,1) → 1
  `,
    columns(
      [3, 5, 4, 2, 'text', '', 7, 9, 1],
      [1, 2, 3, 4],
      [1, 2, 4, 7, 8, 9, 10, 12],
      [4, 5, 6, 7, 2, 3, 4, 5, 1, 2, 3],
      [4, 5, 8, 7, 11, 4, 3],
      [4, 5, 8, 7, 11, 4, 3],
      [0.5, '=TRUE', 'text', '=0'],
      [89, 88, 92, 101, 94, 97, 95, 89],
    ),
  );

  it('LARGE counts from 1 at the largest, ignoring texts', () => {
    expect(shownBy('=LARGE(A1:A3,SEQUENCE(3))', columns(['x', 2, 9]))).toEqual(['9', '2', '#NUM!']);
  });
});

describe('two lists together', () => {
  answers(
    `
    ROUND(CORREL(A1:A5,B1:B5),6) → 0.997054
    ROUND(RSQ(A1:A5,B1:B5),6) → 0.994118
    COVARIANCE.P(A1:A5,B1:B5) → 5.2
    COVARIANCE.S(A1:A5,B1:B5) → 6.5
    ROUND(SLOPE(B1:B5,A1:A5),6) → 2.6
    ROUND(INTERCEPT(B1:B5,A1:A5),6) → 1.6
    ROUND(FORECAST.LINEAR(30,B1:B5,A1:A5),6) → 79.6
    CORREL(A1:A5,B1:B4) → #N/A
    CORREL(A1:A1,B1:B1) → #DIV/0!
    SLOPE(B1:B5,C1:C5) → #DIV/0!
    FREQUENCY(A1:A5,D1:D3) → 1 / 2 / 2 / 0
  `,
    columns([3, 2, 4, 5, 6], [9, 7, 12, 15, 17], [1, 1, 1, 1, 1], [2, 4, 6]),
  );
});

describe('money over time', () => {
  answers(`
    ROUND(PMT(0.08/12,10,10000),2) → -1037.03
    ROUND(PMT(0.08/12,10,10000,0,1),2) → -1030.16
    PMT(0,10,1000) → -100
    ROUND(FV(0.06/12,10,-200,-500,1),2) → 2581.4
    ROUND(PV(0.08/12,12*20,500),2) → -59777.15
    ROUND(NPER(0.12/12,-100,-1000,10000,1),6) → 59.673866
    ROUND(IPMT(0.1/12,1,36,8000),2) → -66.67
    ROUND(PPMT(0.1/12,1,24,2000),2) → -75.62
    IPMT(0.1,4,3,8000) → #NUM!
    SLN(30000,7500,10) → 2250
    SLN(30000,7500,0) → #DIV/0!
    ROUND(RATE(48,-200,8000),6) → 0.007701
    RATE(10,100,1000) → #NUM!
    PMT("x",1,1) → #VALUE!
  `);
  const flows = [
    ['-70000', '-10000', '=DATE(2008,1,1)'],
    ['12000', '2750', '=DATE(2008,3,1)'],
    ['15000', '4250', '=DATE(2008,10,30)'],
    ['18000', '3250', '=DATE(2009,2,15)'],
    ['21000', '2750', '=DATE(2009,4,1)'],
    ['26000', '', ''],
  ];
  answers(
    `
    ROUND(NPV(0.1,-10000,3000,4200,6800),2) → 1188.44
    ROUND(NPV(0.08,A2:A6)+A1,2) → 1390.96
    ROUND(IRR(A1:A5),6) → -0.021245
    ROUND(IRR(A1:A6),6) → 0.086631
    ROUND(IRR(A1:A3,-0.1),6) → -0.443507
    IRR(A2:A6) → #NUM!
    ROUND(XNPV(0.09,B1:B5,C1:C5),2) → 2086.65
    ROUND(XIRR(B1:B5,C1:C5,0.1),6) → 0.373363
    XNPV(0.09,B1:B5,C1:C4) → #NUM!
  `,
    flows,
  );
});

describe('lookups', () => {
  const rows = [
    ['Axles', 'Bearings', 'Bolts', '10', 'a'],
    ['4', '4', '9', '20', 'b'],
    ['5', '7', '10', '30', 'c'],
    ['6', '8', '11', '40', 'd'],
  ];
  answers(
    `
    HLOOKUP("Axles",A1:C4,2,TRUE) → 4
    HLOOKUP("Bearings",A1:C4,3,FALSE) → 7
    HLOOKUP("B",A1:C4,3,TRUE) → 5
    HLOOKUP("Bo*",A1:C4,4,FALSE) → 11
    HLOOKUP("Nuts",A1:C4,2,FALSE) → #N/A
    HLOOKUP("Axles",A1:C4,5,FALSE) → #REF!
    LOOKUP(25,D1:D4,E1:E4) → b
    LOOKUP(5,D1:D4,E1:E4) → #N/A
    LOOKUP(99,D1:E4) → d
    XMATCH(30,D1:D4) → 3
    XMATCH(25,D1:D4) → #N/A
    XMATCH(25,D1:D4,-1) → 2
    XMATCH(25,D1:D4,1) → 3
    XMATCH("B*",A1:C1,2) → 2
    XMATCH("B*",A1:C1,2,-1) → 3
    XLOOKUP(25,D1:D4,E1:E4,"none",-1) → b
    XLOOKUP(45,D1:D4,E1:E4,"none",1) → none
    ROWS(A1:C4) → 4
    COLUMNS(A1:C4) → 3
    ROWS(SEQUENCE(3,2)) → 3
    CHOOSE(2,A1,B1,C1) → Bearings
    CHOOSE(4,A1,B1,C1) → #VALUE!
    SUM(CHOOSE(1,A2:C2,A3:C3)) → 17
    ADDRESS(2,3) → $C$2
    ADDRESS(2,3,2) → C$2
    ADDRESS(2,3,4) → C2
    ADDRESS(2,3,2,FALSE) → R2C[3]
    ADDRESS(2,3,1,TRUE,"Set up") → 'Set up'!$C$2
    ADDRESS(0,3) → #VALUE!
    MAXIFS(D1:D4,E1:E4,"<>d") → 30
    MINIFS(D1:D4,D1:D4,">15",E1:E4,"<>b") → 30
    MAXIFS(D1:D4,E1:E4,"z") → 0
  `,
    rows,
  );
});

describe('arrays in another order or shape', () => {
  const rows = [
    ['b', '3', '1'],
    ['a', '1', '2'],
    ['c', '3', ''],
  ];
  answers(
    `
    TRANSPOSE(A1:B3) → b|a|c / 3|1|3
    SORTBY(A1:A3,B1:B3) → a / b / c
    SORTBY(A1:B3,B1:B3,-1,A1:A3,-1) → c|3 / b|3 / a|1
    SORTBY(A1:C1,A2:C2,-1) → b|1|3
    SORTBY(A1:A3,B1:B2) → #VALUE!
    SORTBY(A1:A3,B1:B3,2) → #VALUE!
    VSTACK(A1:B1,A3:B3) → b|3 / c|3
    VSTACK(A1:B1,"x") → b|3 / x|#N/A
    HSTACK(A1:A2,C1:C2) → b|1 / a|2
    HSTACK(A1:A2,"x") → b|x / a|#N/A
    TAKE(A1:B3,2) → b|3 / a|1
    TAKE(A1:B3,-1) → c|3
    TAKE(A1:B3,,-1) → 3 / 1 / 3
    TAKE(A1:B3,0) → #CALC!
    DROP(A1:B3,2) → c|3
    DROP(A1:B3,-1,1) → 3 / 1
    DROP(A1:B3,3) → #CALC!
    CHOOSEROWS(A1:B3,3,1,-2) → c|3 / b|3 / a|1
    CHOOSECOLS(A1:B3,-1,1) → 3|b / 1|a / 3|c
    CHOOSECOLS(A1:B3,3) → #VALUE!
    CHOOSEROWS(A1:B3,0) → #VALUE!
    CHOOSECOLS(A1:B3,{2,1}) → 3|b / 1|a / 3|c
    CHOOSEROWS(A1:B3,{3;1},2) → c|3 / b|3 / a|1
    CHOOSEROWS(A1:B3,SEQUENCE(2)) → b|3 / a|1
    CHOOSECOLS(A1:B3,{1,3}) → #VALUE!
    CHOOSECOLS(A1:B3,"x") → #VALUE!
    CHOOSECOLS(A1:B3,{1,#N/A}) → #N/A
    TOCOL(A1:B2) → b / 3 / a / 1
    TOCOL(A1:B2,,TRUE) → b / a / 3 / 1
    TOROW(C1:C3,1) → 1|2
    TOROW(HSTACK(A1:A2,"x"),2) → b|x|a
    TOCOL(A1:B2,4) → #VALUE!
    SUM(TOROW(B1:C3)) → 10
  `,
    rows,
  );

  it('counts every cell a stack would have before it makes one', () => {
    expect(shownBy('=ROWS(VSTACK(SEQUENCE(1,1000),SEQUENCE(100000)))')).toEqual(['#NUM!']);
  });
});
