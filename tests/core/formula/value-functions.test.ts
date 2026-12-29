// SPDX-License-Identifier: MIT
/**
 * What the functions of single values answer: rounding, arithmetic, texts,
 * kinds of value, dates and working days. Each line is a formula and what it
 * shows; the errors are part of the answer.
 */
import { describe, expect, it } from 'vitest';
import { RsfDocument } from '../../../src/core/rsf/document';
import { formulaTable, shownBy } from '../../support/workbook-values';

const answers = (table: string, rows?: readonly (readonly string[])[]): void => {
  it.each(formulaTable(table))('%s shows %s', (formula, shown) => {
    expect(shownBy(formula, rows)).toEqual([shown]);
  });
};

describe('rounding', () => {
  answers(`
    INT(8.9) → 8
    INT(-8.9) → -9
    TRUNC(-8.96) → -8
    TRUNC(8.96,1) → 8.9
    TRUNC(1234,-2) → 1200
    CEILING(2.5,1) → 3
    CEILING(-2.5,-2) → -4
    CEILING(-2.5,2) → -2
    CEILING(2.5,-2) → #NUM!
    CEILING(0.234,0.01) → 0.24
    CEILING(3,0) → 0
    FLOOR(3.7,2) → 2
    FLOOR(-2.5,-2) → -2
    FLOOR(-2.5,2) → -4
    FLOOR(2.5,-2) → #NUM!
    FLOOR(3,0) → #DIV/0!
    CEILING.MATH(24.3,5) → 25
    CEILING.MATH(6.7) → 7
    CEILING.MATH(-8.1,2) → -8
    CEILING.MATH(-5.5,2,-1) → -6
    FLOOR.MATH(24.3,5) → 20
    FLOOR.MATH(-8.1,2) → -10
    FLOOR.MATH(-5.5,2,-1) → -4
    MROUND(10,3) → 9
    MROUND(-10,-3) → -9
    MROUND(1.3,0.2) → 1.4
    MROUND(5,-2) → #NUM!
    EVEN(1.5) → 2
    EVEN(-1) → -2
    ODD(1.5) → 3
    ODD(0) → 1
    ODD(-2) → -3
    ROUNDDOWN(4.35,2) → 4.35
    ROUNDDOWN(1.1*3,1) → 3.3
    ROUNDUP(1.1*3,1) → 3.3
    ROUNDUP(4.351,2) → 4.36
    ROUNDDOWN(-4.359,2) → -4.35
  `);
});

describe('arithmetic', () => {
  answers(`
    SIGN(-3) → -1
    SQRT(16) → 4
    SQRT(-1) → #NUM!
    POWER(5,2) → 25
    POWER(0,-1) → #DIV/0!
    POWER(-8,0.5) → #NUM!
    ROUND(EXP(1),6) → 2.718282
    LN(EXP(3)) → 3
    LN(0) → #NUM!
    LOG(100) → 2
    LOG(8,2) → 3
    LOG(8,1) → #DIV/0!
    LOG10(1000) → 3
    QUOTIENT(-10,3) → -3
    QUOTIENT(1,0) → #DIV/0!
    COMBIN(8,2) → 28
    COMBIN(2,8) → #NUM!
    PERMUT(100,3) → 970200
    FACT(5) → 120
    FACT(1.9) → 1
    FACT(-1) → #NUM!
    FACT(171) → #NUM!
    GCD(24,36) → 12
    LCM(24,36) → 72
    GCD(5,-1) → #NUM!
    SUMSQ(3,4) → 25
    ROUND(PI(),6) → 3.141593
    ROUND(SIN(PI()/2),9) → 1
    ROUND(COS(RADIANS(60)),9) → 0.5
    ROUND(DEGREES(ATAN2(1,1)),9) → 45
    ATAN2(0,0) → #DIV/0!
    ASIN(2) → #NUM!
    SIGN("x") → #VALUE!
    SIGN(1/0) → #DIV/0!
    SQRT() → #ERROR!
    SQRT(1,2) → #ERROR!
  `);
});

