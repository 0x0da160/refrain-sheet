// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { formatValue } from '../../../src/core/formula';
import { isNameText } from '../../../src/core/formula/names';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { WorkbookName } from '../../../src/core/workbook/names';

type Named = Partial<WorkbookName> & { name: string; formula: string };

const book = (rows: string[][], names: Named[]): RsfDocument => {
  const width = Math.max(...rows.map((row) => row.length));
  const doc = RsfDocument.fromValues('Book.rsf', ',', rows, width, 'Data');
  doc.setNames(names.map((name) => ({ sheetId: null, ...name })));
  return doc;
};
const shown = (doc: RsfDocument, row: number, col: number, sheet = 0): string =>
  formatValue(doc.evaluateInSheet(doc.sheets[sheet], row, col));
/** What `formula` shows in the first row of the third column, beside the numbers 1, 2 and 3 in the first one. */
const result = (formula: string, names: Named[]): string =>
  shown(
    book(
      [
        ['1', 'a', formula, '', ''],
        ['2', 'b', '', '', ''],
        ['3', 'c', '', '', ''],
      ],
      names,
    ),
    0,
    2,
  );
const SALES = { name: 'Sales', formula: '=Data!$A$1:$A$3' };

describe('defined names in formulas', () => {
  it('stand for cells, numbers, texts and calculations, in any case', () => {
    const names = [
      SALES,
      { name: 'Rate', formula: '=0.5' },
      { name: '単価', formula: '="yen"' },
      { name: 'Total', formula: '=SUM(sales)*2' },
      { name: 'Both', formula: '=Data!$A$1:$A$2,Data!$A$3' },
      { name: 'Sheet.Total', formula: '=Total+Rate' },
    ];
    expect(result('=SUM(Sales)', names)).toBe('6');
    expect(result('=SUM(SALES*rate)', names)).toBe('3');
    expect(result('=単価&1', names)).toBe('yen1');
    expect(result('=Total+1', names)).toBe('13');
    expect(result('=SUM(Both)', names)).toBe('6');
    expect(result('=Sheet.Total', names)).toBe('12.5');
    expect(result('=ROWS(Sales)', names)).toBe('3');
    expect(result('=INDEX(Sales,2)', names)).toBe('2');
    expect(result('=SUM(Sales Data!A2:B2)', names)).toBe('2');
    expect(result('=SUM(A1:INDEX(Sales,2))', names)).toBe('3');
    expect(result('=-Rate%', names)).toBe('-0.005');
  });

  it('fill the cells below, as the range itself does', () => {
    const doc = book(
      [
        ['1', '=Sales*2'],
        ['2', ''],
        ['3', ''],
      ],
      [SALES],
    );
    expect([0, 1, 2].map((row) => shown(doc, row, 1))).toEqual(['2', '4', '6']);
  });

  it('go before a function of the same name where both can stand, and after one that is called', () => {
    const names = [{ name: 'Rate', formula: '=7' }];
    expect(result('=IF(TRUE,Rate,0)', names)).toBe('7');
    expect(result('=IF(A1=1,Rate,0)', names)).toBe('7');
    expect(result('=ROUND(RATE(10,-100,800),2)', names)).toBe('0.04');
  });

  it('give way to the variables of LET and LAMBDA', () => {
    expect(result('=LET(Sales,5,Sales*2)', [SALES])).toBe('10');
    expect(result('=LAMBDA(Sales,Sales+1)(1)', [SALES])).toBe('2');
    // and those mean nothing inside a definition
    expect(result('=LET(x,5,Uses)', [{ name: 'Uses', formula: '=x' }])).toBe('#NAME?');
  });

  it('are an error of their own when nobody defined them', () => {
    expect(result('=Nothing', [SALES])).toBe('#NAME?');
    expect(result('=IFERROR(Nothing,1)', [SALES])).toBe('1');
    expect(result('=IFERROR(NOFUNCTION(1),2)', [])).toBe('2');
    expect(result('=IF(TRUE,3,Nothing)', [])).toBe('3');
    expect(result('=Nosheet!Sales', [])).toBe('#NAME?');
  });

  it('can be functions, which may call themselves', () => {
    const names = [
      { name: 'Twice', formula: '=LAMBDA(x,x*2)' },
      { name: 'Factorial', formula: '=LAMBDA(n,IF(n<2,1,n*Factorial(n-1)))' },
      { name: 'IsEvenNumber', formula: '=LAMBDA(n,IF(n=0,TRUE,IsOddNumber(n-1)))' },
      { name: 'IsOddNumber', formula: '=LAMBDA(n,IF(n=0,FALSE,IsEvenNumber(n-1)))' },
      { name: 'Endless', formula: '=LAMBDA(n,Endless(n+1))' },
    ];
    expect(result('=Twice(21)', names)).toBe('42');
    expect(result('=SUM(MAP(A1:A3,Twice))', names)).toBe('12');
    expect(result('=Factorial(5)', names)).toBe('120');
    expect(result('=IsEvenNumber(10)', names)).toBe('TRUE');
    expect(result('=IsOddNumber(10)', names)).toBe('FALSE');
    expect(result('=Endless(1)', names)).toBe('#NUM!');
    expect(result('=Twice', names)).toBe('#CALC!');
  });

  it('are a circular reference when one names itself', () => {
    const names = [
      { name: 'Own', formula: '=Own+1' },
      { name: 'One', formula: '=Two' },
      { name: 'Two', formula: '=One*2' },
    ];
    expect(result('=Own', names)).toBe('#CYCLE!');
    expect(result('=One', names)).toBe('#CYCLE!');
    expect(result('=Two', names)).toBe('#CYCLE!');
    expect(result('=Here', [{ name: 'Here', formula: '=Data!$C$1' }])).toBe('#CYCLE!');
  });

  it('end with an error when names in names never come to an end', () => {
    const names = Array.from({ length: 40 }, (_, i) => ({
      name: `Level_${i}`,
      formula: i === 0 ? '=1' : `=Level_${i - 1}+Level_${i - 1}`,
    }));
    expect(result('=Level_10', names)).toBe('1024');
    expect(['#ERROR!', String(2 ** 39)]).toContain(result('=Level_39', names));
  });

  it('end with an error when they would nest deeper than a formula can be worked out', () => {
    const chain = (levels: number, more: (next: string) => string) =>
      Array.from({ length: levels + 1 }, (_, i) => ({
        name: `Level_${i}`,
        formula: i === levels ? '=1' : `=${more(`Level_${i + 1}`)}`,
      }));
    const long = (next: string): string => `${'1+'.repeat(500)}${next}`;
    expect(result('=Level_0', chain(1, long))).toBe('501');
    expect(
      result(
        '=Level_0',
        chain(3, (next) => `${next}${'+1'.repeat(500)}`),
      ),
    ).toBe('1501');
    expect(
      result(
        '=Level_0',
        chain(8, (next) => `${next}${'+1'.repeat(500)}`),
      ),
    ).toBe('#ERROR!');
    const nested = (next: string): string => `${'SUM('.repeat(30)}${next}${')'.repeat(30)}`;
    expect(result('=Level_0', chain(8, nested))).toBe('1');
    expect(result('=Level_0', chain(30, nested))).toBe('#ERROR!');
    // Three hundred uses of three hundred uses are too many, whether or not they are known already.
    const wide = chain(2, (next) => `${next}${`+${next}`.repeat(400)}`);
    expect(result('=Level_1', wide)).toBe('401');
    expect(result('=Level_0', wide)).toBe('#ERROR!');
  });

  it('have the same room however often formulas and rules are worked out again', () => {
    const doc = book(
      [
        ['1', '=Twice(A1)', '=Above+1'],
        ['2', '=Twice(A2)', '=Above+1'],
      ],
      [
        { name: 'Twice', formula: '=LAMBDA(n,n*2)' },
        { name: 'Above', formula: '=Data!A1048576' },
      ],
    );
    expect(shown(doc, 1, 1)).toBe('4');
    const { parts } = doc.names;
    for (let i = 0; i < 200; i++) {
      doc.setCell(0, 1, `=Twice(A1)+${i}`);
      doc.setCell(0, 1, '=Twice(A1)');
      doc.names.cellsOf({ kind: 'named', name: 'Above' }, doc.activeSheetId, { row: 1, col: 1 });
      expect(shown(doc, 1, 1)).toBe('4');
    }
    expect(doc.names.parts).toBeLessThan(parts * 40);
    doc.insertRows(0, [['', '', '']]);
    doc.deleteRows(0, 1);
    expect([shown(doc, 1, 1), doc.names.parts]).toEqual(['4', parts]);
  });
});

