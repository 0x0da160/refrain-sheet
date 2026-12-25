// SPDX-License-Identifier: MIT
/** Which cells a data-validation rule is for, and which rule counts for a cell. */
import { describe, expect, it } from 'vitest';
import type { PrintArea } from '../../../../src/core/print-layout';
import { printAreaToText } from '../../../../src/core/workbook/print-area';
import {
  type CellValidation,
  findColumnValidation,
  findValidation,
  replacesValidation,
  validationPlaces,
  type ValidationRule,
  validationsOutside,
} from '../../../../src/core/workbook/validation/rule';

const LIST: ValidationRule = { kind: 'list', values: ['x'] };

const rule = (
  [top, left, bottom, right]: readonly [number, number, number, number],
  own: ValidationRule = LIST,
  more: Partial<CellValidation> = {},
): CellValidation => ({ top, left, bottom, right, rule: own, ...more });

const rows = (rules: readonly CellValidation[]): Array<[number, number]> =>
  rules.map((own) => [own.top, own.bottom]);

describe('findValidation', () => {
  const a = rule([0, 0, 1, 1]);
  const b = rule([1, 1, 2, 2], { kind: 'list', values: ['b'] });

  it('returns the rule covering the cell, or null when none does', () => {
    expect(findValidation([a], 0, 0)).toBe(a);
    expect(findValidation([a], 5, 5)).toBeNull();
  });

  it('when ranges overlap, the most recently applied rule (last in the array) wins', () => {
    expect(findValidation([a, b], 1, 1)).toBe(b);
    expect(findValidation([b, a], 1, 1)).toBe(a);
    expect(findValidation([a, b], 0, 0)).toBe(a);
  });

  it('counts only the ranges of a rule that has several, not what lies between them', () => {
    const areas = [
      { top: 0, left: 0, bottom: 0, right: 0 },
      { top: 2, left: 2, bottom: 2, right: 2 },
    ];
    const own = rule([0, 0, 2, 2], LIST, { areas });
    expect(findValidation([own], 2, 2)).toBe(own);
    expect(findValidation([own], 1, 1)).toBeNull();
  });
});

describe('column rules', () => {
  const column = rule([1, 0, 4, 0], LIST, { toEnd: true });

  it('cover every row below the header, the ones added at the end too', () => {
    expect(findValidation([column], 0, 0)).toBeNull();
    expect(findValidation([column], 1, 0)).toBe(column);
    const [longer] = validationPlaces.afterInsert([column], 'S', 'row', 5, 2);
    expect(longer).toMatchObject({ top: 1, bottom: 6, toEnd: true });
    expect(findValidation([longer], 6, 0)).toBe(longer);
    const range = rule([1, 0, 4, 0]);
    expect(rows(validationPlaces.afterInsert([range], 'S', 'row', 5, 2))).toEqual([[1, 4]]);
  });

  it('are found for the same columns, and replace a rule on those columns', () => {
    expect(findColumnValidation([column], 0, 0)).toBe(column);
    expect(findColumnValidation([column], 0, 1)).toBeNull();
    const next = rule([0, 0, 4, 0], { kind: 'number' }, { toEnd: true });
    expect(replacesValidation(next, column)).toBe(true);
    expect(replacesValidation(next, { ...column, left: 1, right: 1 })).toBe(false);
  });
});

describe('replacesValidation', () => {
  it('compares only the cells of two rules, not what they say', () => {
    const own = rule([0, 0, 2, 2]);
    expect(replacesValidation(rule([0, 0, 2, 2], { kind: 'number' }), own)).toBe(true);
    expect(replacesValidation(rule([0, 0, 3, 2]), own)).toBe(false);
    const areas: PrintArea[] = [
      { top: 0, left: 0, bottom: 0, right: 0 },
      { top: 2, left: 2, bottom: 2, right: 2 },
    ];
    const parted = rule([0, 0, 2, 2], LIST, { areas });
    expect(replacesValidation(parted, own)).toBe(false);
    expect(replacesValidation(rule([0, 0, 2, 2], { kind: 'any' }, { areas }), parted)).toBe(true);
  });
});

