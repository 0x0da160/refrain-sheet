// SPDX-License-Identifier: MIT
/**
 * Behaviour of every worksheet function: normal results, optional arguments,
 * range handling, coercion, invalid arguments, and the documented error value
 * for each failure. Formulas are evaluated through a real workbook, so these
 * exercise the same path the grid does rather than the evaluator in isolation.
 */
import { describe, expect, it } from 'vitest';
import { RsfDocument } from '../../../../src/core/rsf/document';
import { rangeToValueMatrix } from '../../../../src/core/clipboard';
import { exactText } from '../../../../src/core/formula/value';
import { FUNCTION_INFOS, SUPPORTED_FUNCTIONS } from '../../../../src/core/formula';
import type { DisplayLanguageId } from '../../../../src/core/workbook/display-language';

/** Build a worksheet from `{ A1: '…' }` style cell literals. */
function sheet(cells: Record<string, string>, rows = 20, cols = 10): RsfDocument {
  const doc = RsfDocument.empty('t.rsf', rows, cols);
  for (const [ref, value] of Object.entries(cells)) {
    doc.setCell(Number(ref.slice(1)) - 1, ref.charCodeAt(0) - 65, value);
  }
  return doc;
}

/** The displayed value of a cell. */
function at(doc: RsfDocument, ref: string): string {
  return doc.getDisplayValue(Number(ref.slice(1)) - 1, ref.charCodeAt(0) - 65);
}

/** Evaluate a single formula against an optional set of data cells. */
function evaluate(formula: string, data: Record<string, string> = {}): string {
  return at(sheet({ ...data, J20: formula }), 'J20');
}

/** Evaluate a single formula against a workbook stored in the given display language. */
function evaluateInLanguage(formula: string, language: DisplayLanguageId): string {
  const doc = RsfDocument.empty('t.rsf', 20, 10, undefined, language);
  doc.setCell(19, 9, formula);
  return doc.getDisplayValue(19, 9);
}

describe('registry integrity', () => {
  it('exposes one info entry per supported function, sorted and unique', () => {
    expect(FUNCTION_INFOS.map((f) => f.name)).toEqual([...SUPPORTED_FUNCTIONS]);
    expect(new Set(SUPPORTED_FUNCTIONS).size).toBe(SUPPORTED_FUNCTIONS.length);
    expect([...SUPPORTED_FUNCTIONS].sort()).toEqual([...SUPPORTED_FUNCTIONS]);
  });

  it('covers every function named in the task specification', () => {
    const required = [
      'COUNTA',
      'COUNTBLANK',
      'COUNTIF',
      'COUNTIFS',
      'SUMIF',
      'SUMIFS',
      'AVERAGEIF',
      'AVERAGEIFS',
      'AND',
      'OR',
      'NOT',
      'IFERROR',
      'ROUND',
      'ROUNDUP',
      'ROUNDDOWN',
      'ABS',
      'MOD',
      'XLOOKUP',
      'VLOOKUP',
      'INDEX',
      'MATCH',
      'LEFT',
      'RIGHT',
      'MID',
      'LEN',
      'TRIM',
      'CONCAT',
      'TEXTJOIN',
      'SUBSTITUTE',
      'REPLACE',
      'TEXT',
      'UPPER',
      'LOWER',
      'TODAY',
      'NOW',
      'DATE',
      'YEAR',
      'MONTH',
      'DAY',
      'DATEDIF',
      'MEDIAN',
      'MODE.SNGL',
      'STDEV.S',
      'STDEV.P',
      'RANK.EQ',
      'FILTER',
      'UNIQUE',
      'SORT',
      'SEQUENCE',
    ];
    for (const name of required) {
      expect(SUPPORTED_FUNCTIONS, name).toContain(name);
    }
  });

  it('reports a wrong argument count as #ERROR! rather than guessing', () => {
    expect(evaluate('=ABS()')).toBe('#ERROR!');
    expect(evaluate('=ABS(1,2)')).toBe('#ERROR!');
    expect(evaluate('=MID("abc",1)')).toBe('#ERROR!');
    expect(evaluate('=TODAY(1)')).toBe('#ERROR!');
  });
});

