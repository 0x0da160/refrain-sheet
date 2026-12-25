// SPDX-License-Identifier: MIT
/** Whether a cell's value meets the condition of a rule that needs only the value itself to tell. */
import { compileWildcard, findWildcard, unescapeWildcard } from '../../formula/criteria';
import { serialToParts, weekdayOf } from '../../formula/date';
import { applyBinary } from '../../formula/operators';
import { toNumber } from '../../formula/text-number';
import { coerceToText, foldCase, type FormulaValue } from '../../formula/value';
import type { ContentTest, Period, TextTest } from './rule';
import type { Comparison } from '../rules/operand';

const isTrue = (value: FormulaValue): boolean => value.type === 'boolean' && value.value;

/** Whether a formula's result says yes: TRUE, or a number that is not 0. */
export const saysYes = (result: FormulaValue): boolean =>
  isTrue(result) || (result.type === 'number' && result.value !== 0);

const SIGNS: Readonly<Record<Exclude<Comparison, 'between' | 'notBetween'>, string>> = {
  greaterThan: '>',
  greaterThanOrEqual: '>=',
  lessThan: '<',
  lessThanOrEqual: '<=',
  equal: '=',
  notEqual: '<>',
};

/** Whether `value` compares with `first` (and `second`) as the operator says, by the rules of a formula's comparisons. */
export function compares(
  value: FormulaValue,
  operator: Comparison,
  first: FormulaValue,
  second: FormulaValue,
): boolean {
  const holds = (sign: string, other: FormulaValue): boolean => isTrue(applyBinary(sign, value, other));
  if (operator !== 'between' && operator !== 'notBetween') {
    return holds(SIGNS[operator], first);
  }
  const [low, high] = isTrue(applyBinary('>', first, second)) ? [second, first] : [first, second];
  return operator === 'between' ? holds('>=', low) && holds('<=', high) : holds('<', low) || holds('>', high);
}

/** Whether the text of `value` contains, begins or ends with `text`, in upper or lower case. An error does none of it. */
export function hasText(value: FormulaValue, test: TextTest, text: string): boolean {
  const own = coerceToText(value);
  if (own === null) {
    return test === 'notContains';
  }
  switch (test) {
    case 'beginsWith':
      return foldCase(own).startsWith(foldCase(text));
    case 'endsWith':
      return foldCase(own).endsWith(foldCase(text));
    default: {
      const pattern = compileWildcard(text);
      const found = pattern
        ? findWildcard(pattern, own, 0) >= 0
        : foldCase(own).includes(foldCase(unescapeWildcard(text)));
      return found === (test === 'contains');
    }
  }
}

/** Whether the cell of `value` is blank or an error, or not. An error is neither blank nor not. */
export function holds(value: FormulaValue, test: ContentTest): boolean {
  const isError = value.type === 'error';
  if (test === 'error' || test === 'notError') {
    return isError === (test === 'error');
  }
  const isBlank = (coerceToText(value) ?? '').replace(/ /g, '') === '';
  return !isError && isBlank === (test === 'blank');
}

/** Months from year 0 to the day `serial`; NaN for no day. */
function monthOf(serial: number): number {
  const parts = serialToParts(serial);
  return parts ? parts.year * 12 + parts.month : NaN;
}

const MONTHS: Readonly<Partial<Record<Period, number>>> = { lastMonth: -1, thisMonth: 0, nextMonth: 1 };
const WEEKS: Readonly<Partial<Record<Period, number>>> = { lastWeek: -7, thisWeek: 0, nextWeek: 7 };
/** The first and last day of the other periods, from today on. */
const DAYS: Readonly<Partial<Record<Period, readonly [number, number]>>> = {
  yesterday: [-1, -1],
  today: [0, 0],
  tomorrow: [1, 1],
  last7Days: [-6, 0],
};

/** Whether `value` is a day in `period`, where today is the serial `today`. */
export function isInPeriod(value: FormulaValue, period: Period, today: number): boolean {
  const serial = value.type === 'boolean' ? null : toNumber(value);
  if (serial === null) {
    return false;
  }
  const day = Math.floor(serial);
  const months = MONTHS[period];
  if (months !== undefined) {
    return monthOf(day) === monthOf(today) + months;
  }
  const weeks = WEEKS[period];
  const sunday = today - (weekdayOf(today) ?? 0);
  const [from, to] =
    weeks === undefined
      ? DAYS[period]!.map((offset) => today + offset)
      : [sunday + weeks, sunday + weeks + 6];
  return day >= from && day <= to;
}