describe('the kind of a value', () => {
  // A1: a number, B1: a text, C1: empty, D1: TRUE, E1: #N/A, F1: #DIV/0!, G1: a formula of an empty text.
  const row = ['5', 'text', '', '=TRUE', '=NA()', '=1/0', '=""'];
  const kinds = (name: string): string =>
    shownBy(`=${name}(A1:G1)`, [row])[0].replace(/TRUE/g, '1').replace(/FALSE/g, '0');

  it.each([
    ['ISNUMBER', '1|0|0|0|0|0|0'],
    ['ISTEXT', '0|1|0|0|0|0|1'],
    ['ISNONTEXT', '1|0|1|1|1|1|0'],
    ['ISBLANK', '0|0|1|0|0|0|0'],
    ['ISLOGICAL', '0|0|0|1|0|0|0'],
    ['ISERROR', '0|0|0|0|1|1|0'],
    ['ISERR', '0|0|0|0|0|1|0'],
    ['ISNA', '0|0|0|0|1|0|0'],
  ])('%s', (name, shown) => {
    expect(kinds(name)).toBe(shown);
  });

  answers(
    `
    ISEVEN(-2.9) → TRUE
    ISODD(A1) → TRUE
    ISODD(B1) → #VALUE!
    N(D1) → 1
    N(B1) → 0
    N(E1) → #N/A
    T(B1) → text
    T(A1)&"-" → -
    IFNA(E1,"none") → none
    IFNA(F1,"none") → #DIV/0!
    IFNA(A1,"none") → 5
    XOR(TRUE,TRUE,TRUE) → TRUE
    XOR(A1>0,D1) → FALSE
    IF(ISBLANK(C1),"empty","-") → empty
  `,
    [row],
  );
});

describe('texts', () => {
  answers(`
    FIND("M","Miriam McGovern") → 1
    FIND("m","Miriam McGovern") → 6
    FIND("M","Miriam McGovern",3) → 8
    FIND("x","abc") → #VALUE!
    FIND("a","abc",0) → #VALUE!
    FIND("",  "abc",2) → 2
    FIND("😀","a😀b") → 2
    SEARCH("e","Statements",6) → 7
    SEARCH("MARGIN","Profit margin") → 8
    SEARCH("p*t","Profit") → 1
    SEARCH("?r","Profit") → 1
    SEARCH("~*","2*3") → 2
    SEARCH("都","東京都") → 3
    TEXTBEFORE("a-b-c","-") → a
    TEXTBEFORE("a-b-c","-",2) → a-b
    TEXTBEFORE("a-b-c","-",-1) → a-b
    TEXTAFTER("a-b-c","-") → b-c
    TEXTAFTER("a-b-c","-",-1) → c
    TEXTAFTER("axbXc","X",1,1) → bXc
    TEXTAFTER("abc","-") → #N/A
    TEXTAFTER("abc","-",1,0,0,"none") → none
    TEXTBEFORE("abc","-",1,0,1) → abc
    CHAR(65) → A
    CHAR(0) → #VALUE!
    CODE("A") → 65
    CODE("") → #VALUE!
    UNICHAR(12354) → あ
    UNICODE("あ") → 12354
    UNICHAR(55296) → #N/A
    CLEAN("a"&CHAR(7)&CHAR(10)&"b") → ab
    PROPER("this is a TITLE") → This Is A Title
    PROPER("2-way o'brien") → 2-Way O'Brien
    EXACT("word","Word") → FALSE
    REPT("ab",3) → ababab
    REPT("ab",-1) → #VALUE!
    REPT("ab",1E9) → #VALUE!
    LENB("abcあ") → 5
    LEFTB("あいう",4) → あい
    LEFTB("あいう",3)&"." → あ .
    RIGHTB("あいう",2) → う
    MIDB("あいう",3,2) → い
    FIXED(1234.567,1) → 1,234.6
    FIXED(1234.567,-1) → 1,230
    FIXED(-1234.567,1,TRUE) → -1234.6
    FIXED(44.332) → 44.33
  `);
});

