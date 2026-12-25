// SPDX-License-Identifier: MIT
/**
 * A worksheet's `validations` and `validationRules` keys in `.rsf`
 * (`src/core/rsf/validations.ts`,
 * knowledge/formats/rsf/json-document.md#validations): which of the two is
 * written, what the readers refuse, and the rules they skip so a later
 * release can add kinds.
 */
import { describe, expect, it } from 'vitest';
import {
  decodeRsfWorkbook,
  encodeRsfWorkbook,
  type RsfWorkbookData,
  type RsfWorksheetData,
} from '../../../src/core/rsf/codec';
import type { CellValidation, ValidationRule } from '../../../src/core/workbook/validation/rule';
import { rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';

const sheet: RsfWorksheetData = { id: 's1', name: 'Sheet1', rowCount: 20, columnCount: 4, cells: [] };
const book = (validations: CellValidation[]): RsfWorkbookData => ({
  delimiter: ',',
  activeSheetId: 's1',
  sheets: [{ ...sheet, validations }],
});
const at = (rule: ValidationRule, more: Partial<CellValidation> = {}): CellValidation => ({
  ...{ top: 0, left: 0, bottom: 1, right: 0 },
  rule,
  ...more,
});

/** The worksheet of the JSON text that is written for these rules. */
const written = (rules: CellValidation[]): Record<string, unknown> =>
  rsfTree(encodeRsfWorkbook(book(rules))).sheets[0] as Record<string, unknown>;

/** The rules read from a worksheet with these keys, or why it is not read. */
function read(keys: Record<string, unknown>): CellValidation[] | string | undefined {
  const tree = rsfTree(encodeRsfWorkbook(book([])));
  Object.assign(tree.sheets[0], keys);
  const decoded = decodeRsfWorkbook(rsfFromTree(tree));
  return decoded.ok ? decoded.data.sheets[0].validations : decoded.error;
}

const list: ValidationRule = { kind: 'list', values: ['a'] };

/** One rule of every kind, and everything a rule says beside it. */
const every: CellValidation[] = [
  at({ kind: 'any' }, { prompt: { title: 'Code', text: 'two\nlines' } }),
  at(list, { required: true, reaction: 'warning', error: { text: 'x' }, hidesList: true }),
  at({ kind: 'source', formula: '=$D$1:$D$9' }, { reaction: 'none', toEnd: true, bottom: 19 }),
  at({ kind: 'formula', formula: '=A1>0' }, { reaction: 'information' }),
  at({ kind: 'number' }),
  at({ kind: 'time', operator: 'lessThan', value1: '09:30' }),
  at(
    { kind: 'integer', operator: 'notBetween', value1: '=B1', value2: '9' },
    {
      right: 2,
      areas: [
        { top: 0, left: 0, bottom: 1, right: 0 },
        { top: 1, left: 2, bottom: 1, right: 2 },
      ],
    },
  ),
];

describe('data validation in an .rsf file', () => {
  it('comes back as it was, of every kind', () => {
    const decoded = decodeRsfWorkbook(encodeRsfWorkbook(book(every)));
    expect(decoded.ok && decoded.data.sheets[0].validations).toEqual(every);
  });

  it('is written as the first releases read it when that says all of it', () => {
    const rules = [
      at(list, { required: true, toEnd: true }),
      at({ kind: 'date', operator: 'between', value1: '2026-01-01', value2: '2026-12-31' }),
      at({ kind: 'integer', operator: 'lessThanOrEqual', value1: '-3' }),
    ];
    expect(written(rules)).toMatchObject({
      validations: [
        { range: 'A1:A2', list: ['a'], required: true, toEnd: true },
        { range: 'A1:A2', type: 'date', min: '2026-01-01', max: '2026-12-31' },
        { range: 'A1:A2', max: -3, integer: true },
      ],
    });
    expect(written(rules)).not.toHaveProperty('validationRules');
  });

  it('is written once, in the later key, when a single rule needs that', () => {
    const more: Array<[string, CellValidation]> = [
      ['a message', at(list, { prompt: { text: 'x' } })],
      ['a reaction', at(list, { reaction: 'none' })],
      ['no button', at(list, { hidesList: true })],
      ['cells for the values', at({ kind: 'source', formula: '=B1:B2' })],
      ['a time', at({ kind: 'time' })],
      ['a formula for a limit', at({ kind: 'number', operator: 'lessThanOrEqual', value1: '=B1' })],
      ['another comparison', at({ kind: 'number', operator: 'lessThan', value1: '1' })],
      ['a number as it was typed', at({ kind: 'number', operator: 'lessThanOrEqual', value1: '1,000' })],
      ['a date as it was typed', at({ kind: 'date', operator: 'lessThanOrEqual', value1: '2026/1/5' })],
      [
        'a length that is no whole number',
        at({ kind: 'textLength', operator: 'lessThanOrEqual', value1: '1.5' }),
      ],
    ];
    for (const [what, own] of more) {
      const keys = written([at(list), own]);
      expect(keys, what).not.toHaveProperty('validations');
      expect(keys.validationRules, what).toHaveLength(2);
    }
    const many = Array.from({ length: 65 }, () => at(list));
    expect(written(many)).not.toHaveProperty('validations');
    expect(written(many.slice(1))).toHaveProperty('validations');
  });

  it('is spelled with ranges, words and formulas', () => {
    const { validationRules } = written(every.slice(1, 3).concat(every[6]));
    expect(validationRules).toEqual([
      {
        range: 'A1:A2',
        required: true,
        reaction: 'warning',
        error: { text: 'x' },
        hidesList: true,
        rule: { kind: 'list', values: ['a'] },
      },
      { range: 'A1:A20', toEnd: true, reaction: 'none', rule: { kind: 'source', formula: '=$D$1:$D$9' } },
      {
        range: 'A1:C2',
        areas: ['A1:A2', 'C2:C2'],
        rule: { kind: 'integer', operator: 'notBetween', value1: '=B1', value2: '9' },
      },
    ]);
  });

  it('leaves out a rule with a kind or a word of a later release, and opens', () => {
    const range = 'A1:A2';
    const fine = { range, rule: { kind: 'number' } };
    const later = [
      { range, rule: { kind: 'phoneNumber' } },
      { range, rule: { kind: 'number', operator: 'near', value1: '1' } },
      { range, reaction: 'shake', rule: { kind: 'number' } },
    ];
    expect(read({ validationRules: [later[0], fine, later[1], later[2]] })).toEqual([at({ kind: 'number' })]);
  });

  it('goes by the later key when a file has both', () => {
    const keys = {
      validations: [{ range: 'A1:A2', list: ['old'] }],
      validationRules: [{ range: 'A1:A2', rule: { kind: 'number' } }],
    };
    expect(read(keys)).toEqual([at({ kind: 'number' })]);
  });

  it('reads a date the first releases took that no cell can hold', () => {
    const before = [{ range: 'A1:A2', type: 'date', min: '1850-01-01' }];
    expect(read({ validations: before })).toEqual([
      at({ kind: 'date', operator: 'greaterThanOrEqual', value1: '0' }),
    ]);
  });

  it.each([
    ['no rule', { range: 'A1:A2' }],
    ['a range outside the worksheet', { range: 'A1:A21', rule: { kind: 'number' } }],
    [
      'ranges that are not in its range',
      { range: 'A1:A2', areas: ['A1:A1', 'B1:B1'], rule: { kind: 'number' } },
    ],
    ['a limit that is a number', { range: 'A1:A2', rule: { kind: 'number', operator: 'equal', value1: 1 } }],
    ['one limit of two', { range: 'A1:A2', rule: { kind: 'number', operator: 'between', value1: '1' } }],
    ['a list that is empty', { range: 'A1:A2', rule: { kind: 'list', values: [] } }],
    ['cells without a formula', { range: 'A1:A2', rule: { kind: 'source', formula: 'B1:B2' } }],
    ['a message that is text', { range: 'A1:A2', prompt: 'x', rule: { kind: 'any' } }],
    [
      'a title that is too long',
      { range: 'A1:A2', prompt: { title: 'x'.repeat(33) }, rule: { kind: 'any' } },
    ],
    ['required set to false', { range: 'A1:A2', required: false, rule: { kind: 'number' } }],
  ])('is refused with %s', (_, rule) => {
    expect(read({ validationRules: [rule] })).toBe('bad-shape');
  });
});
