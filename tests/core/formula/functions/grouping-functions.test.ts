// SPDX-License-Identifier: MIT
/**
 * GROUPBY and PIVOTBY. The layouts, the headers and the totals are those that
 * published examples show for the same formulas.
 */
import { describe, expect, it } from 'vitest';
import { RsfDocument } from '../../../../src/core/rsf/document';
import { givesValues } from '../../../support/formula-values';

/** Projects, months and costs: headers in row 1, values in rows 2 to 8, and a second value column. */
const DATA = `Project|Month|Cost|Hours
P-001|M1|1000|10
P-001|M2|1500|20
P-002|M1|2000|30
P-002|M3|1200|40
P-001|M1|800|50
P-003|M2|500|60
P-003|M3|900|70`;

/** What the array of `formula` fills, by rows: \`a|b|c\`. */
function table(formula: string, data = DATA, language: 'en' | 'ja' = 'en'): string[] {
  const doc = RsfDocument.empty('t.rsf', 60, 40, 'S', language);
  data
    .split('\n')
    .forEach((line, row) => line.split('|').forEach((input, col) => doc.setCell(row, col, input)));
  doc.setCell(0, 10, formula);
  const spill = doc.spillAnchorAt(doc.sheets[0].id, 0, 10);
  if (!spill) {
    return [doc.getDisplayValue(0, 10)];
  }
  return Array.from({ length: spill.bottom + 1 }, (_, row) =>
    Array.from({ length: spill.right - 9 }, (_v, col) => doc.getDisplayValue(row, 10 + col)).join('|'),
  );
}