describe('numbers, dates and times written as text', () => {
  answers(`
    VALUE("1,234.5") → 1234.5
    VALUE("50%") → 0.5
    VALUE("¥1,000") → 1000
    VALUE("(5)") → -5
    VALUE("1.5e3") → 1500
    VALUE("１２３") → 123
    VALUE("12:00") → 0.5
    VALUE("$ 1,000") → 1000
    VALUE("-¥ 20") → -20
    VALUE("- 5") → -5
    "¥ 5"*2 → 10
    VALUE("5 0") → #VALUE!
    VALUE("abc") → #VALUE!
    VALUE("") → #VALUE!
    NUMBERVALUE("2.500,27",",",".") → 2500.27
    NUMBERVALUE("3.5%") → 0.035
    NUMBERVALUE("1.2.3") → #VALUE!
    NUMBERVALUE("") → 0
    DATEVALUE("2026-12-24") → 46380
    DATEVALUE("2026/12/24") → 46380
    DATEVALUE("2026年12月24日") → 46380
    DATEVALUE("令和8年12月24日") → 46380
    DATEVALUE("24 December 2026") → 46380
    DATEVALUE("24-Dec-26") → 46380
    DATEVALUE("Dec 24, 26") → 46380
    YEAR("1-Jan-49") → 2049
    YEAR("1-Jan-50") → 1950
    DATEVALUE("Dec 24 26") → #VALUE!
    DATEVALUE("2026-02-30") → #VALUE!
    DATEVALUE("1/2/26") → #VALUE!
    TIMEVALUE("6:00") → 0.25
    TIMEVALUE("6:00 PM") → 0.75
    TIMEVALUE("25:99") → #VALUE!
  `);
});

describe('dates and times', () => {
  answers(`
    WEEKDAY(DATE(2008,2,14)) → 5
    WEEKDAY(DATE(2008,2,14),2) → 4
    WEEKDAY(DATE(2008,2,14),3) → 3
    WEEKDAY(DATE(2008,2,14),14) → 1
    WEEKDAY(DATE(2008,2,14),4) → #NUM!
    WEEKNUM(DATE(2012,3,9)) → 10
    WEEKNUM(DATE(2012,3,9),2) → 11
    WEEKNUM(DATE(2016,1,1),21) → 53
    ISOWEEKNUM(DATE(2012,3,9)) → 10
    HOUR(0.75) → 18
    MINUTE(TIME(12,45,30)) → 45
    SECOND(TIME(4,48,18)) → 18
    TIME(12,0,0) → 0.5
    TIME(27,0,0) → 0.125
    DAYS(DATE(2021,3,15),DATE(2021,2,1)) → 42
    DAYS360(DATE(2011,1,1),DATE(2011,12,31)) → 360
    DAYS360(DATE(2011,1,30),DATE(2011,2,1)) → 1
    ROUND(YEARFRAC(DATE(2012,1,1),DATE(2012,7,30)),8) → 0.58055556
    ROUND(YEARFRAC(DATE(2012,1,1),DATE(2012,7,30),1),8) → 0.57650273
    ROUND(YEARFRAC(DATE(2012,1,1),DATE(2012,7,30),3),8) → 0.57808219
    YEARFRAC(DATE(2012,1,1),DATE(2012,7,30),5) → #NUM!
  `);
});

describe('working days', () => {
  const holidays = [
    ['=DATE(2008,10,1)', '=DATE(2012,11,22)', '2012-11-22'],
    ['=DATE(2008,11,26)'],
    ['=DATE(2008,12,4)'],
    ['=DATE(2009,1,21)'],
    ['=""'],
  ];

  answers(
    `
    NETWORKDAYS(DATE(2012,10,1),DATE(2013,3,1)) → 110
    NETWORKDAYS(DATE(2012,10,1),DATE(2013,3,1),B1) → 109
    NETWORKDAYS(DATE(2012,10,1),DATE(2013,3,1),C1) → 109
    NETWORKDAYS(DATE(2013,3,1),DATE(2012,10,1)) → -110
    NETWORKDAYS.INTL(DATE(2006,1,1),DATE(2006,1,31)) → 22
    NETWORKDAYS.INTL(DATE(2006,1,1),DATE(2006,1,31),"0010001") → 22
    NETWORKDAYS.INTL(DATE(2006,1,1),DATE(2006,1,31),11) → 26
    NETWORKDAYS.INTL(DATE(2006,1,1),DATE(2006,1,31),"1111111") → 0
    NETWORKDAYS.INTL(DATE(2006,1,1),DATE(2006,1,31),"001") → #VALUE!
    TEXT(WORKDAY(DATE(2008,10,1),151),"yyyy-mm-dd") → 2009-04-30
    TEXT(WORKDAY(DATE(2008,10,1),151,A2:A6),"yyyy-mm-dd") → 2009-05-05
    TEXT(WORKDAY(DATE(2026,12,21),-1),"yyyy-mm-dd") → 2026-12-18
    WORKDAY.INTL(DATE(2012,1,1),30,0) → #NUM!
    WORKDAY.INTL(DATE(2012,1,1),90,11) → 41013
    WORKDAY.INTL(DATE(2012,1,1),1,"1111111") → #VALUE!
  `,
    holidays,
  );
});

