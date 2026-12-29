// SPDX-License-Identifier: MIT
/**
 * References written in ways of other spreadsheets: a range that leaves out
 * the blank rows and columns at its ends, and worksheets and names with
 * characters that end a word elsewhere.
 */
import { describe, expect, it } from 'vitest';
import { adjustFormulaForAxis, renameSheetInFormula, shiftFormulaRefs } from '../../../src/core/formula';
import { exactText } from '../../../src/core/formula/value';
import { RsfDocument } from '../../../src/core/rsf/document';

/** A workbook with a worksheet for each of `sheets`: its rows, cells separated by `|`. */
function book(sheets: Readonly<Record<string, string>>): RsfDocument {
  const doc = RsfDocument.empty('t.rsf', 30, 12);
  Object.entries(sheets).forEach(([name, rows], at) => {
    if (at === 0) {
      doc.sheets[0].name = name;
    } else {
      doc.insertSheetAt(at, doc.createWorksheet(name, 30, 12));
    }
    const sheet = doc.sheets[at];
    rows
      .split('\n')
      .forEach((row, r) => row.split('|').forEach((input, c) => sheet.setCell(r, c, input.trim())));
  });
  return doc;
}
const CELLS = '|||\n|1|2|\n|3|4|\n|||\n|||';

/** What `formula` gives in a cell away from the others, as text. */
function value(doc: RsfDocument, formula: string): string {
  doc.setCell(20, 8, formula);
  return exactText(doc.evaluateInSheet(doc.sheets[0], 20, 8));
}

describe('a range with a dot at its colon', () => {
  it('leaves out the blank rows and columns at that end, or at both', () => {
    const doc = book({ Main: CELLS });
    const size = (range: string): string => value(doc, `=ROWS(${range})&"x"&COLUMNS(${range})`);
    expect(size('A1:D5')).toBe('5x4');
    expect(size('A1.:D5')).toBe('4x3');
    expect(size('A1:.D5')).toBe('3x3');
    expect(size('A1.:.D5')).toBe('2x2');
    expect(size('$A$1.:.$D$5')).toBe('2x2');
    expect(value(doc, '=SUM(1:.5)')).toBe('10');
    expect(value(doc, '=ROWS(B.:.C)')).toBe('2');
    expect(value(doc, '=INDEX(A1.:.D5,1,1)')).toBe('1');
  });

  it('can be on another worksheet', () => {
    const doc = book({ Main: '', 'Q 1': CELLS });
    expect(value(doc, "=ROWS('Q 1'!A1:.D5)")).toBe('3');
    expect(value(doc, "=ROWS('Q 1'!A.:.D)")).toBe('2');
    expect(value(doc, "=ROWS('Q 1'!1.:.5)")).toBe('2');
  });

  it('reads the same after a number, whose own dot it is not', () => {
    const doc = book({ Main: CELLS });
    expect(value(doc, '=ROWS(1:.5)')).toBe('3');
    expect(value(doc, '=1.+.5')).toBe('1.5');
    expect(value(doc, '=A1:.')).toBe('#ERROR!');
  });

  it('keeps its dots when rows are inserted, and when it is filled or its worksheet renamed', () => {
    expect(adjustFormulaForAxis('=SUM(A2:.B9,A2.:B9,A2.:.B9)', 'row', 'insert', 0, 1)).toBe(
      '=SUM(A3:.B10,A3.:B10,A3.:.B10)',
    );
    expect(shiftFormulaRefs('=SUM(A2:.B9,A.:.B,2.:3)', 1, 1)).toBe('=SUM(B3:.C10,B.:.C,3.:4)');
    expect(renameSheetInFormula('=SUM(Data!A2:.B9)', 'Data', 'New one')).toBe("=SUM('New one'!A2:.B9)");
  });
});

describe('worksheets and names with characters of their own', () => {
  it('reads a worksheet without the quotes other software leaves out', () => {
    const doc = book({ Main: '', '2024_plan': '7', '売上（税込）': '8', '1月': '9' });
    expect(value(doc, '=2024_plan!A1+1')).toBe('8');
    expect(value(doc, '=売上（税込）!A1+1')).toBe('9');
    expect(value(doc, '=SUM(1月!A1:B2)')).toBe('9');
  });

  it('still reads a number and an operator where no worksheet is meant', () => {
    const doc = book({ Main: CELLS });
    expect(value(doc, '=2024+B2')).toBe('2025');
    expect(value(doc, '=1e3+1')).toBe('1001');
    expect(value(doc, '=2024_plan')).toBe('#ERROR!');
  });

  it('reads names with a middle dot, wide or narrow', () => {
    const doc = book({ Main: CELLS });
    doc.setNames([
      { sheetId: null, name: '売上・仕入', formula: '=Main!$B$2:$C$3' },
      { sheetId: null, name: 'ﾃﾞｰﾀ･1', formula: '=5' },
    ]);
    expect(value(doc, '=SUM(売上・仕入)')).toBe('10');
    expect(value(doc, '=ﾃﾞｰﾀ･1+1')).toBe('6');
  });
});
