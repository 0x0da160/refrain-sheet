// SPDX-License-Identifier: MIT
/** Data > Check Values > Check Cells…: every cell that breaks its rule, on a worksheet or across the workbook. */
import { describe, expect, it } from 'vitest';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { CellValidation, ValidationRule } from '../../../../src/core/workbook/validation/rule';
import { checkValidations } from '../../../../src/core/workbook/validation/scan';
import { Worksheet } from '../../../../src/core/workbook/worksheet';

const at = (rule: ValidationRule, more: Partial<CellValidation> = {}): CellValidation => ({
  top: 0,
  left: 0,
  bottom: 9,
  right: 0,
  rule,
  ...more,
});

/** A workbook of worksheets with these cells and rules, by their ids. */
function book(...all: Array<readonly [id: string, rows: string[][], rules: CellValidation[]]>): RsfDocument {
  const doc = RsfDocument.empty('book.rsf', 1, 1);
  (doc.sheets as Worksheet[]).splice(
    0,
    doc.sheets.length,
    ...all.map(([id, rows, rules]) => {
      const sheet = Worksheet.fromValues(id, `Sheet ${id}`, rows, rows[0].length);
      sheet.validations = rules;
      return sheet;
    }),
  );
  return doc;
}

const check = (doc: RsfDocument, limit?: number) => checkValidations(doc, doc.sheets, limit);

describe('checkValidations', () => {
  it('lists each broken cell in reading order, stopping at the last row with data', () => {
    const rows = [
      ['Qty', 'Code'],
      ['3', 'AB'],
      ['x', ''],
      ['', 'ABCD'],
      ['', ''],
      ['', ''],
    ];
    const { issues, truncated } = check(
      book([
        'a',
        rows,
        [
          at(
            { kind: 'integer', operator: 'greaterThanOrEqual', value1: '0' },
            { top: 1, bottom: 5, toEnd: true },
          ),
          at(
            { kind: 'textLength', operator: 'lessThanOrEqual', value1: '3' },
            { top: 1, bottom: 5, left: 1, right: 1, required: true },
          ),
        ],
      ]),
    );
    expect(truncated).toBe(false);
    expect(issues.map((i) => [i.row, i.col, i.problem])).toEqual([
      [2, 0, 'notNumber'],
      [2, 1, 'required'],
      [3, 1, 'tooLong'],
    ]);
    expect(issues[0]).toMatchObject({ sheetId: 'a', sheetName: 'Sheet a', value: 'x' });
  });

  it('judges the result of a formula, and says what the cell shows', () => {
    const rule = at({ kind: 'number', operator: 'lessThan', value1: '5' }, { bottom: 1 });
    const { issues } = check(book(['a', [['=2+2'], ['=2*4']], [rule]]));
    expect(issues).toMatchObject([{ row: 1, value: '8', problem: 'tooLarge' }]);
  });

  it('finds values that broke a rule which only warns or says nothing, too', () => {
    const rule = at({ kind: 'list', values: ['ok'] }, { bottom: 1, reaction: 'none' });
    expect(check(book(['a', [['no'], ['ok']], [rule]])).issues).toHaveLength(1);
  });

  it('still reports a required column that is entirely blank', () => {
    const rows = [
      ['1', ''],
      ['2', ''],
    ];
    const rule = at({ kind: 'list', values: ['y'] }, { left: 1, right: 1, bottom: 1, required: true });
    expect(check(book(['a', rows, [rule]])).issues.map((i) => [i.row, i.col])).toEqual([
      [0, 1],
      [1, 1],
    ]);
  });

  it('shares one limit across worksheets and says when it stopped', () => {
    const rule = at({ kind: 'list', values: ['ok'] }, { bottom: 2 });
    const doc = book(['a', [['no'], ['no'], ['ok']], [rule]], ['b', [['no'], ['no'], ['no']], [rule]]);
    expect(check(doc, 10).issues).toHaveLength(5);
    const cut = check(doc, 3);
    expect(cut.truncated).toBe(true);
    expect(cut.issues.map((i) => i.sheetId)).toEqual(['a', 'a', 'b']);
    expect(check(book(['c', [['no']], []])).issues).toEqual([]);
  });
});