describe('a function of single values given a range', () => {
  const rows = [
    ['apple pie', '1.5', '=DATE(2026,12,21)'],
    ['banana', '2.5', '=C1+1'],
    ['apple tart', '', '=C2+1'],
  ];

  it('answers for each cell', () => {
    expect(shownBy('=ISNUMBER(SEARCH("apple",A1:A3))', rows)).toEqual(['TRUE', 'FALSE', 'TRUE']);
    expect(shownBy('=INT(B1:B3)', rows)).toEqual(['1', '2', '0']);
    expect(shownBy('=POWER(B1:B2,SEQUENCE(2))', rows)).toEqual(['1.5', '6.25']);
    expect(shownBy('=PROPER(A1:B1)', rows)).toEqual(['Apple Pie|1.5']);
  });

  it('answers inside the functions that take an array', () => {
    expect(shownBy('=FILTER(A1:A3,ISNUMBER(SEARCH("apple",A1:A3)))', rows)).toEqual([
      'apple pie',
      'apple tart',
    ]);
    expect(shownBy('=SUMPRODUCT(WEEKDAY(C1:C3,2))', rows)).toEqual(['6']);
    expect(shownBy('=SUM(INT(B1:B3))', rows)).toEqual(['3']);
  });

  it('has no answer where one range is shorter, and answers once for a single cell', () => {
    expect(shownBy('=POWER(B1:B3,SEQUENCE(2))', rows)).toEqual(['1.5', '6.25', '#N/A']);
    expect(shownBy('=INT(B2:B2)', rows)).toEqual(['2']);
  });
});

describe('random numbers', () => {
  const shown = (doc: RsfDocument, col: number): string[] =>
    Array.from({ length: doc.rowCount }, (_cell, row) => doc.getDisplayValue(row, col));

  it('are spread evenly between 0 and 1, and differ from cell to cell', () => {
    const doc = RsfDocument.empty('t.rsf', 2000, 2);
    for (let row = 0; row < doc.rowCount; row++) {
      doc.setCell(row, 0, '=RAND()');
      doc.setCell(row, 1, '=RANDBETWEEN(-1,3)');
    }
    const numbers = shown(doc, 0).map(Number);
    expect(new Set(numbers).size).toBe(2000);
    for (let tenth = 0; tenth < 10; tenth++) {
      const share = numbers.filter((n) => n >= tenth / 10 && n < (tenth + 1) / 10).length;
      expect(share).toBeGreaterThan(130);
      expect(share).toBeLessThan(270);
    }
    expect([...new Set(shown(doc, 1).map(Number))].sort((a, b) => a - b)).toEqual([-1, 0, 1, 2, 3]);
  });

  it('are new when the workbook recalculates, and the same wherever one is read until then', () => {
    const doc = RsfDocument.empty('t.rsf', 3, 2);
    doc.setCell(0, 0, '=RAND()');
    doc.setCell(1, 0, '=A1');
    doc.setCell(2, 0, '=RAND()=RAND()');
    const [first, copy, same] = shown(doc, 0);
    expect(copy).toBe(first);
    expect(same).toBe('FALSE');
    expect(shown(doc, 0)[0]).toBe(first);
  });

  answers(`
    RANDBETWEEN(3,3) → 3
    RANDBETWEEN(2.1,3.9) → 3
    RANDBETWEEN(3,2) → #NUM!
    RANDBETWEEN("x",2) → #VALUE!
  `);
});
