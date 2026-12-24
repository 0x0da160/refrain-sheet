// SPDX-License-Identifier: MIT
/** Formulas that each read the one before them, far more than fit on the call stack at once. */
import { describe, expect, it } from 'vitest';
import { RsfDocument } from '../../src/core/workbook/rsf-document';

const ROWS = 20_000;

/** A worksheet with 1 in A1 and a formula in every row of column B. */
function chain(formula: (row: number) => string, rows = ROWS): RsfDocument {
  const doc = RsfDocument.empty('t.rsf', rows, 4);
  doc.setCell(0, 0, '1');
  for (let row = 1; row <= rows; row++) {
    doc.setCell(row - 1, 1, formula(row));
  }
  return doc;
}

describe('long chains of formulas', () => {
  it('are worked out from whichever end is asked for first', () => {
    const down = chain((row) => (row === 1 ? '=A1' : `=B${row - 1}+$A$1`));
    expect(down.getDisplayValue(ROWS - 1, 1)).toBe(String(ROWS));
    const up = chain((row) => (row === ROWS ? '=A1' : `=B${row + 1}+$A$1`));
    expect(up.getDisplayValue(0, 1)).toBe(String(ROWS));
  });

  it('give no error for a function to hide', () => {
    const doc = chain((row) => (row === 1 ? '=A1' : `=IFERROR(SUM(B${row - 1},$A$1),0)`));
    expect(doc.getDisplayValue(ROWS - 1, 1)).toBe(String(ROWS));
  });

  it('follow a change at the other end', () => {
    const doc = chain((row) => (row === 1 ? '=A1' : `=B${row - 1}+1`));
    expect(doc.getDisplayValue(ROWS - 1, 1)).toBe(String(ROWS));
    doc.setCell(0, 0, '11');
    expect(doc.getDisplayValue(ROWS - 1, 1)).toBe(String(ROWS + 10));
  });

  it('are found to be circular references', () => {
    const doc = chain((row) => `=B${row === 1 ? ROWS : row - 1}+1`);
    expect(doc.getDisplayValue(ROWS - 1, 1)).toBe('#CYCLE!');
    expect(doc.getDisplayValue(ROWS / 2, 1)).toBe('#CYCLE!');
    doc.setCell(0, 1, '1');
    expect(doc.getDisplayValue(ROWS - 1, 1)).toBe(String(ROWS));
  });

  it('do not have a formula that reads the ends of many start over for each', () => {
    const rows = 10_000;
    const cols = 9;
    const doc = RsfDocument.empty('t.rsf', rows, cols + 1);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        doc.setCell(row, col, col === 0 ? '1' : `=${'ABCDEFGHI'[col - 1]}${row + 1}+1`);
      }
    }
    // The sum is as deep as formulas nest, so each of the chains goes too deep.
    doc.setCell(0, cols, `=SUM(I1:I${rows})`);
    for (let row = 1; row <= 57; row++) {
      doc.setCell(row, cols, `=J${row}+1`);
    }
    const start = performance.now();
    expect(doc.getDisplayValue(57, cols)).toBe(String(rows * cols + 57));
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