describe('counting and conditional aggregation', () => {
  const data = {
    A1: '5',
    A2: '15',
    A3: 'apple',
    A4: '',
    A5: '25',
    B1: '1',
    B2: '2',
    B3: '3',
    B4: '4',
    B5: '5',
    C1: 'x',
    C2: 'y',
    C3: 'x',
    C4: 'x',
    C5: 'y',
  };

  it('COUNTA counts everything that is not blank', () => {
    expect(evaluate('=COUNTA(A1:A5)', data)).toBe('4');
    expect(evaluate('=COUNTA(A1:A5,B1:B5)', data)).toBe('9');
    expect(evaluate('=COUNTA(1,"",TRUE)')).toBe('3'); // "" is a value, not a blank
  });

  it('COUNTBLANK counts blank cells', () => {
    expect(evaluate('=COUNTBLANK(A1:A5)', data)).toBe('1');
    expect(evaluate('=COUNTBLANK(A1:A10)', data)).toBe('6');
  });

  it('COUNTIF applies comparison, text, and wildcard criteria', () => {
    expect(evaluate('=COUNTIF(A1:A5,">10")', data)).toBe('2');
    expect(evaluate('=COUNTIF(A1:A5,">=15")', data)).toBe('2');
    expect(evaluate('=COUNTIF(A1:A5,"<10")', data)).toBe('1');
    expect(evaluate('=COUNTIF(C1:C5,"x")', data)).toBe('3');
    expect(evaluate('=COUNTIF(C1:C5,"<>x")', data)).toBe('2');
    expect(evaluate('=COUNTIF(A1:A5,"app*")', data)).toBe('1');
    expect(evaluate('=COUNTIF(A1:A5,"?????")', data)).toBe('1'); // "apple"
    expect(evaluate('=COUNTIF(A1:A5,"")', data)).toBe('1'); // the blank cell
  });

  it('COUNTIFS requires every criterion and the same shape', () => {
    expect(evaluate('=COUNTIFS(C1:C5,"x",B1:B5,">1")', data)).toBe('2');
    expect(evaluate('=COUNTIFS(C1:C5,"x",B1:B4,">1")', data)).toBe('#VALUE!');
    expect(evaluate('=COUNTIFS(C1:C5,"x")', data)).toBe('3');
  });

  it('SUMIF sums the matching values, with or without a separate range', () => {
    expect(evaluate('=SUMIF(A1:A5,">10")', data)).toBe('40');
    expect(evaluate('=SUMIF(C1:C5,"x",B1:B5)', data)).toBe('8');
    // A range of another size stands for one as large as the first, from its first cell on.
    expect(evaluate('=SUMIF(C1:C5,"x",B1:B4)', data)).toBe('8');
    expect(evaluate('=SUMIF(C1:C5,"x",B1)', data)).toBe('8');
    expect(evaluate('=AVERAGEIF(C1:C5,"x",B1:B2)', data)).toBe('2.66666666666667');
  });

  it('SUMIF follows the cells it adds up beyond the range that is written', () => {
    const doc = RsfDocument.empty('t.rsf', 9, 6);
    const put = (rows: ReadonlyArray<readonly string[]>): void =>
      rows.forEach((row, r) => row.forEach((input, c) => doc.setCell(r, c, input)));
    put([
      ['x', '1', '10', '=SUMIF($A$1:$A$3,"x",B$1)', '=SUMIF($A$1:$A$3,"x",$B$1:$C$1)'],
      ['y', '2', '20', '=SUMIF(A1:A2,"x",B1:B9)', '=SUMIF(A1:B2,"x",B:B)'],
      ['x', '3', '30', '=SUMIF(A2:A3,"x",B2:B9)', '=SUMIF(A:A,"x",B:C)'],
    ]);
    const shown = (): string[] =>
      [0, 1, 2].flatMap((row) => [3, 4].map((col) => doc.getDisplayValue(row, col)));
    expect(shown()).toEqual(['4', '4', '1', '1', '3', '4']);
    doc.setCell(2, 1, '5');
    expect(shown()).toEqual(['6', '6', '1', '1', '5', '6']);
    doc.setCell(1, 0, 'x');
    expect(shown()).toEqual(['8', '8', '3', '3', '7', '8']);
  });

  it('SUMIFS takes the value range first', () => {
    expect(evaluate('=SUMIFS(B1:B5,C1:C5,"x",B1:B5,">1")', data)).toBe('7');
    expect(evaluate('=SUMIFS(B1:B5,C1:C5,"never")', data)).toBe('0');
  });

  it('AVERAGEIF and AVERAGEIFS report #DIV/0! when nothing qualifies', () => {
    expect(evaluate('=AVERAGEIF(C1:C5,"x",B1:B5)', data)).toBe('2.66666666666667');
    expect(evaluate('=AVERAGEIF(C1:C5,"none",B1:B5)', data)).toBe('#DIV/0!');
    expect(evaluate('=AVERAGEIFS(B1:B5,C1:C5,"y")', data)).toBe('3.5');
    expect(evaluate('=AVERAGEIFS(B1:B5,C1:C5,"none")', data)).toBe('#DIV/0!');
  });

  it('passes over an error in a range criteria are tested on, and stops at one that is added up', () => {
    const withError = { ...data, C3: '=1/0' };
    expect(evaluate('=COUNTIF(C1:C5,"x")', withError)).toBe(
      evaluate('=COUNTIF(C1:C5,"x")', { ...data, C3: '' }),
    );
    expect(evaluate('=COUNTIF(C1:C5,"#DIV/0!")', withError)).toBe('1');
    expect(evaluate('=COUNTIFS(C1:C5,"<>#DIV/0!")', withError)).toBe('4');
    expect(evaluate('=SUMIF(C1:C5,"#DIV/0!",B1:B5)', withError)).toBe(evaluate('=B3*1', data));
    expect(evaluate('=SUMIF(C1:C5,"<>",C1:C5)', withError)).toBe('#DIV/0!');
  });

  it('takes the numbers in cells as they are, and converts what the formula holds', () => {
    const cells = { A1: 'apple', A2: '=TRUE', A3: '="5"', A4: '2', A5: '=1/0', B1: '3' };
    for (const [formula, shown] of [
      ['=SUM(A1)', '0'],
      ['=SUM(A2)', '0'],
      ['=SUM(A3)', '0'],
      ['=SUM(A1:A4)', '2'],
      ['=SUM(A1,A2,A3,A4)', '2'],
      ['=SUM(TRUE,"5",A4)', '8'],
      ['=SUM("apple")', '#VALUE!'],
      ['=SUM(A1:A5)', '#DIV/0!'],
      ['=AVERAGE(A1:A4,B1)', '2.5'],
      ['=AVERAGE(A1)', '#DIV/0!'],
      ['=MAX(A2,A1)', '0'],
      ['=MAX(-1,A2)', '-1'],
      ['=PRODUCT(A2:A4,B1)', '6'],
      ['=MEDIAN(A2,A4)', '2'],
      ['=LARGE(A1:A4,1)', '2'],
      ['=AVERAGEA(A1)', '0'],
      ['=MAXA(A2)', '1'],
      ['=SUMSQ(A3,B1)', '9'],
      // A divisor cannot pass over a text as a sum can.
      ['=GCD(A1,A4)', '#VALUE!'],
    ]) {
      expect(evaluate(formula, cells), formula).toBe(shown);
    }
  });

  it('counts the numbers and passes over errors', () => {
    const cells = { A1: 'apple', A2: '=TRUE', A3: '="5"', A4: '2', A5: '=1/0' };
    for (const [formula, shown] of [
      ['=COUNT(A1:A5)', '1'],
      ['=COUNT(A5)', '0'],
      ['=COUNT(A2,A3)', '0'],
      ['=COUNT(1/0,"apple",TRUE,"5",7)', '3'],
      ['=COUNTA(A1:A6)', '5'],
      ['=COUNTA(A5,1/0,"")', '3'],
      ['=COUNTBLANK(A5)', '0'],
      ['=COUNT(NoSheet!A1:A3)', '#REF!'],
      ['=SUBTOTAL(2,A1:A5)', '1'],
      ['=AGGREGATE(9,6,A1:A5)', '2'],
    ]) {
      expect(evaluate(formula, cells), formula).toBe(shown);
    }
  });

  it('takes 0 for an argument left empty', () => {
    expect(evaluate('=AVERAGE(4,)')).toBe('2');
    expect(evaluate('=MAX(,-1)')).toBe('0');
    expect(evaluate('=COUNT(1,)')).toBe('2');
    expect(evaluate('=COUNTA(1,)')).toBe('2');
  });

  it('tells kinds of values apart in criteria', () => {
    const cells = {
      ...{ A1: '1', A2: '=TRUE', A3: '="1"', A4: 'TRUE', A5: '=""', A6: '0', A8: '12', A9: 'a*b' },
      ...{ B1: '1', B2: '2', B3: '4', B4: '8', B5: '16', B6: '32', B7: '64', B8: '128', B9: '256' },
    };
    // The sum says which rows match.
    for (const [criterion, rows] of [
      ['1', [1, 3]],
      ['"1"', [1, 3]],
      ['TRUE', [2, 4]],
      ['"true"', [2, 4]],
      ['">0"', [1, 8]],
      ['"1*"', [3]],
      ['"*"', [3, 4, 5, 9]],
      ['"a~*b"', [9]],
      ['""', [5, 7]],
      ['"="', [7]],
      ['"<>"', [1, 2, 3, 4, 5, 6, 8, 9]],
      // A blank cell given as the criterion is 0.
      ['C1', [6]],
    ] as const) {
      const sum = rows.reduce((total, row) => total + 2 ** (row - 1), 0);
      expect(evaluate(`=SUMIF(A1:A9,${criterion},B1:B9)`, cells), criterion).toBe(String(sum));
      expect(evaluate(`=COUNTIF(A1:A9,${criterion})`, cells), criterion).toBe(String(rows.length));
    }
  });
});

describe('logical functions and error handling', () => {
  it('AND / OR / NOT reduce logical values', () => {
    expect(evaluate('=AND(TRUE,TRUE)')).toBe('TRUE');
    expect(evaluate('=AND(TRUE,FALSE)')).toBe('FALSE');
    expect(evaluate('=OR(FALSE,TRUE)')).toBe('TRUE');
    expect(evaluate('=OR(FALSE,FALSE)')).toBe('FALSE');
    expect(evaluate('=NOT(TRUE)')).toBe('FALSE');
    expect(evaluate('=AND(1>0,2>1)')).toBe('TRUE');
    expect(evaluate('=NOT(0)')).toBe('TRUE'); // numbers coerce, zero is false
  });

  it('AND / OR / NOT propagate errors and reject text', () => {
    expect(evaluate('=AND(TRUE,1/0)')).toBe('#DIV/0!');
    expect(evaluate('=OR(1/0)')).toBe('#DIV/0!');
    expect(evaluate('=NOT("yes")')).toBe('#VALUE!');
    expect(evaluate('=AND("yes")')).toBe('#VALUE!');
  });

  it('IF evaluates only the branch it takes', () => {
    // The untaken branch would be #DIV/0!; lazy evaluation is what makes this
    // the conventional guard idiom rather than a trap.
    expect(evaluate('=IF(TRUE,1,1/0)')).toBe('1');
    expect(evaluate('=IF(FALSE,1/0,2)')).toBe('2');
    expect(evaluate('=IF(1>2,"big")')).toBe('FALSE');
  });

  it('IFERROR substitutes only for an error', () => {
    expect(evaluate('=IFERROR(1/0,"bad")')).toBe('bad');
    expect(evaluate('=IFERROR(6/2,"bad")')).toBe('3');
    expect(evaluate('=IFERROR(1/0,1/0)')).toBe('#DIV/0!');
    // A name nobody knows is an error like others; what is no formula fails as a whole.
    expect(evaluate('=IFERROR(NOSUCH(1),"x")')).toBe('x');
    expect(evaluate('=IFERROR(NOSUCH(1,"x")')).toBe('#ERROR!');
  });
});

describe('math and rounding', () => {
  it('ROUND rounds halves away from zero', () => {
    expect(evaluate('=ROUND(2.5,0)')).toBe('3');
    expect(evaluate('=ROUND(-2.5,0)')).toBe('-3');
    expect(evaluate('=ROUND(2.675,2)')).toBe('2.68');
    expect(evaluate('=ROUND(1234,-2)')).toBe('1200');
    expect(evaluate('=ROUND(1.4)')).toBe('1');
  });

  it('ROUNDUP and ROUNDDOWN move away from and toward zero', () => {
    expect(evaluate('=ROUNDUP(2.1,0)')).toBe('3');
    expect(evaluate('=ROUNDUP(-2.1,0)')).toBe('-3');
    expect(evaluate('=ROUNDDOWN(2.9,0)')).toBe('2');
    expect(evaluate('=ROUNDDOWN(-2.9,0)')).toBe('-2');
    expect(evaluate('=ROUNDDOWN(1.239,2)')).toBe('1.23');
  });

  it('ABS and MOD, with MOD taking the divisor sign', () => {
    expect(evaluate('=ABS(-4.5)')).toBe('4.5');
    expect(evaluate('=MOD(7,3)')).toBe('1');
    expect(evaluate('=MOD(-3,2)')).toBe('1');
    expect(evaluate('=MOD(3,-2)')).toBe('-1');
    expect(evaluate('=MOD(7,0)')).toBe('#DIV/0!');
  });

  it('rejects values that cannot be numbers', () => {
    expect(evaluate('=ABS("apple")')).toBe('#VALUE!');
    expect(evaluate('=ROUND("x",2)')).toBe('#VALUE!');
    expect(evaluate('=ABS(1/0)')).toBe('#DIV/0!');
  });
});