describe('rules follow row and column changes', () => {
  const { afterInsert, afterDelete, afterMove } = {
    afterInsert: validationPlaces.afterInsert.bind(validationPlaces),
    afterDelete: validationPlaces.afterDelete.bind(validationPlaces),
    afterMove: validationPlaces.afterMove.bind(validationPlaces),
  };
  const lines = (top: number, bottom: number): CellValidation => rule([top, 0, bottom, 0]);

  it('an insert above moves a range, inside grows it, and below leaves it', () => {
    expect(rows(afterInsert([lines(2, 4)], 'S', 'row', 2, 3))).toEqual([[5, 7]]);
    expect(rows(afterInsert([lines(2, 4)], 'S', 'row', 3, 3))).toEqual([[2, 7]]);
    expect(rows(afterInsert([lines(2, 4)], 'S', 'row', 5, 3))).toEqual([[2, 4]]);
    expect(afterInsert([lines(2, 4)], 'S', 'col', 0, 1)[0]).toMatchObject({ left: 1, right: 1 });
  });

  it('a delete shrinks a range and drops one with no cells left', () => {
    expect(rows(afterDelete([lines(2, 4)], 'S', 'row', 0, 2))).toEqual([[0, 2]]);
    expect(rows(afterDelete([lines(2, 4)], 'S', 'row', 3, 1))).toEqual([[2, 3]]);
    expect(rows(afterDelete([lines(2, 4)], 'S', 'row', 1, 2))).toEqual([[1, 2]]);
    expect(rows(afterDelete([lines(2, 4)], 'S', 'row', 4, 5))).toEqual([[2, 3]]);
    expect(afterDelete([lines(2, 4)], 'S', 'row', 1, 5)).toEqual([]);
    expect(afterDelete([lines(2, 4)], 'S', 'col', 0, 1)).toEqual([]);
  });

  it('a move carries a rule inside the moved span and shifts the rest', () => {
    // Rows 0-1 move to just before row 5: they land at 3-4.
    expect(rows(afterMove([lines(0, 1), lines(2, 2), lines(6, 7)], 'S', 'row', 0, 2, 5))).toEqual([
      [3, 4],
      [0, 0],
      [6, 7],
    ]);
    // Row 4 moves up to row 1; a rule over rows 0-5 keeps covering the same rows.
    expect(rows(afterMove([lines(0, 5)], 'S', 'row', 4, 1, 1))).toEqual([[0, 5]]);
  });

  it('the formulas of a rule follow what they refer to, in a list, a limit and a formula', () => {
    const rules = [
      rule([1, 0, 4, 0], { kind: 'source', formula: '=Lists!$A$2:$A$9' }),
      rule([1, 1, 4, 1], { kind: 'source', formula: '=$H$2:$H$9' }),
      rule([1, 2, 4, 2], { kind: 'integer', operator: 'between', value1: '=A2', value2: '9' }),
      rule([1, 3, 4, 3], { kind: 'formula', formula: '=COUNTIF($D$2:$D$5,D2)=1' }),
      rule([1, 4, 4, 4]),
    ];
    const after = afterInsert(rules, 'S', 'row', 0, 1);
    expect(after.map((own) => own.rule)).toEqual([
      { kind: 'source', formula: '=Lists!$A$2:$A$9' },
      { kind: 'source', formula: '=$H$3:$H$10' },
      { kind: 'integer', operator: 'between', value1: '=A3', value2: '9' },
      { kind: 'formula', formula: '=COUNTIF($D$3:$D$6,D3)=1' },
      LIST,
    ]);
    expect(validationPlaces.withFormulas(rules, (text) => text)).toBe(rules);
  });
});

describe('validationsOutside', () => {
  const written = (rules: readonly CellValidation[]): string[] =>
    rules.map((own) => (own.areas ?? [own]).map((area) => printAreaToText(area)).join(' '));

  it('leaves a rule the cells around a range, and drops one with none left', () => {
    const rules = [rule([0, 0, 9, 0]), rule([4, 0, 5, 0]), rule([0, 3, 9, 3])];
    const after = validationsOutside(rules, { top: 4, left: 0, bottom: 5, right: 1 });
    expect(written(after)).toEqual(['A1:A4 A7:A10', 'D1:D10']);
    expect(after[1]).toBe(rules[2]);
  });

  it('keeps every cell of the rest with the formula it had', () => {
    const own = rule([0, 0, 9, 0], { kind: 'formula', formula: '=A1>B1' });
    const [after] = validationsOutside([own], { top: 0, left: 0, bottom: 2, right: 0 });
    expect(after).toEqual(rule([3, 0, 9, 0], { kind: 'formula', formula: '=A4>B4' }));
  });
});
