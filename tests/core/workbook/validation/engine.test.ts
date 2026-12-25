// SPDX-License-Identifier: MIT
/** Which values break a data-validation rule, and what the list of one offers. */
import { describe, expect, it } from 'vitest';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { CellStyle, NumberFormat } from '../../../../src/core/workbook/cell/style';
import type {
  CellValidation,
  ValidationProblem,
  ValidationRule,
} from '../../../../src/core/workbook/validation/rule';
import { Worksheet } from '../../../../src/core/workbook/worksheet';

function book(rows: ReadonlyArray<readonly string[]>): RsfDocument {
  const doc = RsfDocument.empty('book.rsf', rows.length, Math.max(...rows.map((row) => row.length)));
  rows.forEach((row, r) => row.forEach((text, c) => text !== '' && doc.setCell(r, c, text)));
  return doc;
}

/** The rule for the first column of `doc`. */
const inColumn = (
  doc: RsfDocument,
  rule: ValidationRule,
  more: Partial<CellValidation> = {},
): CellValidation => ({ top: 0, left: 0, bottom: doc.rowCount - 1, right: 0, rule, ...more });

/** What is wrong with each cell of the first column. */
function problems(
  rows: ReadonlyArray<readonly string[]>,
  rule: ValidationRule,
  more: Partial<CellValidation> = {},
): Array<ValidationProblem | null> {
  const doc = book(rows);
  const own = inColumn(doc, rule, more);
  return rows.map((_, row) => doc.validationProblem(doc.activeSheet, own, row, 0));
}

/** What is wrong with `text` alone in a cell. */
const problem = (
  rule: ValidationRule,
  text: string,
  more: Partial<CellValidation> = {},
): ValidationProblem | null => problems([[text]], rule, more)[0];

describe('a blank cell', () => {
  const list: ValidationRule = { kind: 'list', values: ['a'] };

  it('passes unless the rule is required; whitespace counts as blank', () => {
    expect(problem(list, '')).toBeNull();
    expect(problem(list, '  ')).toBeNull();
    expect(problem({ kind: 'number', operator: 'greaterThan', value1: '1' }, '')).toBeNull();
    expect(problem(list, '', { required: true })).toBe('required');
    expect(problem(list, ' ', { required: true })).toBe('required');
    expect(problem(list, 'a', { required: true })).toBeNull();
    expect(problem(list, 'b')).toBe('notInList');
  });

  it('is the only thing a rule for any value can ask for', () => {
    expect(problem({ kind: 'any' }, 'whatever')).toBeNull();
    expect(problem({ kind: 'any' }, '')).toBeNull();
  });
});

describe('a list written out in the rule', () => {
  it('holds its values in upper and lower case as they are', () => {
    const rule: ValidationRule = { kind: 'list', values: ['Red', 'Green', 'Blue'] };
    expect(problem(rule, 'Red')).toBeNull();
    expect(problem(rule, 'red')).toBe('notInList');
    expect(problem(rule, 'Purple')).toBe('notInList');
  });

  it('holds numbers, dates and TRUE as what is typed for them', () => {
    const rule: ValidationRule = { kind: 'list', values: ['1', '2.50', '50%', '2026-01-05', 'TRUE'] };
    for (const text of ['1', '1.0', '2.5', '0.5', '2026-01-05', 'TRUE', '=1+0', '=1=1']) {
      expect(problem(rule, text), text).toBeNull();
    }
    expect(problem(rule, '3')).toBe('notInList');
    expect(problem(rule, "'1")).toBe('notInList');
  });
});