describe('TEXT()', () => {
  it('renders documented numeric format codes', () => {
    expect(evaluate('=TEXT(1234.5,"0")')).toBe('1235'); // rounds, no decimals
    expect(evaluate('=TEXT(1234.5,"0.00")')).toBe('1234.50');
    expect(evaluate('=TEXT(1234567,"#,##0")')).toBe('1,234,567');
    expect(evaluate('=TEXT(1234567.891,"#,##0.00")')).toBe('1,234,567.89');
    expect(evaluate('=TEXT(0.5,"0%")')).toBe('50%');
    expect(evaluate('=TEXT(0.1234,"0.00%")')).toBe('12.34%');
    expect(evaluate('=TEXT(-1234.5,"#,##0.00")')).toBe('-1,234.50');
    expect(evaluate('=TEXT(0,"0.00")')).toBe('0.00');
  });

  it('renders documented date format codes from a date serial', () => {
    expect(evaluate('=TEXT(DATE(2026,7,25),"yyyy-mm-dd")')).toBe('2026-07-25');
    expect(evaluate('=TEXT(DATE(2026,7,25),"yyyy/mm/dd")')).toBe('2026/07/25');
    expect(evaluate('=TEXT(DATE(2026,7,25),"mm/dd/yyyy")')).toBe('07/25/2026');
    expect(evaluate('=TEXT(DATE(2026,7,25),"dd.mm.yyyy")')).toBe('25.07.2026');
    expect(evaluate('=TEXT(DATE(2026,7,25),"yy-mm-dd")')).toBe('26-07-25');
  });

  it("matches date tokens case-insensitively, rendering with this module's own casing", () => {
    expect(evaluate('=TEXT(DATE(2026,7,25),"YYYY-MM-DD")')).toBe('2026-07-25');
    expect(evaluate('=TEXT(DATE(2026,7,25),"Yyyy/Mm/Dd")')).toBe('2026/07/25');
  });

  it('renders ddd/dddd as the English weekday name by default (no stored display language)', () => {
    // 2026-07-25 is a Saturday.
    expect(evaluate('=TEXT(DATE(2026,7,25),"dddd")')).toBe('Saturday');
    expect(evaluate('=TEXT(DATE(2026,7,25),"ddd")')).toBe('Sat');
    expect(evaluate('=TEXT(DATE(2026,7,25),"DDDD")')).toBe('Saturday'); // case-insensitive token match
    expect(evaluate('=TEXT(DATE(2026,7,25),"yyyy-mm-dd dddd")')).toBe('2026-07-25 Saturday');
  });

  it("renders ddd/dddd in the workbook's stored display language", () => {
    expect(evaluateInLanguage('=TEXT(DATE(2026,7,25),"dddd")', 'en')).toBe('Saturday');
    expect(evaluateInLanguage('=TEXT(DATE(2026,7,25),"ddd")', 'en')).toBe('Sat');
    expect(evaluateInLanguage('=TEXT(DATE(2026,7,25),"dddd")', 'ja')).toBe('土曜日');
    expect(evaluateInLanguage('=TEXT(DATE(2026,7,25),"ddd")', 'ja')).toBe('土');
    // Sunday, the start of WEEKDAY_NAMES, in both languages.
    expect(evaluateInLanguage('=TEXT(DATE(2026,7,26),"dddd")', 'en')).toBe('Sunday');
    expect(evaluateInLanguage('=TEXT(DATE(2026,7,26),"dddd")', 'ja')).toBe('日曜日');
  });

  it('pads a number with zeros', () => {
    expect(evaluate('=TEXT(7,"000")')).toBe('007');
    expect(evaluate('=TEXT(-7,"000.0")')).toBe('-007.0');
    expect(evaluate('=TEXT(12345,"000")')).toBe('12345');
  });

  it('draws the rest of the format codes as a cell does', () => {
    expect(evaluate('=TEXT(1234.5,"$0.00")')).toBe('$1234.50');
    expect(evaluate('=TEXT(1234.5,"0.0.0")')).toBe('1234.5.0');
    expect(evaluate('=TEXT(-1234.5,"#,##0;(#,##0)")')).toBe('(1,235)');
    expect(evaluate('=TEXT(1980,"#,##0""円""")')).toBe('1,980円');
    expect(evaluate('=TEXT(1.25,"# ?/?")')).toBe('1 1/4');
    expect(evaluate('=TEXT(12345,"0.00E+00")')).toBe('1.23E+04');
    expect(evaluate('=TEXT(1234,"[DBNum1]General")')).toBe('千二百三十四');
    expect(evaluate('=TEXT(1234.5,"")')).toBe(''); // nothing to show
    expect(evaluate('=TEXT(DATE(2026,7,25),"yyyy-yyyy")')).toBe('2026-2026');
    expect(evaluate('=TEXT(DATE(2026,7,25),"d mmmm yyyy, mmm")')).toBe('25 July 2026, Jul');
  });

  it('returns #VALUE! for an unsupported or malformed format code', () => {
    expect(evaluate('=TEXT(1234.5,"[Reddish]0")')).toBe('#VALUE!'); // no such color
    expect(evaluate('=TEXT(1234.5,"qq0")')).toBe('#VALUE!');
    expect(evaluate('=TEXT(-5,"yyyy-mm-dd")')).toBe('#VALUE!'); // outside the representable date range
  });

  it('shows text as the code shows text, and reads a number or a date in it', () => {
    expect(evaluate('=TEXT("apple","0.00")')).toBe('apple');
    expect(evaluate('=TEXT("apple","0;-0;0;<@>")')).toBe('<apple>');
    expect(evaluate('=TEXT("1,234.5","0.00")')).toBe('1234.50');
    expect(evaluate('=TEXT(A1,"yyyy/m/d")', { A1: '2026-01-02' })).toBe('2026/1/2');
    expect(evaluate('=TEXT(TRUE,"0")')).toBe('TRUE');
    expect(evaluate('=TEXT("apple","qq0")')).toBe('#VALUE!');
  });

  it('propagates a source error', () => {
    expect(evaluate('=TEXT(1/0,"0.00")')).toBe('#DIV/0!');
    expect(evaluate('=TEXT(1234.5,1/0)')).toBe('#DIV/0!');
  });
});

