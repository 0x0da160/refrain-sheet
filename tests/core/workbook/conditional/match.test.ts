// SPDX-License-Identifier: MIT
/** Conditional formatting rules that need only the value of a cell to tell whether they match it. */
import { describe, expect, it } from 'vitest';
import type { FormulaValue } from '../../../../src/core/formula/value';
import { partsToSerial } from '../../../../src/core/formula/date';
import {
  compares,
  hasText,
  holds,
  isInPeriod,
  saysYes,
} from '../../../../src/core/workbook/conditional/match';
import { isRepeatable, RuleFacts, RuleNumbers } from '../../../../src/core/workbook/conditional/numbers';
import { ColumnStore } from '../../../../src/core/workbook/column-store';
import { operandOf, operandValue } from '../../../../src/core/workbook/rules/operand';
import type { Period } from '../../../../src/core/workbook/conditional/rule';
import type { Comparison } from '../../../../src/core/workbook/rules/operand';

const num = (value: number): FormulaValue => ({ type: 'number', value });
const str = (value: string): FormulaValue => ({ type: 'string', value });
const bool = (value: boolean): FormulaValue => ({ type: 'boolean', value });
const error: FormulaValue = { type: 'error', code: '#N/A' };
const empty: FormulaValue = { type: 'empty' };

describe('comparing a cell with a value', () => {
  const among = (operator: Comparison, first: number, second = 0): number[] =>
    [9, 10, 11, 20, 21].filter((n) => compares(num(n), operator, num(first), num(second)));

  it('takes in or leaves out the value itself as the operator says', () => {
    expect(among('greaterThan', 10)).toEqual([11, 20, 21]);
    expect(among('greaterThanOrEqual', 10)).toEqual([10, 11, 20, 21]);
    expect(among('lessThan', 10)).toEqual([9]);
    expect(among('lessThanOrEqual', 10)).toEqual([9, 10]);
    expect(among('equal', 10)).toEqual([10]);
    expect(among('notEqual', 10)).toEqual([9, 11, 20, 21]);
  });

  it('is between two values whichever comes first, both of them included', () => {
    expect(among('between', 10, 20)).toEqual([10, 11, 20]);
    expect(among('between', 20, 10)).toEqual([10, 11, 20]);
    expect(among('notBetween', 20, 10)).toEqual([9, 21]);
  });

  it('goes by the comparisons of formulas: text above numbers, a blank as 0, an error never', () => {
    expect(compares(str('a'), 'greaterThan', num(1e9), empty)).toBe(true);
    expect(compares(str('ABC'), 'equal', str('abc'), empty)).toBe(true);
    expect(compares(empty, 'lessThan', num(1), empty)).toBe(true);
    expect(compares(error, 'notEqual', num(1), empty)).toBe(false);
    expect(compares(num(1), 'notEqual', error, empty)).toBe(false);
  });
});

describe('looking for text in a cell', () => {
  it('finds it in upper or lower case, in numbers too', () => {
    expect(hasText(str('Hello World'), 'contains', 'world')).toBe(true);
    expect(hasText(num(42), 'contains', '4')).toBe(true);
    expect(hasText(str('nope'), 'contains', 'xyz')).toBe(false);
    expect(hasText(str('Apple pie'), 'beginsWith', 'apple')).toBe(true);
    expect(hasText(str('Apple pie'), 'beginsWith', 'pie')).toBe(false);
    expect(hasText(str('Apple pie'), 'endsWith', 'PIE')).toBe(true);
  });

  it('takes * and ? for any text and any character, but not at the beginning or the end', () => {
    expect(hasText(str('a-1-b'), 'contains', 'a*b')).toBe(true);
    expect(hasText(str('ab'), 'contains', 'a?b')).toBe(false);
    expect(hasText(str('50~ off'), 'contains', '~~ off')).toBe(true);
    expect(hasText(str('5* hotel'), 'contains', '5~*')).toBe(true);
    expect(hasText(str('55 hotel'), 'contains', '5~*')).toBe(false);
    expect(hasText(str('a-1'), 'beginsWith', 'a*')).toBe(false);
    expect(hasText(str('a*1'), 'beginsWith', 'a*')).toBe(true);
  });

  it('does not find any in an error', () => {
    expect(hasText(error, 'contains', 'N')).toBe(false);
    expect(hasText(error, 'notContains', 'N')).toBe(true);
    expect(hasText(str('x'), 'notContains', 'x')).toBe(false);
  });
});