describe('a number, a date, a time and a length', () => {
  it('number: any number without a comparison, whole ones only when asked', () => {
    expect(problem({ kind: 'number' }, '-3.5')).toBeNull();
    expect(problem({ kind: 'number' }, 'x')).toBe('notNumber');
    const whole: ValidationRule = { kind: 'integer', operator: 'between', value1: '1', value2: '10' };
    expect(problem(whole, '10')).toBeNull();
    expect(problem(whole, '2.5')).toBe('notInteger');
    expect(problem(whole, '0')).toBe('tooSmall');
    expect(problem(whole, '11')).toBe('tooLarge');
    expect(problem(whole, '1/0')).toBe('notNumber');
    expect(problem(whole, '=1/0')).toBe('notNumber');
    expect(problem(whole, 'TRUE')).toBe('notNumber');
  });

  it.each([
    ['equal', [null, 'notAllowed', 'notAllowed']],
    ['notEqual', ['notAllowed', null, null]],
    ['greaterThan', ['tooSmall', 'tooSmall', null]],
    ['greaterThanOrEqual', [null, 'tooSmall', null]],
    ['lessThan', ['tooLarge', null, 'tooLarge']],
    ['lessThanOrEqual', [null, null, 'tooLarge']],
    ['between', [null, 'tooSmall', null]],
    ['notBetween', ['notAllowed', null, 'notAllowed']],
  ] as const)('compares a number: %s', (operator, expected) => {
    const isPair = operator === 'between' || operator === 'notBetween';
    const rule = { kind: 'number', operator, value1: '5', ...(isPair ? { value2: '9' } : {}) } as const;
    expect(problems([['5'], ['4.9'], ['7']], rule)).toEqual(expected);
  });

  it('finds nothing between a limit and a smaller one', () => {
    const rule: ValidationRule = { kind: 'number', operator: 'between', value1: '=B1', value2: '=C1' };
    const rows = [
      ['5', '1', '9'],
      ['5', '9', '1'],
    ];
    expect(problems(rows, rule)).toEqual([null, 'tooSmall']);
    expect(problems(rows, { ...rule, operator: 'notBetween' })).toEqual(['notAllowed', null]);
  });

  it('text length counts characters, not UTF-16 units, and the ones of a number too', () => {
    const rule: ValidationRule = { kind: 'textLength', operator: 'between', value1: '2', value2: '3' };
    expect(problem(rule, 'a')).toBe('tooShort');
    expect(problem(rule, 'abcd')).toBe('tooLong');
    expect(problem(rule, '日本語')).toBeNull();
    expect(problem(rule, '😀😀')).toBeNull(); // 4 UTF-16 units, 2 characters
    expect(problem(rule, '123')).toBeNull();
    expect(problem(rule, '1234')).toBe('tooLong');
  });

  it('date: days that exist, compared as days', () => {
    const rule: ValidationRule = {
      kind: 'date',
      operator: 'between',
      value1: '2026-01-01',
      value2: '2026-12-31',
    };
    expect(problem(rule, '2026-09-29')).toBeNull();
    expect(problem(rule, '2026-02-30')).toBe('notDate');
    expect(problem(rule, 'soon')).toBe('notDate');
    expect(problem(rule, '2025-12-31')).toBe('tooEarly');
    expect(problem(rule, '2027-01-01')).toBe('tooLate');
    expect(problem({ kind: 'date' }, '2024-02-29')).toBeNull();
    // Another spelling, and a cell that has it as text, as from a CSV file.
    expect(problem(rule, '2026/09/29')).toBeNull();
    // The day has gone by the end of it: 2026-12-31 15:00 is after 2026-12-31.
    expect(problem(rule, '=DATE(2026,12,31)+0.5')).toBe('tooLate');
  });

  it('date and time without limits: a number is one when it is shown as one', () => {
    const doc = book([['46000'], ['46000'], ['2026-01-05'], ['0.5'], ['=NOW()'], ['12']]);
    const show = (row: number, numberFormat: CellStyle['numberFormat']): void =>
      doc.setCellStyleOn(undefined, row, 0, { numberFormat });
    show(0, { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy-mm-dd' });
    show(3, { kind: 'number', decimals: 0, thousands: false, dateFormat: 'h:mm' });
    const at = (kind: 'date' | 'time', row: number): ValidationProblem | null =>
      doc.validationProblem(doc.activeSheet, inColumn(doc, { kind }), row, 0);
    expect([0, 1, 2, 4, 5].map((row) => at('date', row))).toEqual([null, 'notDate', null, null, 'notDate']);
    expect([3, 5].map((row) => at('time', row))).toEqual([null, 'notTime']);
  });

  it('time: from one time of the day to another', () => {
    const rule: ValidationRule = {
      kind: 'time',
      operator: 'between',
      value1: '09:00',
      value2: '=TIME(14,0,0)',
    };
    expect(problem(rule, '13:00')).toBeNull();
    expect(problem(rule, '=13/24')).toBeNull();
    expect(problem(rule, '08:59')).toBe('tooEarly');
    expect(problem(rule, '14:01')).toBe('tooLate');
    expect(problem(rule, 'noon')).toBe('notTime');
  });

  it('a limit moves along with the cells, and one in a blank cell allows everything', () => {
    const rule: ValidationRule = { kind: 'number', operator: 'lessThanOrEqual', value1: '=B1' };
    const rows = [
      ['5', '5'],
      ['5', '4'],
      ['5', ''],
      ['5', 'x'],
      ['5', '=1/0'],
    ];
    expect(problems(rows, rule)).toEqual([null, 'tooLarge', null, 'notAllowed', 'notAllowed']);
    // Then it is 0.
    expect(problems(rows, rule, { required: true })[2]).toBe('tooLarge');
  });

  it('a limit the app cannot work out allows everything', () => {
    const rule: ValidationRule = { kind: 'number', operator: 'lessThan', value1: '=LATERFUNCTION(1)' };
    expect(problem(rule, '5')).toBeNull();
  });
});

describe('a formula', () => {
  it('allows what it comes to TRUE for, or to a number other than 0', () => {
    const rule: ValidationRule = { kind: 'formula', formula: '=B1' };
    const rows = [
      ['a', 'TRUE'],
      ['a', 'FALSE'],
      ['a', '=1/0'],
      ['a', 'text'],
      ['a', '-1'],
      ['a', '0'],
      ['a', '1'],
    ].map(([text, result]) => [text, result === 'TRUE' || result === 'FALSE' ? `=${result}` : result]);
    expect(problems(rows, rule)).toEqual([
      null,
      'notAllowed',
      'notAllowed',
      'notAllowed',
      null,
      'notAllowed',
      null,
    ]);
  });

  it('sees the value that was entered, such as for one that must not come twice', () => {
    const rule: ValidationRule = { kind: 'formula', formula: '=COUNTIF($A$1:$A$3,A1)=1' };
    expect(problems([['a'], ['b'], ['a']], rule)).toEqual(['notAllowed', null, 'notAllowed']);
  });

  it('is not gone by when it has a function the app does not know', () => {
    expect(problem({ kind: 'formula', formula: '=LATERFUNCTION(A1)' }, 'a')).toBeNull();
    expect(problem({ kind: 'formula', formula: '=(' }, 'a')).toBeNull();
  });
});

describe('a list in cells', () => {
  const rows = [
    ['TEST', '1'],
    ['invalid', '1.1'],
    ['1.1', 'Test'],
    ['1.9', '=1=0'],
    ["'1.1", '08:00'],
    ['=1=1', ''],
    ['=1=0', '1.1'],
  ];

  it('holds text in any case, and numbers only as numbers', () => {
    const rule: ValidationRule = { kind: 'source', formula: '=$B$1:$B$7' };
    expect(problems(rows, rule)).toEqual([
      null,
      'notInList',
      null,
      'notInList',
      'notInList',
      'notInList',
      null,
    ]);
  });

  it('is read again when one of its cells changes', () => {
    const doc = book([
      ['c', 'a'],
      ['', 'b'],
    ]);
    const own = inColumn(doc, { kind: 'source', formula: '=$B$1:$B$2' });
    const now = (): ValidationProblem | null => doc.validationProblem(doc.activeSheet, own, 0, 0);
    expect(now()).toBe('notInList');
    doc.setCell(1, 1, 'c');
    expect(now()).toBeNull();
  });

  it('can be on another worksheet, or be told by a formula', () => {
    const doc = book([
      ['pear', 'Fruit'],
      ['pear', 'Nuts'],
      ['pear', ''],
    ]);
    (doc.sheets as Worksheet[]).push(
      Worksheet.fromValues('f', 'Fruit', [['apple'], ['pear']], 1),
      Worksheet.fromValues('n', 'Nuts', [['almond'], ['walnut']], 1),
    );
    const at = (formula: string, row: number): ValidationProblem | null =>
      doc.validationProblem(doc.activeSheet, inColumn(doc, { kind: 'source', formula }), row, 0);
    expect(at('=Fruit!$A$1:$A$2', 0)).toBeNull();
    expect(at('=Nuts!$A$1:$A$2', 0)).toBe('notInList');
    const other = '=INDIRECT(B1&"!A1:A2")';
    expect([0, 1, 2].map((row) => at(other, row))).toEqual([null, 'notInList', null]);
    expect(at('=OFFSET(Fruit!$A$1,1,0,1,1)', 0)).toBeNull();
    // Cells that are gone say nothing about a value.
    expect(at('=#REF!', 0)).toBeNull();
  });

  it('can be the results of a formula', () => {
    const rule: ValidationRule = { kind: 'source', formula: '=FILTER($B$1:$B$3,$C$1:$C$3>1)' };
    const own = [
      ['b', 'a', '1'],
      ['a', 'b', '2'],
      ['C', 'c', '3'],
    ];
    expect(problems(own, rule)).toEqual([null, 'notInList', null]);
  });
});

describe('what a list offers', () => {
  const texts = (doc: RsfDocument, rule: ValidationRule, row = 0): string[] =>
    doc.validationChoices(inColumn(doc, rule), row, 0).map(({ text }) => text);

  it('is what is written out in the rule', () => {
    const doc = book([['']]);
    expect(texts(doc, { kind: 'list', values: ['b', 'a'] })).toEqual(['b', 'a']);
    expect(texts(doc, { kind: 'number' })).toEqual([]);
  });

  it('is what the cells show, without blanks and none twice', () => {
    const doc = book([['', '3'], ['', ''], ['', '=1+1'], ['', '3'], ['', 'x'], ['', '=1/0'], ['']]);
    expect(texts(doc, { kind: 'source', formula: '=$B$1:$B$7' })).toEqual(['3', '2', 'x']);
    expect(texts(doc, { kind: 'source', formula: '=B2:B4' }, 1)).toEqual(['2', '3', 'x']);
    expect(texts(doc, { kind: 'source', formula: '=#REF!' })).toEqual([]);
  });

  it('gives a cell the value, and the format it is shown in when it needs that', () => {
    const doc = book([
      ['', '0.5'],
      ['', '46000'],
      ['', '2026-01-05'],
      ['', '1234.5'],
      ['', '=1=1'],
    ]);
    const percent = { kind: 'percent', decimals: 0, thousands: false } as const;
    const custom: NumberFormat = { kind: 'number', decimals: 0, thousands: false, code: '"No. "0' };
    doc.setCellStyleOn(undefined, 0, 1, { numberFormat: percent });
    doc.setCellStyleOn(undefined, 1, 1, { numberFormat: custom });
    const own = inColumn(doc, { kind: 'source', formula: '=$B$1:$B$5' });
    const choices = doc.validationChoices(own, 0, 0);
    expect(choices.map(({ text }) => text)).toEqual(['50%', 'No. 46000', '2026-01-05', '1234.5', 'TRUE']);
    // Picking one leaves a value that keeps to the rule.
    choices.forEach(({ text, entered }) => {
      doc.setCell(0, 0, entered.input);
      expect(doc.validationProblem(doc.activeSheet, own, 0, 0), text).toBeNull();
    });
    expect(choices[1].entered).toEqual({ input: '46000', numberFormat: custom });
  });
});

describe('cells as other spreadsheets judge them', () => {
  it('rests a rule on the results and the formats of the cells it looks at', () => {
    // Blank limits, a limit that is a text, and the same rule for more than one cell.
    const rows = [
      ['9.7', 'text'],
      ['10.7', ''],
    ];
    const over: ValidationRule = { kind: 'number', operator: 'greaterThan', value1: '=B1' };
    expect(problems(rows, over)).toEqual(['notAllowed', null]);
    const between: ValidationRule = { kind: 'number', operator: 'between', value1: '=B2', value2: '=B1' };
    const pair = [
      ['10.7', '1'],
      ['x', ''],
    ];
    expect(problems(pair, between)[0]).toBeNull();
  });
});