describe('GROUPBY', () => {
  it('has a line for each group and a total', () => {
    expect(table('=GROUPBY(A2:A8,C2:C8,SUM)')).toEqual([
      'P-001|3300',
      'P-002|3200',
      'P-003|1400',
      'Total|7900',
    ]);
    expect(table('=GROUPBY(A2:A8,C2:C8,SUM,,0)')).toEqual(['P-001|3300', 'P-002|3200', 'P-003|1400']);
    expect(table('=GROUPBY(A2:A8,C2:C8,SUM,,-1)')[0]).toBe('Total|7900');
    expect(table('=GROUPBY(A2:A8,C2:C8,SUM)', DATA, 'ja')).toContain('合計|7900');
    expect(table('=GROUPBY(A2:A8,C2:D8,SUM,0,0)')).toEqual([
      'P-001|3300|80',
      'P-002|3200|70',
      'P-003|1400|130',
    ]);
  });

  it('has subtotals when asked', () => {
    expect(table('=GROUPBY(A2:B8,C2:C8,SUM,0,2,3,,0)')).toEqual([
      ...['P-003|M2|500', 'P-003|M3|900', 'P-003||1400'],
      ...['P-002|M3|1200', 'P-002|M1|2000', 'P-002||3200'],
      ...['P-001|M2|1500', 'P-001|M1|1800', 'P-001||3300'],
      'Grand Total||7900',
    ]);
    expect(table('=GROUPBY(A1:B8,C1:C8,SUM,3,-2)')).toEqual([
      'Project|Month|Cost',
      'Grand Total||7900',
      ...['P-001||3300', 'P-001|M1|1800', 'P-001|M2|1500'],
      ...['P-002||3200', 'P-002|M1|2000', 'P-002|M3|1200'],
      ...['P-003||1400', 'P-003|M2|500', 'P-003|M3|900'],
    ]);
    expect(table('=GROUPBY(A2:A8,C2:C8,SUM,0,2)')).toEqual(['#VALUE!']);
    expect(table('=GROUPBY(A2:B8,C2:C8,SUM,0,3)')).toEqual(['#VALUE!']);
  });

  it('puts groups in order by a field or by what they come to', () => {
    const order = (formula: string): string =>
      table(formula)
        .map((line) => line.split('|').slice(0, 2).join(' '))
        .join(', ');
    expect(order('=GROUPBY(A2:A8,C2:C8,SUM,0,0,-1)')).toBe('P-003 1400, P-002 3200, P-001 3300');
    expect(order('=GROUPBY(A2:A8,C2:C8,SUM,0,0,-2)')).toBe('P-001 3300, P-002 3200, P-003 1400');
    expect(order('=GROUPBY(A2:A8,C2:D8,SUM,0,0,-3)')).toBe('P-003 1400, P-001 3300, P-002 3200');
    expect(order('=GROUPBY(A2:B8,C2:C8,SUM,0,0,{-1,2})')).toBe(
      'P-003 M2, P-003 M3, P-002 M1, P-002 M3, P-001 M1, P-001 M2',
    );
    // As a table, the combinations of the fields have no levels.
    expect(order('=GROUPBY(A2:B8,C2:C8,SUM,0,0,3,,1)')).toBe(
      'P-003 M2, P-003 M3, P-002 M3, P-001 M2, P-001 M1, P-002 M1',
    );
    expect(order('=GROUPBY(A2:B8,C2:C8,SUM,0,0,2,,1)')).toBe(
      'P-001 M1, P-002 M1, P-001 M2, P-003 M2, P-002 M3, P-003 M3',
    );
    expect(order('=GROUPBY(A2:B8,C2:C8,SUM,0,2,3,,1)')).toBe('#VALUE!');
    expect(order('=GROUPBY(A2:A8,C2:C8,SUM,0,0,3)')).toBe('#VALUE!');
    expect(order('=GROUPBY(A2:A8,C2:C8,SUM,0,0,{1,2})')).toBe('#VALUE!');
    expect(order('=GROUPBY(A2:A8,C2:C8,SUM,0,0,0)')).toBe('#VALUE!');
  });

  it('finds the headers of the data, and shows them when asked', () => {
    const plain = table('=GROUPBY(A2:A8,C2:C8,SUM)');
    expect(table('=GROUPBY(A1:A8,C1:C8,SUM)')).toEqual(plain);
    expect(table('=GROUPBY(A1:A8,C1:C8,SUM,1)')).toEqual(plain);
    expect(table('=GROUPBY(A1:A8,C1:C8,SUM,3)')).toEqual(['Project|Cost', ...plain]);
    expect(table('=GROUPBY(A2:A8,C2:C8,SUM,2)')).toEqual(['Row Field 1|Value 1', ...plain]);
    expect(table('=GROUPBY(A2:A8,C2:C8,SUM,2)', DATA, 'ja')[0]).toBe('行フィールド 1|値 1');
    // Without a number below it, a text is a value.
    expect(table('=GROUPBY(A1:A8,B1:B8,COUNTA)').slice(-2)).toEqual(['Project|1', 'Total|8']);
    expect(table('=GROUPBY(A1:A8,C1:C8,SUM,4)')).toEqual(['#VALUE!']);
  });

  it('takes several functions, across or down', () => {
    expect(table('=GROUPBY(A2:A8,C2:C8,HSTACK(SUM,COUNT))')).toEqual([
      '|SUM|COUNT',
      ...['P-001|3300|3', 'P-002|3200|2', 'P-003|1400|2', 'Total|7900|7'],
    ]);
    expect(table('=GROUPBY(A1:A8,C1:C8,HSTACK(SUM,LAMBDA(x,MAX(x))))').slice(0, 3)).toEqual([
      '|SUM|CUSTOM',
      'Project|Cost|Cost',
      'P-001|3300|1500',
    ]);
    expect(table('=GROUPBY(A1:A8,C1:C8,HSTACK(SUM,COUNT),1)')[1]).toBe('P-001|3300|3');
    expect(table('=GROUPBY(A2:A8,C2:C8,VSTACK(SUM,COUNT),,-1)')).toEqual([
      ...['Total|SUM|7900', 'Total|COUNT|7', 'P-001|SUM|3300', 'P-001|COUNT|3'],
      ...['P-002|SUM|3200', 'P-002|COUNT|2', 'P-003|SUM|1400', 'P-003|COUNT|2'],
    ]);
    expect(table('=GROUPBY(A1:A8,C1:C8,VSTACK(SUM,COUNT),3)')[0]).toBe('Project||Cost');
    // As many functions as value columns: one for each.
    expect(table('=GROUPBY(A1:A8,C1:D8,HSTACK(SUM,MAX),3,0)').slice(0, 3)).toEqual([
      '|SUM|MAX',
      'Project|Cost|Hours',
      'P-001|3300|50',
    ]);
    expect(table('=GROUPBY(A1:A8,C1:D8,HSTACK(SUM,MAX,MIN))')).toEqual(['#VALUE!']);
    expect(table('=GROUPBY(A2:A8,C2:C8,VSTACK(HSTACK(SUM,COUNT),{"Money","Rows"}))')[0]).toBe('|Money|Rows');
    expect(table('=GROUPBY(A2:A8,C2:C8,VSTACK(HSTACK(SUM,COUNT),{"Money","Rows","?"}))')).toEqual([
      '#VALUE!',
    ]);
    expect(table('=LET(double,LAMBDA(x,SUM(x)*2),GROUPBY(A2:A8,C2:C8,double,,0))')[0]).toBe('P-001|6600');
  });

  it('gives a function of two arrays the group and the whole', () => {
    expect(table('=GROUPBY(A2:A8,C2:C8,LAMBDA(x,y,COUNTA(x)&"-"&COUNTA(y)))')).toEqual([
      ...['P-001|3-7', 'P-002|2-7', 'P-003|2-7', 'Total|7-7'],
    ]);
    const shares = table('=GROUPBY(A2:A8,C2:C8,PERCENTOF)');
    expect(shares).toEqual(table('=GROUPBY(A2:A8,C2:C8,LAMBDA(x,y,SUM(x)/SUM(y)))'));
    expect(Number(shares[0].split('|')[1])).toBeCloseTo(3300 / 7900);
    expect(shares[3]).toBe('Total|1');
    expect(table('=GROUPBY(A2:A8,B2:B8,PERCENTOF,,0)')[0]).toBe('P-001|#DIV/0!');
    expect(table('=GROUPBY(A2:A8,B2:B8,ARRAYTOTEXT)')).toEqual([
      ...['P-001|M1, M2, M1', 'P-002|M1, M3', 'P-003|M2, M3', 'Total|M1, M2, M1, M3, M1, M2, M3'],
    ]);
  });

  it('counts only the rows the filter keeps', () => {
    expect(table('=GROUPBY(A1:A8,C1:C8,SUM,3,,,B1:B8<>"M1")')).toEqual([
      ...['Project|Cost', 'P-001|1500', 'P-002|1200', 'P-003|1400', 'Total|4100'],
    ]);
    expect(table('=GROUPBY(A2:A8,C2:C8,SUM,,,,C2:C8>9999)')).toEqual(['#CALC!']);
    expect(table('=GROUPBY(A2:A8,C2:C8,SUM,,,,C2:C7>1)')).toEqual(['#VALUE!']);
    expect(table('=GROUPBY(A2:A8,C2:C8,SUM,,,,1/(C2:C8-500))')).toEqual(['#DIV/0!']);
    expect(table('=GROUPBY(A2:A8,C2:C7,SUM)')).toEqual(['#VALUE!']);
  });

  it('puts equal texts together in any case, and empty cells last', () => {
    const data = 'b|1\nA|2\nB|3\n|4\n5|5\na|n/a\n|\n5|7';
    expect(table('=GROUPBY(A1:A8,B1:B8,SUM,0,0)', data)).toEqual(['5|12', 'A|2', 'b|4', '0|4']);
    // The text alone in a group is not a number either.
    expect(table('=GROUPBY(A1:A8&B1:B8,B1:B8,SUM,0,0)', data)).toContain('an/a|0');
    expect(table('=GROUPBY(A2:A3,C2:C3/0,SUM,0,0)')).toEqual(['P-001|#DIV/0!']);
  });
});

