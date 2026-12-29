// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  type FormulaScope,
  columnIndexes,
  type TableInfo,
  translateFormula,
} from '../../../../src/core/interchange/xlsx/read/formula';
import { storedFormula } from '../../../../src/core/interchange/xlsx/write/formula';

const TABLE: TableInfo = {
  sheet: 'Data',
  top: 0,
  left: 0,
  bottom: 5,
  right: 2,
  headerRows: 1,
  totalRows: 1,
  columns: columnIndexes(['Item', 'Qty', 'Unit price']),
};
const NAMES: Record<string, string> = {
  rate: "'Set up'!$B$1",
  tax: '0.1',
  loop: 'loop+1',
  sales: 'Data!$B$2:$B$5',
};
const SCOPE: FormulaScope = {
  sheet: 'Data',
  sheetName: (name) =>
    ['Data', 'Set up', '売上', '2024_plan'].find((s) => s.toLowerCase() === name.toLowerCase()) ?? null,
  definedName: (name) => NAMES[name.toLowerCase()] ?? null,
  table: (name) => (name.toLowerCase() === 'orders' ? TABLE : null),
  tableAt: (row, col) => (row <= TABLE.bottom && col <= TABLE.right ? TABLE : null),
  kept: () => null,
};
const read = (src: string, row = 2, col = 0): string => {
  const result = translateFormula(src, SCOPE, row, col);
  return result.ok ? result.src : result.reason;
};