describe('lookup and reference', () => {
  const table = {
    A1: 'ann',
    A2: 'bob',
    A3: 'cid',
    A4: 'dot',
    B1: '10',
    B2: '20',
    B3: '30',
    B4: '40',
    C1: 'x',
    C2: 'y',
    C3: 'z',
    C4: 'w',
  };

  it('XLOOKUP finds exact matches and honours if_not_found', () => {
    expect(evaluate('=XLOOKUP("bob",A1:A4,B1:B4)', table)).toBe('20');
    expect(evaluate('=XLOOKUP("BOB",A1:A4,B1:B4)', table)).toBe('20'); // case-insensitive
    expect(evaluate('=XLOOKUP("zoe",A1:A4,B1:B4)', table)).toBe('#N/A');
    expect(evaluate('=XLOOKUP("zoe",A1:A4,B1:B4,"none")', table)).toBe('none');
  });

  it('XLOOKUP supports wildcards, the next value above or below, and reverse search', () => {
    expect(evaluate('=XLOOKUP("b*",A1:A4,B1:B4,,2)', table)).toBe('20');
    const dupes = { ...table, A3: 'bob' };
    expect(evaluate('=XLOOKUP("bob",A1:A4,B1:B4,,0,-1)', dupes)).toBe('30');
    expect(evaluate('=XLOOKUP("bob",A1:A4,B1:B4,,0,1)', dupes)).toBe('20');
    expect(evaluate('=XLOOKUP("bob",A1:A4,B1:B4,,-1)', table)).toBe('20');
    expect(evaluate('=XLOOKUP(25,B1:B4,A1:A4,,-1)', table)).toBe('bob');
    expect(evaluate('=XLOOKUP(25,B1:B4,A1:A4,,1)', table)).toBe(evaluate('=A3', table));
    expect(evaluate('=XLOOKUP(5,B1:B4,A1:A4,,-1)', table)).toBe('#N/A');
    // Modes that do not exist, and wildcards in a search by halving.
    expect(evaluate('=XLOOKUP("bob",A1:A4,B1:B4,,4)', table)).toBe('#VALUE!');
    expect(evaluate('=XLOOKUP("bob",A1:A4,B1:B4,,0,3)', table)).toBe('#VALUE!');
    expect(evaluate('=XLOOKUP("b*",A1:A4,B1:B4,,2,2)', table)).toBe('#VALUE!');
  });

  it('XLOOKUP and XMATCH search a sorted list by halving', () => {
    const up = { A1: '10', A2: '20', A3: '30', A4: '40' };
    const down = { A1: '40', A2: '30', A3: '20', A4: '10' };
    expect(evaluate('=XLOOKUP(30,A1:A4,A1:A4,,0,2)', up)).toBe('30');
    expect(evaluate('=XLOOKUP(25,A1:A4,A1:A4,"none",0,2)', up)).toBe('none');
    for (const [cells, order] of [
      [up, 2],
      [down, -2],
    ] as const) {
      expect(evaluate(`=XLOOKUP(25,A1:A4,A1:A4,,-1,${order})`, cells)).toBe('20');
      expect(evaluate(`=XLOOKUP(25,A1:A4,A1:A4,,1,${order})`, cells)).toBe('30');
      expect(evaluate(`=XMATCH(5,A1:A4,-1,${order})`, cells)).toBe('#N/A');
      expect(evaluate(`=XMATCH(45,A1:A4,1,${order})`, cells)).toBe('#N/A');
    }
    expect(evaluate('=XMATCH(20,A1:A4,0,-2)', down)).toBe('3');
  });

  it('looks for the last match with errors in between, and for the last number or text', () => {
    const cells = { A1: 'x', A2: 'y', A3: 'x', A4: 'z', B1: '1', B2: '2', B3: '3', B4: '4' };
    expect(evaluate('=LOOKUP(2,1/(A1:A4="x"),B1:B4)', cells)).toBe('3');
    const mixed = { A1: '7', A2: 'a', A3: '5', A4: 'b', A6: '3' };
    expect(evaluate('=LOOKUP(9.9E+307,A1:A8)', mixed)).toBe('3');
    expect(evaluate('=MATCH(REPT("z",9),A1:A8)', mixed)).toBe('4');
  });

  it('take an empty cell for 0, and only XLOOKUP finds one', () => {
    const cells = { A1: '5', A3: '0', B1: 'a', B2: 'b', B3: 'c' };
    expect(evaluate('=VLOOKUP(C1,A1:B3,2,FALSE)', cells)).toBe('c');
    expect(evaluate('=MATCH(C1,A1:A3,0)', cells)).toBe('3');
    expect(evaluate('=MATCH("",A1:A3,0)', cells)).toBe('#N/A');
    expect(evaluate('=XLOOKUP(C1,A1:A3,B1:B3)', cells)).toBe('b');
  });

  it('XLOOKUP rejects a mismatched return array', () => {
    expect(evaluate('=XLOOKUP("bob",A1:A4,B1:B3)', table)).toBe('#VALUE!');
    expect(evaluate('=XLOOKUP("bob",A1:B4,B1:B4)', table)).toBe('#VALUE!'); // 2-D lookup array
  });

  it('VLOOKUP does exact and approximate lookups', () => {
    expect(evaluate('=VLOOKUP("cid",A1:C4,3,FALSE)', table)).toBe('z');
    expect(evaluate('=VLOOKUP("zoe",A1:C4,3,FALSE)', table)).toBe('#N/A');
    expect(
      evaluate('=VLOOKUP(25,A1:B4,2,TRUE)', { A1: '10', A2: '20', A3: '30', B1: 'a', B2: 'b', B3: 'c' }),
    ).toBe('b');
    expect(evaluate('=VLOOKUP("cid",A1:C4,4,FALSE)', table)).toBe('#REF!');
    expect(evaluate('=VLOOKUP("cid",A1:C4,0,FALSE)', table)).toBe('#VALUE!');
  });

  it('MATCH returns 1-based positions', () => {
    expect(evaluate('=MATCH("cid",A1:A4,0)', table)).toBe('3');
    expect(evaluate('=MATCH("zoe",A1:A4,0)', table)).toBe('#N/A');
    // Approximate: the last value not exceeding 25 in an ascending array…
    expect(evaluate('=MATCH(25,A1:A3,1)', { A1: '10', A2: '20', A3: '30' })).toBe('2');
    // …and the last value not below 20 in a descending one.
    expect(evaluate('=MATCH(20,A1:A3,-1)', { A1: '30', A2: '20', A3: '10' })).toBe('2');
    expect(evaluate('=MATCH(25,A1:A3,-1)', { A1: '30', A2: '20', A3: '10' })).toBe('1');
    expect(evaluate('=MATCH("cid",A1:C4,0)', table)).toBe('#VALUE!'); // 2-D
    expect(evaluate('=MATCH("cid",A1:A4,7)', table)).toBe('#VALUE!');
  });

  it('look for the nearest value without a last argument, and for the value itself with an empty one', () => {
    const rising = { A1: '10', A2: '20', A3: '30', B1: 'a', B2: 'b', B3: 'c' };
    expect(evaluate('=VLOOKUP(25,A1:B3,2)', rising)).toBe('b');
    expect(evaluate('=VLOOKUP(25,A1:B3,2,)', rising)).toBe('#N/A');
    expect(evaluate('=VLOOKUP(20,A1:B3,2,)', rising)).toBe('b');
    expect(evaluate('=MATCH(25,A1:A3)', rising)).toBe('2');
    expect(evaluate('=MATCH(25,A1:A3,)', rising)).toBe('#N/A');
    const across = { A1: '10', B1: '20', A2: 'x', B2: 'y' };
    expect(evaluate('=HLOOKUP(15,A1:B2,2)', across)).toBe('x');
    expect(evaluate('=HLOOKUP(15,A1:B2,2,)', across)).toBe('#N/A');
  });

  it('INDEX addresses cells, rows, and columns', () => {
    expect(evaluate('=INDEX(A1:C4,2,3)', table)).toBe('y');
    expect(evaluate('=INDEX(A1:A4,3)', table)).toBe('cid');
    expect(evaluate('=INDEX(A1:A4,9)', table)).toBe('#REF!');
    expect(evaluate('=INDEX(A1:C4,5,1)', table)).toBe('#REF!');
    // INDEX/MATCH, the idiom the two exist for.
    expect(evaluate('=INDEX(B1:B4,MATCH("dot",A1:A4,0))', table)).toBe('40');
  });

  it('looks up across worksheets', () => {
    const doc = RsfDocument.empty('t.rsf', 10, 5);
    const second = doc.createWorksheet('Data');
    doc.insertSheetAt(1, second);
    doc.setCellOn(second.id, 0, 0, 'key');
    doc.setCellOn(second.id, 0, 1, '99');
    doc.setCell(0, 0, '=XLOOKUP("key",Data!A1:A5,Data!B1:B5)');
    expect(at(doc, 'A1')).toBe('99');
  });

  /**
   * VLOOKUP/MATCH/XLOOKUP's exact-match path is served by a cached index
   * (`findExactIndexed` in `src/core/formula/functions/lookup.ts`) once more than one formula
   * cell searches the same range within a revision — the fix for the
   * "VLOOKUP table shared by 2,000 formula cells" cost in
   * `bench/perf.bench.ts`. These cases exercise that cache directly: many
   * formula cells reading the *same* range, so the second and later reads hit
   * the index rather than `findExact`'s linear scan, and must still agree
   * with it exactly.
   */
  describe('exact-match index cache (shared-range VLOOKUP/MATCH/XLOOKUP)', () => {
    /** rows: 0 "ann"/1, 1 "bob"/2, 2 "BOB"/3 (case dup of row 1), 3 "cid"/4, 4 ""/5, 5 blank/6 */
    function dupTable(doc: RsfDocument): void {
      const keys = ['ann', 'bob', 'BOB', 'cid', '', ''];
      for (let r = 0; r < keys.length; r++) {
        if (keys[r] !== '' || r === 4) {
          doc.setCell(r, 0, keys[r]);
        } // row 5's A cell is left entirely unset (truly empty, not "")
        doc.setCell(r, 1, String(r + 1));
      }
    }

    it('many VLOOKUP cells against the same table all agree with a fresh, unshared lookup', () => {
      const doc = RsfDocument.empty('t.rsf', 20, 5);
      dupTable(doc);
      // A case-insensitive needle must resolve to the *first* scan match (row
      // 1, "bob"), never row 2's later "BOB" — the index must preserve
      // findExact's first-match-wins order, not just its first-inserted key.
      doc.setCell(10, 2, '=VLOOKUP("BOB",$A$1:$B$6,2,FALSE)');
      doc.setCell(11, 2, '=VLOOKUP("bob",$A$1:$B$6,2,FALSE)');
      doc.setCell(12, 2, '=VLOOKUP("cid",$A$1:$B$6,2,FALSE)');
      doc.setCell(13, 2, '=VLOOKUP("zoe",$A$1:$B$6,2,FALSE)'); // absent
      doc.setCell(14, 2, '=VLOOKUP("",$A$1:$B$6,2,FALSE)'); // blank needle
      expect(at(doc, 'C11')).toBe('2');
      expect(at(doc, 'C12')).toBe('2');
      expect(at(doc, 'C13')).toBe('4');
      expect(at(doc, 'C14')).toBe('#N/A');
      // An empty cell is not the empty text a formula gives.
      expect(at(doc, 'C15')).toBe('#N/A');
      doc.setCell(5, 0, '=""');
      expect(at(doc, 'C15')).toBe('6');
    });

    it('MATCH and XLOOKUP against the same table agree with VLOOKUP', () => {
      const doc = RsfDocument.empty('t.rsf', 20, 5);
      dupTable(doc);
      doc.setCell(10, 2, '=VLOOKUP("bob",$A$1:$B$6,2,FALSE)');
      doc.setCell(11, 2, '=MATCH("bob",$A$1:$A$6,0)');
      doc.setCell(12, 2, '=XLOOKUP("bob",$A$1:$A$6,$B$1:$B$6)');
      // XLOOKUP's reverse search must still return the *last* case-fold
      // match (row 2, "BOB"), even though the shared index groups both rows
      // under one bucket — this is the reverse-vs-forward split the index
      // must keep.
      doc.setCell(13, 2, '=XLOOKUP("bob",$A$1:$A$6,$B$1:$B$6,,0,-1)');
      expect(at(doc, 'C11')).toBe('2');
      expect(at(doc, 'C12')).toBe('2');
      expect(at(doc, 'C13')).toBe('2');
      expect(at(doc, 'C14')).toBe('3');
    });

    it('a wildcard needle against a shared range still gets a real scan, not the index', () => {
      const doc = RsfDocument.empty('t.rsf', 20, 5);
      dupTable(doc);
      doc.setCell(10, 2, '=VLOOKUP("bob",$A$1:$B$6,2,FALSE)'); // populates the index first
      doc.setCell(11, 2, '=VLOOKUP("b*",$A$1:$B$6,2,FALSE)'); // wildcard: must still find row 1
      doc.setCell(12, 2, '=MATCH("?id",$A$1:$A$6,0)');
      expect(at(doc, 'C11')).toBe('2');
      expect(at(doc, 'C12')).toBe('2');
      expect(at(doc, 'C13')).toBe('4');
    });

    it('a mutation invalidates the cached index instead of returning a stale match', () => {
      const doc = RsfDocument.empty('t.rsf', 20, 5);
      dupTable(doc);
      doc.setCell(10, 2, '=VLOOKUP("cid",$A$1:$B$6,2,FALSE)');
      expect(at(doc, 'C11')).toBe('4'); // builds and caches the index
      doc.setCell(3, 0, 'zzz'); // row 3 ("cid") renamed away
      expect(at(doc, 'C11')).toBe('#N/A'); // must re-scan, not reuse the stale index
      doc.setCell(3, 0, 'cid'); // restore, and add a formula that reads the range again
      doc.setCell(15, 2, '=VLOOKUP("cid",$A$1:$B$6,2,FALSE)');
      expect(at(doc, 'C11')).toBe('4');
      expect(at(doc, 'C16')).toBe('4');
    });

    it('agrees with a brute-force scan over a large table with many duplicate keys', () => {
      // Deterministic (no Math.random(), matching bench/perf.bench.ts's
      // convention): keys cycle through a small alphabet so most values
      // repeat many times, exercising first/last-match selection at scale.
      const rows = 600;
      const alphabet = ['alpha', 'Beta', 'GAMMA', 'delta', 'epsilon'];
      const doc = RsfDocument.empty('t.rsf', rows + 20, 5);
      const keys: string[] = [];
      for (let r = 0; r < rows; r++) {
        const key = alphabet[r % alphabet.length];
        keys.push(key);
        doc.setCell(r, 0, key);
        doc.setCell(r, 1, String(r));
      }
      const range = `$A$1:$B$${rows}`;
      let formulaRow = rows + 1;
      const forwardCells: Array<{ row: number; needle: string }> = [];
      const reverseCells: Array<{ row: number; needle: string }> = [];
      for (const needle of ['alpha', 'BETA', 'gamma', 'DELTA', 'Epsilon', 'missing']) {
        forwardCells.push({ row: formulaRow, needle });
        doc.setCell(formulaRow, 2, `=VLOOKUP("${needle}",${range},2,FALSE)`);
        formulaRow += 1;
        reverseCells.push({ row: formulaRow, needle });
        doc.setCell(formulaRow, 2, `=XLOOKUP("${needle}",$A$1:$A$${rows},$B$1:$B$${rows},,0,-1)`);
        formulaRow += 1;
      }
      const foldedFirst = (needle: string): number => {
        const target = needle.toLowerCase();
        return keys.findIndex((k) => k.toLowerCase() === target);
      };
      const foldedLast = (needle: string): number => {
        const target = needle.toLowerCase();
        for (let i = keys.length - 1; i >= 0; i--) {
          if (keys[i].toLowerCase() === target) {
            return i;
          }
        }
        return -1;
      };
      for (const { row, needle } of forwardCells) {
        const expected = foldedFirst(needle);
        expect(at(doc, `C${row + 1}`)).toBe(expected < 0 ? '#N/A' : String(expected));
      }
      for (const { row, needle } of reverseCells) {
        const expected = foldedLast(needle);
        expect(at(doc, `C${row + 1}`)).toBe(expected < 0 ? '#N/A' : String(expected));
      }
    });
  });
});

