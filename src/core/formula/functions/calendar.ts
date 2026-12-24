// SPDX-License-Identifier: MIT
/**
 * Weekdays, weeks, times of day, and the days and years between two dates.
 */
import { isValidSerial, partsToSerial, serialToParts, weekdayOf } from '../date';
import type { FunctionDef } from './contract';
import { basisOf, daysBetween, daysInYear, daysOf360 } from './day-count';
import { NUM_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

const DAY_SECONDS = 86_400;

// ----- Weekdays and weeks -----

/** The weekday (0 is Sunday) a `return_type` of `WEEKDAY` and `WEEKNUM` starts the week on. */
function firstWeekday(type: number): number | null {
  if (type === 1 || type === 2) {
    return type - 1;
  }
  return type >= 11 && type <= 17 ? (type - 10) % 7 : null;
}

def({
  name: 'WEEKDAY',
  signature: 'WEEKDAY(serial_number, [return_type])',
  example: '=WEEKDAY(A1, 2)',
  category: 'date',
  takes: ['number', 'number?'],
  apply: (serial, returnType = 1) => {
    const type = Math.trunc(returnType);
    const weekday = weekdayOf(serial);
    // Type 3 counts from Monday, and from 0.
    const first = type === 3 ? 1 : firstWeekday(type);
    return weekday === null || first === null ? NUM_ERR : ((weekday - first + 7) % 7) + (type === 3 ? 0 : 1);
  },
});

def({
  name: 'WEEKNUM',
  signature: 'WEEKNUM(serial_number, [return_type])',
  example: '=WEEKNUM(A1)',
  category: 'date',
  takes: ['number', 'number?'],
  apply: (serial, returnType = 1) => {
    const type = Math.trunc(returnType);
    if (type === 21) {
      return isoWeek(serial) ?? NUM_ERR;
    }
    const first = firstWeekday(type);
    const parts = serialToParts(serial);
    if (!parts || first === null) {
      return NUM_ERR;
    }
    // Week 1 is the one 1 January is in, however short.
    const newYear = partsToSerial(parts.year, 1, 1) ?? 0;
    const before = (weekdayOf(newYear)! - first + 7) % 7;
    return Math.floor((Math.floor(serial) - newYear + before) / 7) + 1;
  },
});

def({
  name: 'ISOWEEKNUM',
  signature: 'ISOWEEKNUM(date)',
  example: '=ISOWEEKNUM(A1)',
  category: 'date',
  takes: ['number'],
  apply: (serial) => isoWeek(serial) ?? NUM_ERR,
});

/** The ISO 8601 week: from Monday, and of the year its Thursday is in. */
function isoWeek(serial: number): number | null {
  const weekday = weekdayOf(serial);
  if (weekday === null) {
    return null;
  }
  const thursday = Math.floor(serial) + 3 - ((weekday + 6) % 7);
  if (thursday < 1) {
    return 52; // the last week of 1899
  }
  const parts = serialToParts(thursday);
  const newYear = parts && partsToSerial(parts.year, 1, 1);
  return newYear === null ? null : Math.floor((thursday - newYear) / 7) + 1;
}

// ----- Times of day -----

for (const [name, of] of [
  ['HOUR', (seconds: number) => Math.floor(seconds / 3600)],
  ['MINUTE', (seconds: number) => Math.floor(seconds / 60) % 60],
  ['SECOND', (seconds: number) => seconds % 60],
] as const) {
  def({
    name,
    signature: `${name}(serial_number)`,
    example: `=${name}(A1)`,
    category: 'date',
    takes: ['number'],
    // To the nearest second, as a time is shown: 23:59:59.9 is midnight.
    apply: (serial) =>
      isValidSerial(serial) ? of(Math.round((serial % 1) * DAY_SECONDS) % DAY_SECONDS) : NUM_ERR,
  });
}

def({
  name: 'TIME',
  signature: 'TIME(hour, minute, second)',
  example: '=TIME(10, 30, 0)',
  category: 'date',
  takes: ['number', 'number', 'number'],
  apply: (hour, minute, second) => {
    const seconds = Math.trunc(hour) * 3600 + Math.trunc(minute) * 60 + Math.trunc(second);
    // More than a day starts again at midnight.
    return seconds < 0 ? NUM_ERR : (seconds % DAY_SECONDS) / DAY_SECONDS;
  },
});

// ----- Between two dates -----

def({
  name: 'DAYS',
  signature: 'DAYS(end_date, start_date)',
  example: '=DAYS(B1, A1)',
  category: 'date',
  takes: ['number', 'number'],
  apply: (end, start) =>
    isValidSerial(end) && isValidSerial(start) ? Math.floor(end) - Math.floor(start) : NUM_ERR,
});

def({
  name: 'DAYS360',
  signature: 'DAYS360(start_date, end_date, [method])',
  example: '=DAYS360(A1, B1)',
  category: 'date',
  takes: ['number', 'number', 'boolean?'],
  apply: (startSerial, endSerial, european = false) => {
    const start = serialToParts(startSerial);
    const end = serialToParts(endSerial);
    return start && end ? daysOf360(start, end, european) : NUM_ERR;
  },
});

def({
  name: 'YEARFRAC',
  signature: 'YEARFRAC(start_date, end_date, [basis])',
  example: '=YEARFRAC(A1, B1, 1)',
  category: 'date',
  takes: ['number', 'number', 'number?'],
  apply: (a, b, basis = 0) => {
    // The order of the two dates does not matter.
    const from = Math.floor(Math.min(a, b));
    const to = Math.floor(Math.max(a, b));
    const counted = basisOf(basis);
    if (counted === null || !isValidSerial(from) || !isValidSerial(to)) {
      return NUM_ERR;
    }
    return daysBetween(from, to, counted) / daysInYear(from, to, counted);
  },
});

export const CALENDAR_FUNCTIONS: readonly FunctionDef[] = defs;