describe('names that count from the cell they are used in', () => {
  const ABOVE = { name: 'Above', formula: '=Data!A1048576' };
  const LEFT = { name: 'Left_', formula: '=Data!XFD1' };
  const FIRST = { name: 'FirstInRow', formula: '=Data!$A1' };

  it('read the cell as far away, up and to the left as well', () => {
    const doc = book(
      [
        ['5', '=Left_*2', '=FirstInRow+1'],
        ['7', '=Left_*2', '=FirstInRow+1'],
        ['=Above*10', '=Above*10', '=Above*10'],
      ],
      [ABOVE, LEFT, FIRST],
    );
    expect([shown(doc, 0, 1), shown(doc, 1, 1)]).toEqual(['10', '14']);
    expect([shown(doc, 0, 2), shown(doc, 1, 2)]).toEqual(['6', '8']);
    expect([0, 1, 2].map((col) => shown(doc, 2, col))).toEqual(['70', '140', '80']);
  });

  it('are right in the first row of a column of the same formula, where the cell above is past the last one', () => {
    const doc = book(
      [
        ['1', '=N(Above)+1'],
        ['1', '=N(Above)+1'],
        ['1', '=N(Above)+1'],
      ],
      [ABOVE],
    );
    // B1 has nothing above it; each one after it has the one before it.
    expect([0, 1, 2].map((row) => shown(doc, row, 1))).toEqual(['1', '2', '3']);
    doc.setCell(1, 1, '=N(Above)+10');
    expect([0, 1, 2].map((row) => shown(doc, row, 1))).toEqual(['1', '11', '12']);
  });

  it('count in names inside names too', () => {
    const doc = book(
      [
        ['1', '=Outer'],
        ['2', '=Outer'],
      ],
      [FIRST, { name: 'Outer', formula: '=FirstInRow*100' }],
    );
    expect([0, 1].map((row) => shown(doc, row, 1))).toEqual(['100', '200']);
  });
});