describe('statistics', () => {
  const nums = { A1: '1', A2: '2', A3: '2', A4: '10', A5: '7' };

  it('MEDIAN handles odd and even counts', () => {
    expect(evaluate('=MEDIAN(A1:A5)', nums)).toBe('2');
    expect(evaluate('=MEDIAN(A1:A4)', nums)).toBe('2');
    expect(evaluate('=MEDIAN(1,3)')).toBe('2');
    expect(evaluate('=MEDIAN(A6:A9)', nums)).toBe('#NUM!'); // no numbers at all
  });

  it('MODE.SNGL reports #N/A when nothing repeats', () => {
    expect(evaluate('=MODE.SNGL(A1:A5)', nums)).toBe('2');
    expect(evaluate('=MODE.SNGL(1,2,3)')).toBe('#N/A');
  });

  it('STDEV.S needs a sample, STDEV.P accepts one value', () => {
    expect(Number(evaluate('=STDEV.S(2,4,4,4,5,5,7,9)'))).toBeCloseTo(2.13809, 4);
    expect(Number(evaluate('=STDEV.P(2,4,4,4,5,5,7,9)'))).toBeCloseTo(2, 9);
    expect(evaluate('=STDEV.S(5)')).toBe('#DIV/0!');
    expect(evaluate('=STDEV.P(5)')).toBe('0');
    expect(evaluate('=STDEV.P(A9:A12)', nums)).toBe('#DIV/0!');
  });

  it('STDEV stays accurate on large-magnitude values', () => {
    // The naive sum-of-squares formula loses this to cancellation and can
    // even return NaN; Welford's algorithm does not.
    expect(Number(evaluate('=STDEV.S(1000000001,1000000002,1000000003)'))).toBeCloseTo(1, 6);
  });

  it('RANK.EQ ranks descending by default and shares ties', () => {
    expect(evaluate('=RANK.EQ(10,A1:A5)', nums)).toBe('1');
    expect(evaluate('=RANK.EQ(2,A1:A5)', nums)).toBe('3');
    expect(evaluate('=RANK.EQ(2,A1:A5,1)', nums)).toBe('2');
    expect(evaluate('=RANK.EQ(99,A1:A5)', nums)).toBe('#N/A');
  });
});