describe('formulas read from a file', () => {
  it.each([
    ['SUM(A1:B2)', '=SUM(A1:B2)'],
    ['_xlfn.XLOOKUP(A1,B:B,C:C)', '=XLOOKUP(A1,B:B,C:C)'],
    ['_xlfn._xlws.SORT(A1:A3)', '=SORT(A1:A3)'],
    ['_xlfn._xlws.SORT(A1:B3,2,-1)', '=SORT(A1:B3,2,-1)'],
    ['SORT(A1:B3,2,1)&SORT(D1:D3)', '=SORT(A1:B3,2,1)&SORT(D1:D3)'],
    ['SORT(A1:B3,2,IF(D1,1,-1))', '=SORT(A1:B3,2,IF(D1,1,-1))'],
    ['SORT(A1:B3,2,D1)', '=SORT(A1:B3,2,D1)'],
    ['SORT(A1:C3,1,1,TRUE)', '=SORT(A1:C3,1,1,TRUE)'],
    ['CONCATENATE(A1,"x")', '=CONCATENATE(A1,"x")'],
    ['VAR(A1:A9)+_xlfn.VAR.P(A1:A9)', '=VAR(A1:A9)+VAR.P(A1:A9)'],
    ['_xlfn.CEILING.PRECISE(A1)&FLOOR(A1,2)', '=CEILING.PRECISE(A1)&FLOOR(A1,2)'],
    ['_xlfn.LET(_xlpm.x,A1,_xlpm.x*2)', '=LET(x,A1,x*2)'],
    ['_xlfn.LAMBDA(_xlpm.x,_xlop.y,_xlpm.x+1)(A1)', '=LAMBDA(x,[y],x+1)(A1)'],
    ['_xlfn.BYROW(A1:B3,_xleta.SUM)', '=BYROW(A1:B3,SUM)'],
    [
      '_xlfn.GROUPBY(A1:A3,B1:B3,_xlfn.HSTACK(_xleta.SUM,_xleta.COUNT),,0)',
      '=GROUPBY(A1:A3,B1:B3,HSTACK(SUM,COUNT),,0)',
    ],
    ['_xlfn.REGEXTEST(A1,"^\\d+$")', '=REGEXTEST(A1,"^\\d+$")'],
    ['SUM(_xlfn._TRO_ALL(A1:B9))', '=SUM(A1.:.B9)'],
    ['_xlfn._TRO_LEADING($A:$B)&_xlfn._TRO_TRAILING(Data!1:9)', '=$A.:$B&Data!1:.9'],
    ['_xlfn._TRO_TRAILING(OFFSET(A1,0,0,9))', '=TRIMRANGE(OFFSET(A1,0,0,9),2,2)'],
    // Some software writes the sign of a formula, too, and no quotes where they are needed.
    ['=A1+1', '=A1+1'],
    ['2024_plan!A1+売上!B1', "='2024_plan'!A1+'売上'!B1"],
    ['_xlfn.FORECAST.ETS.STAT(B2:B9,A2:A9,8)', '=FORECAST.ETS.STAT(B2:B9,A2:A9,8)'],
    ['SUM(_xlfn.ANCHORARRAY(A1))', '=SUM(A1#)'],
    ['_xlfn.SINGLE(A1:A3)+1', '=@A1:A3+1'],
    ['SUM(@A1:A3)', '=SUM(@A1:A3)'],
    ['SUM(A1:B2 B1:C3)+SUM((A1,B2))', '=SUM(A1:B2 B1:C3)+SUM((A1,B2))'],
    ["SUM('Data:Set up'!A1)", "=SUM('Data:Set up'!A1)"],
    ['SUM(Data:売上!A1:B2)', "=SUM('Data:売上'!A1:B2)"],
    ['_xlfn._xlws.SORTBY(A1:A3,B1:B3)', '=SORTBY(A1:A3,B1:B3)'],
    ["'Set up'!B1*2", "='Set up'!B1*2"],
    ['売上!B1*2', "='売上'!B1*2"],
    ['A1&"[Book2]x!"', '=A1&"[Book2]x!"'],
    ['50%+2^3', '=50%+2^3'],
    ['1.5E3+A1', '=1.5E3+A1'],
    ['IF(A1="","",A1)', '=IF(A1="","",A1)'],
  ])('%s', (src, expected) => {
    expect(read(src)).toBe(expected);
  });

  it('puts cells and constants in place of defined names', () => {
    expect(read('A1*Rate')).toBe("=A1*'Set up'!$B$1");
    expect(read('A1*Tax')).toContain('0.1');
    expect(read('SUM(Sales)')).toContain('$B$2:$B$5');
    expect(read('A1*Missing')).toBe('=A1*Missing'); // #NAME? in both, until something is named so
    expect(read('Loop')).toBe('unsupported');
  });

  it('takes an array written out as it is', () => {
    expect(read('SUM({1,-2.5;"a;}",TRUE})')).toBe('=SUM({1,-2.5;"a;}",TRUE})');
    expect(read('{1,Rate}')).toBe("={1,'Set up'!$B$1}"); // which is no formula, here or there
  });

  it('puts cells in place of table references', () => {
    expect(read('SUM(Orders[Qty])')).toContain('$B$2:$B$5');
    expect(read('Orders[[#This Row],[Qty]]*2')).toContain('$B3');
    expect(read('SUM(Orders[#All])')).toContain('$A$1:$C$6');
    expect(read('SUM(Orders[Nope])')).toBe('unsupported');
  });

  it('puts cells in place of references to the table the formula is in', () => {
    expect(read('SUBTOTAL(109,[Qty])', 5, 1)).toBe('=SUBTOTAL(109,$B$2:$B$5)');
    expect(read('[@Qty]*[@[Unit price]]')).toBe('=$B3*$C3');
    expect(read('[[#This Row],[Qty]]+1')).toBe('=$B3+1');
    expect(read('SUM([])')).toBe('=SUM($A$2:$C$5)');
    expect(read('SUM([[Qty]:[Unit price]])')).toBe('=SUM($B$2:$C$5)');
    expect(read('[@Nope]')).toBe('unsupported');
    // Outside a table there is none the brackets could mean.
    expect(read('SUM([Qty])', 9)).toBe('unsupported');
  });

  it('says why it cannot take a formula over', () => {
    expect(read('[1]Sheet1!A1')).toBe('external');
    expect(read('[1]!Rate*2')).toBe('external');
    expect(read('[Book.xlsx]Data!A1')).toBe('external');
    expect(read("'C:\\data\\[book.xlsx]S'!A1")).toBe('external');
    expect(read('SUM(A1#)')).toBe('unsupported');
    expect(read('SUM(Data:Gone!A1)')).toBe('unsupported');
  });

  it('survives text that is not a formula', () => {
    for (const src of [
      '',
      '"',
      "'",
      '(((((',
      '#',
      '[',
      ']',
      '{',
      '!!',
      '\u0000',
      'A'.repeat(9000),
      '('.repeat(9000),
    ]) {
      expect(() => read(src)).not.toThrow();
    }
  });
});

