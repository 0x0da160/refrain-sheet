// SPDX-License-Identifier: MIT
/**
 * How many days there are between two dates, and in a year, by the ways
 * interest is worked out: with their real length, or with months of 30 days.
 */
import { type DateParts, daysInMonth, isLeapYear, serialToParts } from '../date';

/** Whether a date is the last day of a February. */
const endsFebruary = ({ year, month, day }: DateParts): boolean =>
  month === 2 && day === daysInMonth(year, month);

/**
 * The days between two dates when every month has 30: by the European rule a
 * 31st is the 30th; by the US one the last day of February is as well, for
 * the start, and a 31st at the end only is when the start is at a month's end.
 */
export function daysOf360(start: DateParts, end: DateParts, european: boolean): number {
  const from = start.day === 31 || (!european && endsFebruary(start)) ? 30 : start.day;
  const to = end.day === 31 && (european || from === 30) ? 30 : end.day;
  return (end.year - start.year) * 360 + (end.month - start.month) * 30 + to - from;
}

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

/**
 * How days are counted: 0 for months of 30 days by the US rule, 1 for the
 * real days of both, 2 for real days in a year of 360, 3 in one of 365, and
 * 4 for months of 30 days by the European rule.
 */
export type Basis = 0 | 1 | 2 | 3 | 4;

export function basisOf(written: number): Basis | null {
  const basis = Math.trunc(written);
  return basis >= 0 && basis <= 4 ? (basis as Basis) : null;
}

/**
 * The days from one date to another, both of them whole serial numbers.
 * `period` is for a time from one payment to the next, in which both dates
 * are at the end of their months, not only the first.
 */
export function daysBetween(from: number, to: number, basis: Basis, period = false): number {
  if (basis !== 0 && basis !== 4) {
    return to - from;
  }
  const [start, end] = [serialToParts(from)!, serialToParts(to)!];
  if (basis === 4) {
    return daysOf360(start, end, true);
  }
  const fromFebruary = endsFebruary(start);
  const toFebruary = endsFebruary(end) && (fromFebruary || period);
  const toLast = end.day === 31 && (start.day >= 30 || period);
  const first = fromFebruary ? 30 : Math.min(start.day, 30);
  return (
    (end.year - start.year) * 360 +
    (end.month - start.month) * 30 +
    (toFebruary || toLast ? 30 : end.day) -
    first
  );
}

/** The days of the year that a time between two dates is a part of. */
export function daysInYear(from: number, to: number, basis: Basis): number {
  if (basis === 1) {
    return yearLength(serialToParts(from)!, serialToParts(to)!);
  }
  return basis === 3 ? 365 : 360;
}