describe('value model and coercion', () => {
  it('blanks are zero in arithmetic but skipped inside ranges', () => {
    expect(evaluate('=Z1+1')).toBe('1');
    expect(evaluate('=AVERAGE(A1:A3)', { A1: '2', A3: '4' })).toBe('3');
    expect(evaluate('=COUNT(A1:A3)', { A1: '2', A3: '4' })).toBe('2');
  });

  it('writes a number with 15 digits, and an exponent where it would be too long', () => {
    for (const [formula, shown] of [
      ['=0.1+0.2', '0.3'],
      ['=1/3', '0.333333333333333'],
      ['=2/3', '0.666666666666667'],
      ['=-2/3', '-0.666666666666667'],
      ['=LEN(1/3)', '17'],
      ['=(0.1+0.2)&""', '0.3'],
      ['=PI()&""', '3.14159265358979'],
      ['=1234567.8901234567', '1234567.89012346'],
      ['=123456789012345.6', '123456789012346'],
      ['=999999.9999999999', '1000000'],
      // Up to 20 characters without an exponent.
      ['=1/8100', '0.000123456790123457'],
      ['=1/81000', '1.23456790123457E-05'],
      ['=1E-7', '0.0000001'],
      ['=1E-18', '0.000000000000000001'],
      ['=1E-19', '1E-19'],
      ['=-1E-19', '-1E-19'],
      ['=1.5E19', '15000000000000000000'],
      ['=1E20', '1E+20'],
      ['=1.5E+300', '1.5E+300'],
      ['=1.5E-300', '1.5E-300'],
      // A whole number keeps its digits, up to 2^53.
      ['=1234567890123456', '1234567890123456'],
      ['=2^53+2', '9007199254740990'],
      ['=-0', '0'],
    ]) {
      expect(evaluate(formula), formula).toBe(shown);
    }
  });

  it('keeps every digit of a number where it is stored or exported', () => {
    const doc = sheet({ A1: '=0.1+0.2', A2: '=1/3', A3: '1.50' });
    expect(['A1', 'A2', 'A3'].map((ref) => at(doc, ref))).toEqual(['0.3', '0.333333333333333', '1.5']);
    const values = rangeToValueMatrix(doc, { top: 0, left: 0, bottom: 2, right: 0 }, [0, 1, 2]);
    expect(values.flat().map(exactText)).toEqual(['0.30000000000000004', '0.3333333333333333', '1.5']);
    expect(doc.exportCsv().split('\n')[1]).toMatch(/^0\.3333333333333333,/);
    expect(evaluate('=A1*3=1', { A1: '=1/3' })).toBe('TRUE');
  });

  it('leaves nothing of a last subtraction of the same number', () => {
    expect(evaluate('=0.1+0.2-0.3')).toBe('0');
    expect(evaluate('=-0.3+(0.1+0.2)')).toBe('0');
    expect(evaluate('=A1-A2', { A1: '=1.1*3', A2: '3.3' })).toBe('0');
    expect(evaluate('=SUM(A1:A2-0.3)', { A1: '=0.1+0.2', A2: '0.3' })).toBe('5.55111512312578E-17');
    expect(evaluate('=1*(0.1+0.2-0.3)')).toBe('5.55111512312578E-17');
    expect(evaluate('=1.000000000001-1')).toBe('1.00008890058234E-12');
    expect(evaluate('=1E-300-1E-301')).toBe('9E-301');
    expect(evaluate('=9007199254740991-9007199254740990')).toBe('1');
  });

  it('filters a single row by one condition', () => {
    const cells = { A1: 'x', B1: '5', A2: 'y', B2: '6' };
    expect(evaluate('=TEXTJOIN(",",TRUE,FILTER(A1:B1,A1="x"))', cells)).toBe('x,5');
    expect(evaluate('=TEXTJOIN(",",TRUE,FILTER(A1:B1,A1="y"))', cells)).toBe('#CALC!');
    expect(evaluate('=TEXTJOIN(",",TRUE,FILTER(A1:A2,A1="x"))', cells)).toBe('#VALUE!');
    expect(evaluate('=TEXTJOIN(",",TRUE,FILTER(A1:B2,TRUE))', cells)).toBe('#VALUE!');
  });

  it('shows 0 for a result that is a blank cell', () => {
    for (const formula of [
      '=A1',
      '=IF(TRUE,A1)',
      '=IFERROR(A1,9)',
      '=INDEX(A1:A3,2)',
      '=CHOOSE(1,A1)',
      '=Z99',
    ]) {
      expect(evaluate(formula), formula).toBe('0');
    }
    expect(evaluate('=A1&""')).toBe('');
    expect(evaluate('=IF(A1="","none",A1)')).toBe('none');
    expect(evaluate('=ISBLANK(A1)')).toBe('TRUE');
    expect(evaluate('=COUNT(B1:B2)', { B1: '=A1' })).toBe('1');
    const doc = sheet({ A1: '1', A3: '3', C1: '=A1:B3' });
    expect(['C1', 'C2', 'C3', 'D1'].map((ref) => at(doc, ref))).toEqual(['1', '0', '3', '0']);
    // Inside a formula a blank stays one.
    expect(evaluate('=COUNTBLANK(TRANSPOSE(A1:B1))', { A1: '1' })).toBe('1');
  });

  it('reads numbers, dates and times written as text where a number is needed', () => {
    const cells = { A1: '2026-01-02', A2: '10:30', A3: '=" 5 "', A4: '1,234', A5: '50%', A6: 'apple' };
    for (const [formula, shown] of [
      ['=A1+7', '46031'],
      ['=A2*24', '10.5'],
      ['=A3*2', '10'],
      ['=A4+1', '1235'],
      ['=A5*200', '100'],
      ['=-"(5)"', '5'],
      ['="１２"+1', '13'],
      ['=YEAR(A1)', '2026'],
      ['=EDATE("2026-01-31",1)', '46081'],
      ['=DAYS("2026-01-02","2025-12-31")', '2'],
      ['=WORKDAY(A1,1,"2026-01-05")', '46028'],
      ['=ROUND("2.5",0)', '3'],
      ['=SUM("2026-01-02",1)', '46025'],
      ['=COUNT("2026-01-02","apple")', '1'],
      ['=A6+1', '#VALUE!'],
      ['=""+1', '#VALUE!'],
      ['="0x10"+1', '#VALUE!'],
      // Which number is the month depends on the country.
      ['="1/2/2026"+1', '#VALUE!'],
      // A sum takes the numbers in cells only.
      ['=SUM(A1:A5)', '0'],
    ]) {
      expect(evaluate(formula, cells), formula).toBe(shown);
    }
  });

  it('puts any two values in order: numbers, then text, then FALSE and TRUE', () => {
    for (const [formula, shown] of [
      ['="a"="A"', 'TRUE'],
      ['="é"<>"É"', 'FALSE'],
      ['="a"<"B"', 'TRUE'],
      ['="B"<"a"', 'FALSE'],
      ['="5"=5', 'FALSE'],
      ['="5">9', 'TRUE'],
      ['=1<"a"', 'TRUE'],
      ['=TRUE=1', 'FALSE'],
      ['=TRUE>"z"', 'TRUE'],
      ['=FALSE>9', 'TRUE'],
      ['=A1=0', 'TRUE'],
      ['=A1=""', 'TRUE'],
      ['=A1=FALSE', 'TRUE'],
      ['=A1<"a"', 'TRUE'],
      ['=A1<1', 'TRUE'],
      ['=A1=A2', 'TRUE'],
      ['=EXACT("a","A")', 'FALSE'],
      ['=(1/0)="a"', '#DIV/0!'],
    ]) {
      expect(evaluate(formula), formula).toBe(shown);
    }
  });

  it('compares numbers to 15 digits, and whole numbers to the last one', () => {
    expect(evaluate('=0.1+0.2=0.3')).toBe('TRUE');
    expect(evaluate('=1.1*3>3.3')).toBe('FALSE');
    expect(evaluate('=1/3=0.333333333333333')).toBe('TRUE');
    expect(evaluate('=1/3=0.3333333333333')).toBe('FALSE');
    expect(evaluate('=1E-20=0')).toBe('FALSE');
    expect(evaluate('=A1=A2', { A1: '1234567890123456', A2: '1234567890123457' })).toBe('FALSE');
  });

  it('compares a date typed into a cell with a date as a date', () => {
    expect(evaluate('=A1<DATE(2026,1,10)', { A1: '2026-01-02' })).toBe('TRUE');
    expect(evaluate('=A1=DATE(2026,1,2)', { A1: '2026/1/2' })).toBe('TRUE');
    const cells = { A1: '2026-01-02', A2: '2026/1/10', A3: '=DATE(2026,1,20)', A4: 'apple' };
    expect(evaluate('=COUNTIF(A1:A4,">=2026-01-05")', cells)).toBe('2');
    expect(evaluate('=COUNTIF(A1:A4,"2026/01/02")', cells)).toBe('1');
    expect(evaluate('=COUNTIF(A1:A4,"<>2026-01-20")', cells)).toBe('3');
    expect(evaluate('=COUNTIF(B1:B3,"50%")', { B1: '0.5', B2: '50%', B3: '5' })).toBe('2');
  });

  it('knows TRUE() and FALSE()', () => {
    expect(evaluate('=TRUE()')).toBe('TRUE');
    expect(evaluate('=IF(false(),1,2)')).toBe('2');
    expect(evaluate('=TRUE(1)')).toBe('#NAME?');
  });

  it('sorts text without regard to case, and down for the order -1', () => {
    const cells = { A1: 'b', A2: 'A', A3: 'C' };
    expect(evaluate('=TEXTJOIN(",",TRUE,SORT(A1:A3))', cells)).toBe('A,b,C');
    expect(evaluate('=TEXTJOIN(",",TRUE,SORT(A1:A3,1,-1))', cells)).toBe('C,b,A');
    expect(evaluate('=TEXTJOIN(",",TRUE,SORT(A1:A3,1,1))', cells)).toBe('A,b,C');
    expect(evaluate('=TEXTJOIN(",",TRUE,SORT(A1:A3,1,FALSE))', cells)).toBe('#VALUE!');
  });

  it('looks for wildcards in text, and for TRUE among TRUE and FALSE', () => {
    const cells = { A1: '12', A2: '=TRUE', A3: '12a' };
    expect(evaluate('=MATCH("1*",A1:A3,0)', cells)).toBe('3');
    expect(evaluate('=MATCH(5,A1:A3)', { A1: '1', A2: '=TRUE', A3: '9' })).toBe('1');
  });

  it('reads the texts TRUE and FALSE in a logical position, and no other', () => {
    expect(evaluate('=NOT("TRUE")')).toBe('FALSE');
    expect(evaluate('=IF("false",1,2)')).toBe('2');
    expect(evaluate('=IF(A1,1,2)', { A1: 'TRUE' })).toBe('1');
    expect(evaluate('=IF("yes",1,2)')).toBe('#VALUE!');
    expect(evaluate('=AND("TRUE",TRUE)')).toBe('TRUE');
    expect(evaluate('=AND("yes",TRUE)')).toBe('#VALUE!');
    // In cells every text is passed over.
    expect(evaluate('=AND(A1:A2)', { A1: 'yes', A2: '=TRUE' })).toBe('TRUE');
    expect(evaluate('=OR(A1,FALSE)', { A1: 'TRUE' })).toBe('FALSE');
    expect(evaluate('=AND(TRUE,)')).toBe('FALSE');
  });

  it('non-finite results become #NUM!', () => {
    // Exponent notation is not formula syntax, but a cell may hold it and the
    // literal reader parses it — which is how a value big enough to overflow
    // gets into a formula at all.
    expect(evaluate('=A1*1', { A1: '1e308' })).toBe('1E+308');
    expect(evaluate('=A1*10', { A1: '1e308' })).toBe('#NUM!');
    expect(evaluate('=A1*A1', { A1: '1e308' })).toBe('#NUM!');
  });

  it('an error typed into a cell stays text and does not propagate', () => {
    expect(evaluate('=COUNTA(A1:A1)', { A1: '#REF!' })).toBe('1');
    expect(evaluate('=A1&"x"', { A1: '#REF!' })).toBe('#REF!x');
  });

  it('boolean literals parse and compare', () => {
    expect(evaluate('=TRUE')).toBe('TRUE');
    expect(evaluate('=false')).toBe('FALSE');
    expect(evaluate('=TRUE=TRUE')).toBe('TRUE');
  });
});

