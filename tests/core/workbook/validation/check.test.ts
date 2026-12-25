// SPDX-License-Identifier: MIT
/** Which data-validation rules are ones the app can go by. */
import { describe, expect, it } from 'vitest';
import { validateValidation } from '../../../../src/core/workbook/validation/check';
import {
  type CellValidation,
  MAX_MESSAGE_TEXT,
  MAX_MESSAGE_TITLE,
  MAX_VALIDATION_LIST_VALUES,
  type ValidationRule,
} from '../../../../src/core/workbook/validation/rule';

const at = (rule: ValidationRule, more: Partial<CellValidation> = {}): CellValidation => ({
  top: 0,
  left: 0,
  bottom: 1,
  right: 1,
  rule,
  ...more,
});
const isFine = (own: CellValidation): boolean => validateValidation(own, 4, 4) === own;
const allows = (rule: ValidationRule): boolean => isFine(at(rule));

describe('validateValidation', () => {
  it('rejects out-of-range coordinates and top > bottom / left > right', () => {
    const list: ValidationRule = { kind: 'list', values: ['x'] };
    expect(isFine(at(list))).toBe(true);
    expect(isFine(at(list, { bottom: 99 }))).toBe(false);
    expect(isFine(at(list, { right: 99 }))).toBe(false);
    expect(isFine(at(list, { top: 3, bottom: 1 }))).toBe(false);
    expect(isFine(at(list, { areas: [] }))).toBe(false);
  });

  it('rejects an empty, oversized, or blank-containing value list', () => {
    const many = (length: number): string[] => Array.from({ length }, (_, i) => String(i));
    expect(allows({ kind: 'list', values: many(MAX_VALIDATION_LIST_VALUES) })).toBe(true);
    expect(allows({ kind: 'list', values: many(MAX_VALIDATION_LIST_VALUES + 1) })).toBe(false);
    expect(allows({ kind: 'list', values: [] })).toBe(false);
    expect(allows({ kind: 'list', values: ['a', ''] })).toBe(false);
  });

  it('takes a formula for a list in cells and for a rule of its own, and nothing else', () => {
    expect(allows({ kind: 'source', formula: '=Lists!A1:A9' })).toBe(true);
    expect(allows({ kind: 'source', formula: 'Lists!A1:A9' })).toBe(false);
    expect(allows({ kind: 'formula', formula: '=A1>1' })).toBe(true);
    expect(allows({ kind: 'formula', formula: 'TRUE' })).toBe(false);
  });

  it('takes any number, date and time without limits, but every text has a length', () => {
    for (const kind of ['number', 'integer', 'date', 'time'] as const) {
      expect(allows({ kind }), kind).toBe(true);
      expect(allows({ kind, value1: '1' }), kind).toBe(false);
    }
    expect(allows({ kind: 'textLength' })).toBe(false);
  });

  it('takes numbers, dates, times and formulas as limits, as many as the comparison has', () => {
    const date = { kind: 'date', operator: 'greaterThan' } as const;
    expect(allows({ ...date, value1: '2026-01-01' })).toBe(true);
    expect(allows({ ...date, value1: '=TODAY()' })).toBe(true);
    expect(allows({ ...date, value1: 'soon' })).toBe(false);
    expect(allows({ ...date })).toBe(false);
    expect(allows({ ...date, value1: '1', value2: '2' })).toBe(false);
    const length = { kind: 'textLength', operator: 'between', value1: '1' } as const;
    expect(allows({ ...length, value2: '=B1' })).toBe(true);
    expect(allows(length)).toBe(false);
    expect(allows({ kind: 'time', operator: 'lessThan', value1: '17:30' })).toBe(true);
  });

  it('bounds the messages', () => {
    const any: ValidationRule = { kind: 'any' };
    const longest = { title: 'x'.repeat(MAX_MESSAGE_TITLE), text: 'x'.repeat(MAX_MESSAGE_TEXT) };
    expect(isFine(at(any, { prompt: longest, error: longest }))).toBe(true);
    expect(isFine(at(any, { prompt: { title: `${longest.title}x` } }))).toBe(false);
    expect(isFine(at(any, { error: { text: `${longest.text}x` } }))).toBe(false);
  });
});
