// SPDX-License-Identifier: MIT
/**
 * Weekdays, weeks, times of day, and the days and years between two dates.
 */
import {
  type DateParts,
  daysInMonth,
  isLeapYear,
  isValidSerial,
  partsToSerial,
  serialToParts,
  weekdayOf,
} from '../date';
import type { FunctionDef } from './contract';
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

/** Whether a date is the last day of a February. */
const endsFebruary = ({ year, month, day }: DateParts): boolean =>
  month === 2 && day === daysInMonth(year, month);

/**
 * The days between two dates when every month has 30: by the European rule a
 * 31st is the 30th; by the US one the last day of February is as well, for
 * the start, and a 31st at the end only is when the start is at a month's end.
 */
function daysOf360(start: DateParts, end: DateParts, european: boolean): number {
  const from = start.day === 31 || (!european && endsFebruary(start)) ? 30 : start.day;
  const to = end.day === 31 && (european || from === 30) ? 30 : end.day;
  return (end.year - start.year) * 360 + (end.month - start.month) * 30 + to - from;
}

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
    const start = serialToParts(from);
    const end = serialToParts(to);
    if (!start || !end) {
      return NUM_ERR;
    }
    switch (Math.trunc(basis)) {
      case 0: {
        // As DAYS360, but the end of a February also is the 30th for the end
        // when it is for the start, and does not make a 31st one.
        const february = endsFebruary(start);
        const lastDay = february && end.day === 31 ? 1 : 0;
        const last = february && endsFebruary(end) ? { ...end, day: 30 } : end;
        return (daysOf360(start, last, false) + lastDay) / 360;
      }
      case 1:
        return (to - from) / yearLength(start, end);
      case 2:
        return (to - from) / 360;
      case 3:
        return (to - from) / 365;
      case 4:
        return daysOf360(start, end, true) / 360;
      default:
        return NUM_ERR;
    }
  },
});

/** The days a year between two dates has: with a 29 February among them 366, and the mean of the years past one year. */
function yearLength(start: DateParts, end: DateParts): number {
  const withinOneYear =
    end.year === start.year ||
    (end.year === start.year + 1 &&
      (end.month < start.month || (end.month === start.month && end.day <= start.day)));
  if (!withinOneYear) {
    const years = end.year - start.year + 1;
    let days = 0;
    for (let year = start.year; year <= end.year; year++) {
      days += isLeapYear(year) ? 366 : 365;
    }
    return days / years;
  }
  if (start.year === end.year) {
    return isLeapYear(start.year) ? 366 : 365;
  }
  const leapDayAfterStart = isLeapYear(start.year) && start.month <= 2;
  const leapDayBeforeEnd = isLeapYear(end.year) && (end.month > 2 || (end.month === 2 && end.day === 29));
  return leapDayAfterStart || leapDayBeforeEnd ? 366 : 365;
}

export const CALENDAR_FUNCTIONS: readonly FunctionDef[] = defs;
