// SPDX-License-Identifier: MIT
/**
 * Formulas next to one set of cells, and the values two programs agree on:
 * the numbers in the tables were worked out by LibreOffice or with mpmath, not
 * by the app. An error LibreOffice names otherwise is the one the function is
 * documented to give.
 */
import { expect, it } from 'vitest';
import { exactText } from '../../src/core/formula/value';
import { RsfDocument } from '../../src/core/rsf/document';
import { formulaTable } from './workbook-values';

/** Two columns of numbers, whole numbers, a mix of values, payments with their dates, and a table with criteria. */
const ROWS = `
  3.1|2.9|4|1|-1000|43845|Item|Size|Qty|Price
  4.7|5.1|2|a|200|44027|Pen|9|12|1.5
  2.2|1.8|7|=TRUE|250|44256|Ink|4|7|3.25
  8.9|9.4|4||300|44561|Pen|6|5|1.75
  5.5|6.2|9|-2|320|44742|Cap|9||2
  7.3|6.9|2|0|400|44985|Pencil|7|20|0.5
  1.4|2.3|4|="3"|||Ink|9|7|3
  6.6|7.7|8|5
  9.8|9.1|5|2.5
  4.1|3.6|7|b

  ||||||Item|Size|Qty|Size
  ||||||Pen|>5||<9
  ||||||="=Ink"
  |||||||9|>10
`;
const CELLS = ROWS.trim()
  .split('\n')
  .map((line) => line.trim().split('|'));

/** One test for each line of `table`: `SINH(1.25) → 1.6019…`, a text in quotes. */
export function givesValues(table: string): void {
  it.each(formulaTable(table))('%s is %s', (formula, wanted) => {
    const doc = RsfDocument.empty('t.rsf', 60, 40);
    CELLS.forEach((cells, row) => cells.forEach((input, col) => doc.setCell(row, col, input)));
    doc.setCell(20, 8, formula);
    const value = doc.evaluateInSheet(doc.sheets[0], 20, 8);
    if (value.type !== 'number') {
      expect(value.type === 'string' ? JSON.stringify(value.value) : exactText(value)).toBe(wanted);
      return;
    }
    const number = Number(wanted);
    expect(Math.abs(value.value - number), `${value.value}`).toBeLessThanOrEqual(Math.abs(number) * 1e-12);
  });
}