describe('formulas written to a file', () => {
  const names: Record<string, string> = { data: 'Data', 売上: '売上 (2)', "it's": "it's" };
  const write = (src: string): string | null =>
    storedFormula(src, { sheet: (name) => names[name.toLowerCase()] ?? null, isName: () => false });

  it.each([
    ['=SUM(A1:B2)', 'SUM(A1:B2)'],
    ['=xlookup(a1,b:b,c:c)', '_xlfn.XLOOKUP(A1,B:B,C:C)'],
    ['=SORT(FILTER(A1:A3,B1:B3>0))', '_xlfn._xlws.SORT(_xlfn._xlws.FILTER(A1:A3,B1:B3>0))'],
    ['=SORT(A1:B3,2,-1)', '_xlfn._xlws.SORT(A1:B3,2,-1)'],
    ['=SORT(A1:B3,{1,2},{1,-1})', '_xlfn._xlws.SORT(A1:B3,{1,2},{1,-1})'],
    ['=SORT(A1:B3,2,IF(D1,1,-1))', '_xlfn._xlws.SORT(A1:B3,2,IF(D1,1,-1))'],
    ['=SORT(SORT(A1:B3,1,-1),,D1,TRUE)', '_xlfn._xlws.SORT(_xlfn._xlws.SORT(A1:B3,1,-1),,D1,TRUE)'],
    ['=TEXTJOIN(",",TRUE,A1:A3)', '_xlfn.TEXTJOIN(",",TRUE,A1:A3)'],
    ["='売上'!$A$1", "'売上 (2)'!$A$1"],
    ["='it''s'!A1", "'it''s'!A1"],
    ['=A1&"<b>"', 'A1&"<b>"'],
    ['=#CYCLE!', '#NUM!'],
    ['=1e5', '100000'],
    ['=SUBTOTAL(9,A1:A3)', 'SUBTOTAL(9,A1:A3)'],
    ['=AGGREGATE(9,6,A1:A3)', '_xlfn.AGGREGATE(9,6,A1:A3)'],
    ['=IFNA(FIND("a",A1),0)', '_xlfn.IFNA(FIND("a",A1),0)'],
    ['=SORTBY(A1:A3,B1:B3)', '_xlfn.SORTBY(A1:A3,B1:B3)'],
    ['=TOCOL(VSTACK(A1:B2,D1:E2))', '_xlfn.TOCOL(_xlfn.VSTACK(A1:B2,D1:E2))'],
    ['=NETWORKDAYS.INTL(A1,B1)+WORKDAY(A1,2)', 'NETWORKDAYS.INTL(A1,B1)+WORKDAY(A1,2)'],
    ['=PERCENTILE.EXC(A1:A9,0.5)-LARGE(A1:A9,1)', '_xlfn.PERCENTILE.EXC(A1:A9,0.5)-LARGE(A1:A9,1)'],
    ['=let(x, 1, y, x+1, X*y)', '_xlfn.LET(_xlpm.x, 1, _xlpm.y, _xlpm.x+1, _xlpm.X*_xlpm.y)'],
    [
      '=LAMBDA(x,[y],IF(ISOMITTED(y),x,y))(A1)',
      '_xlfn.LAMBDA(_xlpm.x,_xlop.y,IF(_xlfn.ISOMITTED(_xlpm.y),_xlpm.x,_xlpm.y))(A1)',
    ],
    ['=BYROW(A1:B3,SUM)', '_xlfn.BYROW(A1:B3,_xleta.SUM)'],
    [
      '=GROUPBY(A1:A3,B1:B3,HSTACK(SUM,COUNT),,0)',
      '_xlfn.GROUPBY(A1:A3,B1:B3,_xlfn.HSTACK(_xleta.SUM,_xleta.COUNT),,0)',
    ],
    ['=PIVOTBY(A1:A3,B1:B3,C1:C3,PERCENTOF)', '_xlfn.PIVOTBY(A1:A3,B1:B3,C1:C3,_xleta.PERCENTOF)'],
    ['=SUM(A1#)+SUM(@A1:A3)', 'SUM(_xlfn.ANCHORARRAY(A1))+SUM(_xlfn.SINGLE(A1:A3))'],
    ['=REGEXTEST(A1,"x")', '_xlfn.REGEXTEST(A1,"x")'],
    ['=FORECAST.ETS(A10,B2:B9,A2:A9,1,1)', '_xlfn.FORECAST.ETS(A10,B2:B9,A2:A9,1,1)'],
    ['=SUM(A1:B2 B1:C3)+SUM((A1,B2))', 'SUM(A1:B2 B1:C3)+SUM((A1,B2))'],
    ["=SUM('Data:it''s'!A1:B2)", "SUM('Data:it''s'!A1:B2)"],
    ['=SUM(A1.:.B9)', 'SUM(_xlfn._TRO_ALL(A1:B9))'],
    [
      '=ROWS($A.:$B)&ROWS(Data!1:.9)',
      "ROWS(_xlfn._TRO_LEADING($A:$B))&ROWS(_xlfn._TRO_TRAILING('Data'!1:9))",
    ],
  ])('%s', (src, expected) => {
    expect(write(src)).toBe(expected);
  });

  it('turns a reference to a worksheet that is gone into #REF!', () => {
    expect(write('=Gone!A1+1')).toBe('#REF!+1');
  });

  it('refuses what the format does not allow, so the file still opens', () => {
    expect(write('=COUNTIF(SORT(A1:A3),1)')).toBeNull();
    expect(write('=SUBTOTAL(9,SORT(A1:A3))')).toBeNull();
    expect(write(`=LEN("${'x'.repeat(256)}")`)).toBeNull();
    expect(write(`=${'ABS('.repeat(65)}1${')'.repeat(65)}`)).toBeNull();
    expect(write('=A1048577')).toBeNull();
    expect(write('=SOMENAME+1')).toBeNull();
    expect(write('=SUM(')).toBeNull();
    expect(write(`=${'A1+'.repeat(3000)}1`)).toBeNull();
  });

  it('keeps a function the app does not have, for an application that has it', () => {
    expect(write('=SUBTOTAL(9,A1:A3)')).toBe('SUBTOTAL(9,A1:A3)');
  });

  it.each([
    '=WEBSERVICE("https://example.com/?"&A1)',
    '=webservice ("https://example.com/")',
    '=_xlfn.WEBSERVICE("https://example.com/")',
    '=_xlfn._xlws.IMAGE("https://example.com/a.png")',
    '=IF(A1>0,HYPERLINK("https://example.com/?"&A1,"x"),1)',
    '=RTD("prog","","topic")',
    '=CALL("kernel32","WinExec","JCJ","calc",0)',
    '=REGISTER.ID("a","b")',
    '=EXEC("calc")',
    '=_xll.ADDIN(1)',
    '=IMPORTXML("https://example.com/","//a")',
    '=GOOGLEFINANCE("X")',
    '=CUBEVALUE("connection","[Measures].[x]")',
  ])('leaves out a function that connects or starts a program: %s', (src) => {
    expect(write(src)).toBeNull();
  });

  it('writes HYPERLINK, and nothing else that connects, only where that is allowed', () => {
    const allowed = (src: string): string | null =>
      storedFormula(src, { sheet: () => null, isName: () => false }, { mayLink: true });
    expect(allowed('=IF(A1>0,hyperlink("https://example.com/?"&A1,"x"),1)')).toBe(
      'IF(A1>0,HYPERLINK("https://example.com/?"&A1,"x"),1)',
    );
    expect(allowed('=HYPERLINK(WEBSERVICE("https://example.com/"))')).toBeNull();
    expect(allowed('=_xlfn.HYPERLINK("https://example.com/")')).toBeNull();
  });

  it('comes back as it was', () => {
    for (const src of [
      '=IF(AND(A1>0,B1<>""),TEXT(A1,"yyyy/mm/dd"),"なし")',
      '=SUMIFS(C:C,A:A,"りんご",B:B,">="&E1)',
      '=IFERROR(XLOOKUP(A1,Data!A1:A9,Data!B1:B9),0)',
      '=-A1^2%',
      '=Data!A1:B2',
    ]) {
      const stored = write(src)!;
      const back = read(stored);
      expect(back.replace(/'Data'/g, 'Data')).toBe(src);
    }
  });
});