describe('choosing among cases (IFS, SWITCH)', () => {
  it('IFS returns the value of the first true condition', () => {
    const grade = (score: string) => evaluate('=IFS(A1>=80,"A",A1>=60,"B",TRUE,"C")', { A1: score });
    expect(grade('85')).toBe('A');
    expect(grade('70')).toBe('B');
    expect(grade('10')).toBe('C');
    expect(evaluate('=IFS(0,"zero",2,"two")')).toBe('two'); // numbers coerce
  });

  it('IFS is #N/A when no condition is true, and #ERROR! without pairs', () => {
    expect(evaluate('=IFS(FALSE,1,1>2,2)')).toBe('#N/A');
    expect(evaluate('=IFS(TRUE,1,FALSE)')).toBe('#ERROR!');
  });

  it('IFS evaluates only what it needs, and propagates a condition error', () => {
    expect(evaluate('=IFS(TRUE,1,1/0,2)')).toBe('1');
    expect(evaluate('=IFS(FALSE,1/0,TRUE,2)')).toBe('2');
    expect(evaluate('=IFS(1/0,1,TRUE,2)')).toBe('#DIV/0!');
    expect(evaluate('=IFS("yes",1)')).toBe('#VALUE!');
  });

  it('SWITCH returns the result of the matching case, or the default', () => {
    const day = (value: string) => evaluate('=SWITCH(A1,1,"Mon",2,"Tue","other")', { A1: value });
    expect(day('2')).toBe('Tue');
    expect(day('9')).toBe('other');
    expect(evaluate('=SWITCH(9,1,"Mon",2,"Tue")')).toBe('#N/A');
  });

  it('SWITCH matches as lookups do', () => {
    expect(evaluate('=SWITCH("tokyo","TOKYO","found","none")')).toBe('found'); // case ignored
    expect(evaluate('=SWITCH(1,"1","text","none")')).toBe('none'); // a number is not text
    expect(evaluate('=SWITCH(A1,"","blank","x")')).toBe('blank'); // a blank equals ""
  });

  it('SWITCH evaluates only the chosen result and propagates errors', () => {
    expect(evaluate('=SWITCH(1,1,"one",2,1/0)')).toBe('one');
    expect(evaluate('=SWITCH(1/0,1,"one")')).toBe('#DIV/0!');
    expect(evaluate('=SWITCH(2,1/0,"one",2,"two")')).toBe('#DIV/0!');
  });
});

describe('SUMPRODUCT', () => {
  const data = { B1: '2', B2: '3', B3: '4', C1: '10', C2: '20', C3: '30', D1: '1', D2: '0', D3: '2' };

  it('adds the products of matching cells', () => {
    expect(evaluate('=SUMPRODUCT(B1:B3,C1:C3)', data)).toBe('200');
    expect(evaluate('=SUMPRODUCT(B1:B3,C1:C3,D1:D3)', data)).toBe('260');
    expect(evaluate('=SUMPRODUCT(B1:B3)', data)).toBe('9');
    expect(evaluate('=SUMPRODUCT(B1:C3)', data)).toBe('69');
  });

  it('takes a condition that is multiplied in or made a number, and TRUE alone as 0', () => {
    const rows = { A1: 'Tokyo', A2: 'Osaka', A3: 'tokyo', C1: '10', C2: '20', C3: '30' };
    expect(evaluate('=SUMPRODUCT(--(A1:A3="Tokyo"),C1:C3)', rows)).toBe('40');
    expect(evaluate('=SUMPRODUCT(A1:A3="Tokyo",C1:C3)', rows)).toBe('0');
    expect(evaluate('=SUMPRODUCT((A1:A3="Tokyo")*C1:C3)', rows)).toBe('40');
  });

  it('counts text and blanks as 0', () => {
    expect(evaluate('=SUMPRODUCT(A1:A3,C1:C3)', { A1: '2', A2: 'x', C1: '5', C2: '7', C3: '9' })).toBe('10');
  });

  it('refuses arrays of different shapes and propagates errors', () => {
    expect(evaluate('=SUMPRODUCT(B1:B3,C1:C2)', data)).toBe('#VALUE!');
    expect(evaluate('=SUMPRODUCT(B1:B3,C1:C3)', { ...data, C2: '=1/0' })).toBe('#DIV/0!');
  });
});