describe('blank cells and errors', () => {
  it('are told apart, with spaces alone as blank', () => {
    const values = [empty, str(''), str('  '), str('a'), num(0), error];
    const matching = (test: Parameters<typeof holds>[1]): number[] =>
      values.flatMap((value, i) => (holds(value, test) ? [i] : []));
    expect(matching('blank')).toEqual([0, 1, 2]);
    expect(matching('notBlank')).toEqual([3, 4]);
    expect(matching('error')).toEqual([5]);
    expect(matching('notError')).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('dates around today', () => {
  // A Wednesday.
  const today = partsToSerial(2026, 4, 1)!;
  const span = (period: Period): [from: number, to: number] => {
    const days = Array.from({ length: 140 }, (_, i) => i - 70).filter((offset) =>
      isInPeriod(num(today + offset + 0.5), period, today),
    );
    expect(days).toHaveLength(days[days.length - 1] - days[0] + 1);
    return [days[0], days[days.length - 1]];
  };

  it('fall in days, in weeks from Sunday on, and in months', () => {
    expect(span('yesterday')).toEqual([-1, -1]);
    expect(span('today')).toEqual([0, 0]);
    expect(span('tomorrow')).toEqual([1, 1]);
    expect(span('last7Days')).toEqual([-6, 0]);
    expect(span('lastWeek')).toEqual([-10, -4]);
    expect(span('thisWeek')).toEqual([-3, 3]);
    expect(span('nextWeek')).toEqual([4, 10]);
    expect(span('lastMonth')).toEqual([-31, -1]);
    expect(span('thisMonth')).toEqual([0, 29]);
    expect(span('nextMonth')).toEqual([30, 60]);
  });

  it('are never text, TRUE or a blank cell', () => {
    for (const value of [str('today'), bool(true), empty, error]) {
      expect(isInPeriod(value, 'today', today)).toBe(false);
    }
  });
});

describe('the result of a formula', () => {
  it('says yes when it is TRUE or a number other than 0', () => {
    expect([bool(true), num(-1), num(0), bool(false), str('TRUE'), empty, error].map(saysYes)).toEqual([
      ...[true, true],
      ...[false, false, false, false, false],
    ]);
  });
});

describe('what a person types as a value', () => {
  it('is a number, a date, TRUE or text, as in a cell', () => {
    expect(operandValue('1,000')).toEqual(num(1000));
    expect(operandValue('50%')).toEqual(num(0.5));
    expect(operandValue('2026-04-01')).toEqual(num(partsToSerial(2026, 4, 1)!));
    expect(operandValue('true')).toEqual(bool(true));
    expect(operandValue('abc')).toEqual(str('abc'));
  });

  it('is written so that it is read as the same again', () => {
    expect([num(1.5), bool(false), str('abc'), str('12'), str('=x'), str('say "a"')].map(operandOf)).toEqual([
      ...['1.5', 'FALSE', 'abc', '="12"', '="=x"', 'say "a"'],
    ]);
    expect([empty, error].map(operandOf)).toEqual([null, null]);
  });
});

const numbersOf = (numbers: readonly number[]): RuleNumbers => new RuleNumbers(Float64Array.from(numbers));

describe('the numbers of a rule', () => {
  const numbers = numbersOf([30, 10, 50, 20, 40]);

  it('have places by percent of the way and of the numbers', () => {
    expect([numbers.count, numbers.lowest, numbers.highest]).toEqual([5, 10, 50]);
    expect(numbers.atPercent(75)).toBe(40);
    expect(numbersOf([0, 1, 100]).percentile(50)).toBe(1);
    expect(numbers.percentile(90)).toBeCloseTo(46);
    expect(numbers.percentile(101)).toBeNaN();
  });

  it('are counted from the top or the bottom, as far as there are any', () => {
    expect(numbers.ranked(2, 'top')).toBe(40);
    expect(numbers.ranked(2, 'bottom')).toBe(20);
    expect(numbers.ranked(9, 'top')).toBe(10);
  });

  it('have an average and the standard deviation of a sample', () => {
    expect(numbers.spread.mean).toBe(30);
    expect(numbers.spread.deviation).toBeCloseTo(15.811388, 6);
    expect(numbersOf([7]).spread).toEqual({ mean: 7, deviation: 0 });
  });
});

describe('values that repeat', () => {
  const values = [num(1), num(2), num(1), str('A'), str('a'), str('1'), empty, empty, str(''), error, error];
  const others = [bool(true), bool(false), bool(true), str('B'), str(''), num(3), str('b'), num(-0), num(0)];
  const factsOf = (...columns: FormulaValue[][]): RuleFacts =>
    new RuleFacts(
      columns.map((cells) =>
        new ColumnStore(cells.length + 1).view(1, cells.length, (row) => cells[row - 1]),
      ),
    );

  it('are the same in upper and lower case, but never a number and its text', () => {
    const facts = factsOf(values);
    expect(values.filter((value) => facts.repeats(value))).toEqual([num(1), num(1), str('A'), str('a')]);
    expect(values.filter(isRepeatable)).toEqual(values.slice(0, 6));
  });

  it('are looked for in all columns of a rule', () => {
    const facts = factsOf(others, [num(2), ...values.slice(1, 2), str('1')], [str('1'), num(3)]);
    const repeated = [num(2), num(3), num(0), str('b'), str('1'), bool(true)];
    expect([...repeated, num(-0), str('B')].map((value) => facts.repeats(value))).toEqual(
      Array(8).fill(true),
    );
    const alone = [num(1), num(1.5), str('a'), bool(false), empty, error];
    expect(alone.map((value) => facts.repeats(value))).toEqual(Array(6).fill(false));
  });

  it('are known until a cell of the rule changes', () => {
    const store = new ColumnStore(3);
    const cells = [num(1), num(2), num(2)];
    const view = () => store.view(0, 2, (row) => cells[row]);
    const facts = new RuleFacts([view()]);
    expect([facts.holdFor([view()]), facts.holdFor([view(), view()]), facts.holdFor([])]).toEqual([
      ...[true, false, false],
    ]);
    store.invalidate(1, 1);
    expect(facts.holdFor([view()])).toBe(false);
  });
});
