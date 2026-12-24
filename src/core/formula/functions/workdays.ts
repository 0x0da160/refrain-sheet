// SPDX-License-Identifier: MIT
/**
 * Working days: how many lie between two dates, and the date a number of them
 * away. Whole weeks are counted at once, so a span of centuries costs no more
 * than one of days.
 */
import { isValidSerial, weekdayOf } from '../date';
import type { FormulaValue } from '../value';
import type { FunctionDef } from './contract';
import { NUM_ERR, VALUE_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

/** Which weekdays (0 is Sunday) are off. */
type DaysOff = readonly boolean[];

const WEEK = [0, 1, 2, 3, 4, 5, 6] as const;

/** Two days off, `last` and the day before it. */
const twoDaysOff = (last: number): DaysOff =>
  WEEK.map((weekday) => weekday === last || weekday === (last + 6) % 7);

/**
 * The days off a `weekend` argument names: 1 to 7 for two days from Saturday
 * and Sunday on, 11 to 17 for one day from Sunday on, or seven digits from
 * Monday on with 1 for a day off. An error for anything else.
 */
function daysOffOf(weekend: FormulaValue): DaysOff | FormulaValue {
  if (weekend.type === 'error') {
    return weekend;
  }
  if (weekend.type === 'string') {
    const { value } = weekend;
    return /^[01]{7}$/.test(value) ? WEEK.map((weekday) => value[(weekday + 6) % 7] === '1') : VALUE_ERR;
  }
  const code = weekend.type === 'number' ? Math.trunc(weekend.value) : 0;
  if (code >= 1 && code <= 7) {
    return twoDaysOff(code - 1);
  }
  return code >= 11 && code <= 17 ? WEEK.map((weekday) => weekday === code - 11) : NUM_ERR;
}

/** The holidays that are not days off anyway, once each, in order. */
function extraHolidays(holidays: readonly number[], off: DaysOff): number[] {
  const days = new Set(holidays.map(Math.floor).filter((day) => isValidSerial(day) && !off[weekdayOf(day)!]));
  return [...days].sort((a, b) => a - b);
}

/** Both dates count, and the result is below 0 when the end comes first. */
function countWorkdays(start: number, end: number, off: DaysOff, holidays: readonly number[]): number {
  const [from, to] = [Math.floor(Math.min(start, end)), Math.floor(Math.max(start, end))];
  const days = to - from + 1;
  const weeks = Math.floor(days / 7);
  let count = weeks * off.filter((isOff) => !isOff).length;
  for (let day = from + weeks * 7; day <= to; day++) {
    count += off[weekdayOf(day)!] ? 0 : 1;
  }
  count -= extraHolidays(holidays, off).filter((day) => day >= from && day <= to).length;
  return start > end ? -count : count;
}

/** The date `count` working days after `start`, or before it. */
function moveWorkdays(start: number, count: number, off: DaysOff, holidays: readonly number[]): number {
  const step = count < 0 ? -1 : 1;
  const ahead = extraHolidays(holidays, off).filter((day) => (day - start) * step > 0);
  if (step === -1) {
    ahead.reverse();
  }
  let day = start;
  let passed = 0;
  for (let left = Math.abs(count); left > 0 && isValidSerial(day);) {
    day = moveWeekdays(day, left, step, off);
    // Each holiday passed on the way takes one more day.
    const before = passed;
    while (passed < ahead.length && (day - ahead[passed]) * step >= 0) {
      passed += 1;
    }
    left = passed - before;
  }
  return day;
}

/** {@link moveWorkdays} with no holidays. */
function moveWeekdays(start: number, count: number, step: number, off: DaysOff): number {
  const perWeek = off.filter((isOff) => !isOff).length;
  const weeks = Math.floor((count - 1) / perWeek);
  let day = start + weeks * 7 * step;
  // A weekday comes round every seven days, also past the last date there is.
  const weekday = (serial: number): number => (((serial - 1) % 7) + 7) % 7;
  for (let left = count - weeks * perWeek; left > 0;) {
    day += step;
    left -= off[weekday(day)] ? 0 : 1;
  }
  return day;
}

function networkdays(start: number, end: number, off: DaysOff, holidays: readonly number[]) {
  return isValidSerial(start) && isValidSerial(end) ? countWorkdays(start, end, off, holidays) : NUM_ERR;
}

function workday(start: number, days: number, off: DaysOff, holidays: readonly number[]) {
  if (off.every(Boolean)) {
    return VALUE_ERR;
  }
  const day = isValidSerial(start) ? moveWorkdays(Math.floor(start), Math.trunc(days), off, holidays) : -1;
  return isValidSerial(day) ? day : NUM_ERR;
}

for (const [name, second, work] of [
  ['NETWORKDAYS', 'end_date', networkdays],
  ['WORKDAY', 'days', workday],
] as const) {
  const example = name === 'WORKDAY' ? 'A1, 10' : 'A1, B1';
  def({
    name,
    signature: `${name}(start_date, ${second}, [holidays])`,
    example: `=${name}(${example})`,
    category: 'date',
    takes: ['number', 'number', 'dates?'],
    apply: (start, other, holidays = []) => work(start, other, twoDaysOff(0), holidays),
  });
  def({
    name: `${name}.INTL`,
    signature: `${name}.INTL(start_date, ${second}, [weekend], [holidays])`,
    example: `=${name}.INTL(${example}, 11)`,
    category: 'date',
    takes: ['number', 'number', 'value?', 'dates?'],
    apply: (start, other, weekend, holidays = []) => {
      const off = weekend ? daysOffOf(weekend) : twoDaysOff(0);
      return 'type' in off ? off : work(start, other, off, holidays);
    },
  });
}

export const WORKDAY_FUNCTIONS: readonly FunctionDef[] = defs;