describe('names of one worksheet', () => {
  const twoSheets = (): RsfDocument => {
    const doc = book([['1', '=Here', '=Other!Here', '=Data!Here', '=Global']], []);
    const other = doc.createWorksheetFromValues('Other', [['2', '=Here', '=Data!Here', '=Global']], 4);
    doc.insertSheetAt(1, other);
    doc.setNames([
      { name: 'Here', sheetId: doc.sheets[0].id, formula: '=Data!$A$1' },
      { name: 'Here', sheetId: other.id, formula: '=Other!$A$1' },
      { name: 'Here', sheetId: null, formula: '=99' },
      { name: 'Global', sheetId: null, formula: '=Here' },
    ]);
    return doc;
  };

  it('go before those of the workbook on it, and can be named from elsewhere', () => {
    const doc = twoSheets();
    expect([1, 2, 3, 4].map((col) => shown(doc, 0, col))).toEqual(['1', '2', '1', '99']);
    expect([1, 2, 3].map((col) => shown(doc, 0, col, 1))).toEqual(['2', '1', '99']);
  });

  it('are looked up again when worksheets come, go or are renamed', () => {
    const doc = twoSheets();
    expect(shown(doc, 0, 2)).toBe('2');
    const removed = doc.removeSheet(doc.sheets[1].id)!;
    expect(shown(doc, 0, 2)).toBe('99');
    doc.insertSheetAt(1, removed.sheet);
    expect(shown(doc, 0, 2)).toBe('2');
    doc.renameSheet(removed.sheet.id, 'New');
    expect(shown(doc, 0, 2)).toBe('99');
  });
});

describe('results that go by names', () => {
  it('follow a change of the cells they stand for, and of what they stand for', () => {
    const doc = book(
      [['1', '=SUM(Sales)', '=Rate*2'], ['2'], ['3']],
      [SALES, { name: 'Rate', formula: '=4' }],
    );
    expect([shown(doc, 0, 1), shown(doc, 0, 2)]).toEqual(['6', '8']);
    doc.setCell(2, 0, '30');
    expect(shown(doc, 0, 1)).toBe('33');
    doc.setNames([{ name: 'Sales', sheetId: null, formula: '=Data!$A$2:$A$3' }]);
    expect([shown(doc, 0, 1), shown(doc, 0, 2)]).toEqual(['32', '#NAME?']);
    doc.setCell(0, 2, '=SUM(Sales,1)');
    expect(shown(doc, 0, 2)).toBe('33');
  });

  it('are found by INDIRECT when they stand for cells', () => {
    const names = [SALES, { name: 'Rate', formula: '=4' }];
    expect(result('=SUM(INDIRECT("Sales"))', names)).toBe('6');
    expect(result('=SUM(INDIRECT("Data!sales"))', names)).toBe('6');
    expect(result('=INDIRECT("Rate")', names)).toBe('#REF!');
    expect(result('=INDIRECT("Nothing")', names)).toBe('#REF!');
  });
});

describe('what can be a name', () => {
  it('is a word that reads as nothing else in a formula', () => {
    for (const name of ['Sales', '売上', '_x', '\\tax', 'Taxes2026', 'Q1.Total', 'ABCD1', 'what?', 'Rate']) {
      expect(isNameText(name), name).toBe(true);
    }
    for (const name of [
      '',
      'A1',
      'Tax2026',
      'xfd1048576',
      '$A$1',
      'R',
      'c',
      'R1C1',
      'RC',
      'TRUE',
      '1st',
      'two words',
      'a-b',
      'a!b',
    ]) {
      expect(isNameText(name), name).toBe(false);
    }
  });
});