describe('ROW and COLUMN', () => {
  it("report the formula's own cell when the reference is left out", () => {
    expect(evaluate('=ROW()')).toBe('20');
    expect(evaluate('=COLUMN()')).toBe('10');
    expect(evaluate('=ROW()-1')).toBe('19');
  });

  it('report the row or column a reference names, without reading it', () => {
    expect(evaluate('=ROW(C5)')).toBe('5');
    expect(evaluate('=COLUMN(C5)')).toBe('3');
    expect(evaluate('=ROW($C$5)')).toBe('5');
    // Naming its own cell is not a circular reference: nothing is read.
    expect(at(sheet({ A1: '=ROW(A1)+COLUMN(A1)' }), 'A1')).toBe('2');
  });

  it('follow each copy of a filled-down formula', () => {
    const doc = sheet({
      A1: '=ROW()',
      A2: '=ROW()',
      A3: '=ROW()',
      B1: '=ROW(C1)',
      B2: '=ROW(C2)',
      B3: '=ROW(C3)',
    });
    expect(['A1', 'A2', 'A3', 'B1', 'B2', 'B3'].map((ref) => at(doc, ref))).toEqual([
      '1',
      '2',
      '3',
      '1',
      '2',
      '3',
    ]);
  });

  it('follow the cell when rows are inserted above it', () => {
    const doc = sheet({ A1: '=ROW()&","&COLUMN()' });
    expect(at(doc, 'A1')).toBe('1,1');
    doc.insertRows(0, [new Array(10).fill('')]);
    expect(at(doc, 'A2')).toBe('2,1');
  });

  it('spill every row or column of a range', () => {
    const doc = sheet({ A1: '=ROW(B2:B4)', C1: '=COLUMN(B1:D1)' });
    expect(['A1', 'A2', 'A3'].map((ref) => at(doc, ref))).toEqual(['2', '3', '4']);
    expect(['C1', 'D1', 'E1'].map((ref) => at(doc, ref))).toEqual(['2', '3', '4']);
    expect(evaluate('=SUM(ROW(A1:A3))')).toBe('6');
    expect(evaluate('=SUM(COLUMN(C:E))')).toBe('12');
    expect(evaluate('=ROW(2:2)')).toBe('2');
  });

  it('refuse a value that is not a reference', () => {
    expect(evaluate('=ROW(5)')).toBe('#VALUE!');
    expect(evaluate('=COLUMN("A1")')).toBe('#VALUE!');
    expect(evaluate('=ROW(Nowhere!A1)')).toBe('#REF!');
  });
});

describe('TEXTSPLIT', () => {
  /** The displayed values of a rectangle whose top-left cell is A1. */
  const spilled = (formula: string, rows: number, cols: number, data: Record<string, string> = {}) => {
    const doc = sheet({ ...data, A1: formula });
    return Array.from({ length: rows }, (_r, r) =>
      Array.from({ length: cols }, (_c, c) => doc.getDisplayValue(r, c)),
    );
  };

  it('splits into columns, and into rows with a row delimiter', () => {
    expect(spilled('=TEXTSPLIT("a,b,c",",")', 1, 3)).toEqual([['a', 'b', 'c']]);
    expect(spilled('=TEXTSPLIT("a,b;c,d",",",";")', 2, 2)).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    expect(spilled('=TEXTSPLIT("a;b",,";")', 2, 1)).toEqual([['a'], ['b']]);
    expect(evaluate('=TEXTSPLIT("abc",",")')).toBe('abc'); // one piece stays a value
  });

  it('pads short rows with #N/A, or with the given value', () => {
    expect(spilled('=TEXTSPLIT("a,b;c",",",";")', 2, 2)).toEqual([
      ['a', 'b'],
      ['c', '#N/A'],
    ]);
    expect(spilled('=TEXTSPLIT("a,b;c",",",";",,,"-")', 2, 2)).toEqual([
      ['a', 'b'],
      ['c', '-'],
    ]);
  });

  it('keeps empty pieces unless told to ignore them', () => {
    expect(spilled('=TEXTSPLIT("a,,b",",")', 1, 3)).toEqual([['a', '', 'b']]);
    expect(spilled('=TEXTSPLIT("a,,b",",",,TRUE)', 1, 3)).toEqual([['a', 'b', '']]);
    expect(evaluate('=TEXTSPLIT(",,",",",,TRUE)')).toBe('#CALC!');
  });

  it('matches case only when asked to ignore it', () => {
    expect(spilled('=TEXTSPLIT("1x2X3","x")', 1, 3)).toEqual([['1', '2X3', '']]);
    expect(spilled('=TEXTSPLIT("1x2X3","x",,,1)', 1, 3)).toEqual([['1', '2', '3']]);
    expect(evaluate('=TEXTSPLIT("a","x",,,2)')).toBe('#VALUE!');
  });

  it('splits at any of several delimiters, preferring the longer at one place', () => {
    expect(spilled('=TEXTSPLIT("a,b、c",D1:D2)', 1, 3, { D1: ',', D2: '、' })).toEqual([['a', 'b', 'c']]);
    expect(spilled('=TEXTSPLIT("a--b-c",D1:D2)', 1, 3, { D1: '-', D2: '--' })).toEqual([['a', 'b', 'c']]);
  });

  it('needs at least one non-empty delimiter', () => {
    expect(evaluate('=TEXTSPLIT("abc","")')).toBe('#VALUE!');
    expect(evaluate('=TEXTSPLIT("abc",,)')).toBe('#VALUE!');
    expect(evaluate('=TEXTSPLIT(1/0,",")')).toBe('#DIV/0!');
  });
});

describe('ASC and JIS (character width)', () => {
  it('ASC makes letters, digits, symbols, spaces, and katakana half-width', () => {
    expect(evaluate('=ASC("ＡＢＣ　１２３－４５")')).toBe('ABC 123-45');
    expect(evaluate('=ASC("ガッコウ・パン")')).toBe('ｶﾞｯｺｳ･ﾊﾟﾝ');
    expect(evaluate('=ASC(123)')).toBe('123');
  });

  it('JIS makes them full-width, joining a kana with its sound mark', () => {
    expect(evaluate('=JIS("ｶﾞｯｺｳ ABC-1")')).toBe('ガッコウ　ＡＢＣ－１');
    expect(evaluate('=JIS("ﾊﾟﾝ ｳﾞ")')).toBe('パン　ヴ');
  });

  it('leave kanji, hiragana, and Japanese punctuation as they are', () => {
    expect(evaluate('=ASC("「漢字ひらがな」。")')).toBe('「漢字ひらがな」。');
    expect(evaluate('=JIS("漢字ひらがな")')).toBe('漢字ひらがな');
  });

  it('propagate errors', () => {
    expect(evaluate('=ASC(1/0)')).toBe('#DIV/0!');
  });
});

describe('resource limits', () => {
  it('refuses an oversized dynamic array rather than allocating it', () => {
    expect(evaluate('=SEQUENCE(100000,1000)')).toBe('#NUM!');
    expect(evaluate('=SEQUENCE(0)')).toBe('#VALUE!');
    expect(evaluate('=SEQUENCE(-1)')).toBe('#VALUE!');
  });

  it('bounds produced text length', () => {
    // Four 9,000-character cells joined exceed the 32,767-character cap. The
    // source text stays short, so this tests the *output* bound and not the
    // separate formula-length bound.
    const long = { A1: 'x'.repeat(9000) };
    expect(evaluate('=LEN(CONCAT(A1,A1,A1))', long)).toBe('27000');
    expect(evaluate('=CONCAT(A1,A1,A1,A1)', long)).toBe('#VALUE!');
    expect(evaluate('=TEXTJOIN("",TRUE,A1,A1,A1,A1)', long)).toBe('#VALUE!');
  });

  it('bounds TEXTSPLIT: its delimiters, and the padded rectangle it would build', () => {
    const many = Object.fromEntries(Array.from({ length: 33 }, (_v, i) => [`A${i + 1}`, String(i)]));
    expect(at(sheet({ ...many, C1: '=TEXTSPLIT("a1b",A1:A33)' }, 40), 'C1')).toBe('#VALUE!');
    // 1,101 columns in the first row and 1,000 more one-piece rows: about
    // 1.1 million padded cells from a few thousand characters of text.
    const text = ','.repeat(1100) + ';x'.repeat(1000);
    expect(evaluate('=TEXTSPLIT(A1,",",";")', { A1: text })).toBe('#NUM!');
  });

  it('caps the number of criteria pairs', () => {
    const pairs = Array.from({ length: 33 }, () => 'A1:A2,">0"').join(',');
    expect(evaluate(`=COUNTIFS(${pairs})`)).toBe('#NUM!');
  });
});