describe('PIVOTBY', () => {
  it('has groups in rows and in columns, with totals of both', () => {
    expect(table('=PIVOTBY(A2:A8,B2:B8,C2:C8,SUM)')).toEqual([
      ...['|M1|M2|M3|Total', 'P-001|1800|1500||3300', 'P-002|2000||1200|3200'],
      ...['P-003||500|900|1400', 'Total|3800|2000|2100|7900'],
    ]);
    expect(table('=PIVOTBY(A2:A8,B2:B8,C2:C8,SUM,,0,,0)')).toEqual([
      ...['|M1|M2|M3', 'P-001|1800|1500|', 'P-002|2000||1200', 'P-003||500|900'],
    ]);
    expect(table('=PIVOTBY(A2:A8,,C2:C8,SUM)')).toEqual(table('=GROUPBY(A2:A8,C2:C8,SUM)'));
    expect(table('=PIVOTBY(,B2:B8,C2:C8,SUM)')).toEqual(['M1|M2|M3|Total', '3800|2000|2100|7900']);
    expect(table('=PIVOTBY(,,C2:C8,SUM)')).toEqual(['#VALUE!']);
  });

  it('shows the names of the fields in their places', () => {
    expect(table('=PIVOTBY(A1:A8,B1:B8,C1:C8,SUM,3,,,0)').slice(0, 4)).toEqual([
      ...['|Month||', '|M1|M2|M3', 'Project|Cost|Cost|Cost', 'P-001|1800|1500|'],
    ]);
    expect(table('=PIVOTBY(A1:A8,B1:B8,C1:C8,HSTACK(SUM,COUNT),,,,0)').slice(0, 5)).toEqual([
      '|Month|||||',
      '|M1|M1|M2|M2|M3|M3',
      '|SUM|COUNT|SUM|COUNT|SUM|COUNT',
      'Project|Cost|Cost|Cost|Cost|Cost|Cost',
      'P-001|1800|2|1500|1||',
    ]);
    expect(table('=PIVOTBY(A1:A8,B1:B8,C1:D8,SUM,3,0,,0)').slice(1, 4)).toEqual([
      '|M1|M1|M2|M2|M3|M3',
      'Project|Cost|Hours|Cost|Hours|Cost|Hours',
      'P-001|1800|60|1500|20||',
    ]);
    expect(table('=PIVOTBY(A2:A8,B2:B8,C2:C8,VSTACK(SUM,COUNT),,,,0)').slice(0, 3)).toEqual([
      ...['||M1|M2|M3', 'P-001|SUM|1800|1500|', 'P-001|COUNT|2|1|'],
    ]);
  });

  it('has subtotals and an order in each direction', () => {
    expect(table('=PIVOTBY(B2:B8,HSTACK(A2:A8,D2:D8>25),C2:C8,SUM,,0,,2)')).toEqual([
      ...['|P-001|P-001|P-001|P-002|P-002|P-003|P-003|Grand Total', '|FALSE|TRUE||TRUE||TRUE||'],
      ...[
        'M1|1000|800|1800|2000|2000|||3800',
        'M2|1500||1500|||500|500|2000',
        'M3||||1200|1200|900|900|2100',
      ],
    ]);
    expect(table('=PIVOTBY(A2:A8,B2:B8,C2:C8,SUM,,-1,-2,-1,-1)')).toEqual([
      ...['|Total|M3|M2|M1', 'Total|7900|2100|2000|3800', 'P-001|3300||1500|1800'],
      ...['P-002|3200|1200||2000', 'P-003|1400|900|500|'],
    ]);
    expect(table('=PIVOTBY(A2:A8,B2:B8,C2:C8,SUM,,0,2,0,2)')).toEqual([
      ...['|M2|M3|M1', 'P-003|500|900|', 'P-002||1200|2000', 'P-001|1500||1800'],
    ]);
  });

  it('takes a group as a part of its column, its row, everything, or the group around it', () => {
    const count = (relativeTo: string, rows = 'A2:B8', cols = 'D2:D8>25'): string[] =>
      table(`=PIVOTBY(${rows},${cols},C2:C8,LAMBDA(x,y,ROWS(x)&"/"&ROWS(y)),,2,,,,,${relativeTo})`);
    expect(count('0')[1]).toBe('P-001|M1|1/2|1/5|2/7');
    expect(count('')[3]).toBe('P-001||2/2|1/5|3/7');
    expect(count('1')[1]).toBe('P-001|M1|1/2|1/2|2/2');
    expect(count('2')[1]).toBe('P-001|M1|1/7|1/7|2/7');
    expect(count('3')[1]).toBe('P-001|M1|1/2|1/2|2/2');
    expect(count('4').slice(1, 4)).toEqual([
      'P-001|M1|1/2|1/1|2/3',
      'P-001|M2|1/2||1/3',
      'P-001||2/2|1/5|3/7',
    ]);
    expect(count('5')).toEqual(['#VALUE!']);
  });
});

describe('PERCENTOF', () => {
  givesValues(String.raw`
    PERCENTOF(A1:A2,A1:A10) → 0.145522388059701
    PERCENTOF(D2,A1:A3) → 0
    PERCENTOF(A1,D2) → #DIV/0!
    PERCENTOF({1,2},{3,4;5,"6"}) → 0.25
    SUM({"5"}) → 0
    SUM("5") → 5
  `);
});

it('works out a large table in a short time', () => {
  const doc = RsfDocument.empty('t.rsf', 20_000, 6);
  for (let row = 0; row < 20_000; row++) {
    doc.setCell(row, 0, `g${row % 1500}`);
    doc.setCell(row, 1, String(row % 12));
    doc.setCell(row, 2, String(row));
  }
  const began = performance.now();
  doc.setCell(0, 4, '=ROWS(PIVOTBY(A1:A20000,B1:B20000,C1:C20000,PERCENTOF))');
  expect(doc.getDisplayValue(0, 4)).toBe('1502');
  expect(performance.now() - began).toBeLessThan(3000);
});
