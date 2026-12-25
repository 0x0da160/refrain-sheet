// SPDX-License-Identifier: MIT
/**
 * The RSF date and time serial system.
 *
 * ## The scale
 *
 * A date is a **number**, not a distinct value kind: serial `n` is `n` days
 * after the epoch, and the fractional part is the time of day (`0.5` is noon).
 * That makes `=A1+7` mean "a week later" with no special cases.
 *
 * - **Epoch:** serial `0` is **1899-12-30T00:00:00Z**.
 * - **Calendar:** proleptic Gregorian, so every year divisible by 100 but not
 *   400 is a common year.
 * - **Range:** serial `0` … {@link MAX_SERIAL} (9999-12-31). Anything outside
 *   is `#NUM!`.
 *
 * - **Before 1 March 1900** the calendar is the one spreadsheets share, not
 *   the real one: serial `1` is 1900-01-01, serial `60` is a 1900-02-29 that
 *   never was, and serial `0` is "0 January 1900" (see {@link serialToParts}).
 *   So a serial means the same here as in a workbook opened from a file, an
 *   empty cell has the year 1900, and a time of day without a date is shown as
 *   on day 0. The weekday is counted straight through, as it is there.
 *
 * ## Timezone policy
 *
 * **Every conversion in this module is UTC.** There is no host-timezone or DST
 * input anywhere in `serialToParts`/`partsToSerial`/`dateDif` and friends, so
 * `DATE`, `YEAR`, `MONTH`, `DAY`, `DATEDIF`, `EDATE`, and `EOMONTH` return the
 * same answer on every machine regardless of any setting.
 *
 * `TODAY()` and `NOW()` (`todaySerial`/`nowSerial` below) are handed a
 * millisecond instant by the caller and convert it as UTC, full stop — this
 * module never reads a clock or a timezone name itself. What varies is which
 * instant the workbook hands in: `RsfDocument` shifts the real host-clock
 * reading by its own **stored, per-workbook** timezone offset before calling
 * these functions, so "today" means the current date *in the workbook's own
 * timezone* rather than always UTC. Because that timezone is saved in the
 * file (see `knowledge/formats/rsf/index.md`), a `.rsf` file still computes the same
 * `TODAY()`/`NOW()` wherever it is opened — the timezone travels with the
 * workbook instead of being read from the opening machine. A file saved
 * before this setting existed has no stored timezone and defaults to UTC on
 * load, preserving its original behavior exactly. Display and localization
 * are a separate concern and are documented in `knowledge/formats/rsf/index.md`.
 *
 * ## Volatility
 *
 * `TODAY()` and `NOW()` are volatile: their value depends on the clock, not on
 * any cell. See `src/core/formula/functions/` for how the engine bounds their
 * recalculation — there is no background timer.
 */

/** Milliseconds in one day. */
const MS_PER_DAY = 86_400_000;

/**
 * Epoch offset in milliseconds: `Date.UTC(1899, 11, 30)`. Serial `n` is
 * `EPOCH_MS + n * MS_PER_DAY`.
 */
const EPOCH_MS = Date.UTC(1899, 11, 30);

/** Smallest representable serial (the epoch itself). */
const MIN_SERIAL = 0;

/** Largest representable serial: 9999-12-31T00:00:00Z. */
export const MAX_SERIAL = (Date.UTC(9999, 11, 31) - EPOCH_MS) / MS_PER_DAY;

/** Exclusive upper bound including the last day's time-of-day fraction. */
const MAX_SERIAL_EXCLUSIVE = MAX_SERIAL + 1;

/** True when a serial is inside the representable range. */
export function isValidSerial(serial: number): boolean {
  return Number.isFinite(serial) && serial >= MIN_SERIAL && serial < MAX_SERIAL_EXCLUSIVE;
}

/** The serial of 1900-03-01, from which on the calendar is the real one. */
const FIRST_REAL_DAY = 61;
/** Days from 0000-03-01 to serial 0. A year from March on has its leap day at the end. */
const DAYS_BEFORE = 693_899;
const DAYS_IN_400_YEARS = 146_097;

/** Calendar fields of a serial, all UTC. */
export interface DateParts {
  year: number;
  /** 1-12. */
  month: number;
  /** 1-31, and 0 on the day before 1900-01-01. */
  day: number;
  hours: number;
  minutes: number;
  seconds: number;
}

/**
 * Split a serial into UTC calendar fields, or null when out of range.
 *
 * The date part is taken from `floor(serial)` so a serial carrying a time of
 * day still reports the calendar day it falls on.
 */
export function serialToParts(serial: number): DateParts | null {
  if (!isValidSerial(serial)) {
    return null;
  }
  const days = Math.floor(serial);
  // Time of day from the fraction, rounded to the nearest second so that
  // accumulated floating-point error cannot report 11:59:59 for noon.
  const secondsOfDay = Math.round((serial - days) * 86_400);
  const clamped = Math.min(secondsOfDay, 86_399);
  return {
    ...dayOf(days),
    hours: Math.floor(clamped / 3600),
    minutes: Math.floor((clamped % 3600) / 60),
    seconds: clamped % 60,
  };
}

function dayOf(days: number): { year: number; month: number; day: number } {
  if (days < FIRST_REAL_DAY) {
    const inFebruary = days > 31;
    return { year: 1900, month: inFebruary ? 2 : 1, day: inFebruary ? days - 31 : days };
  }
  // Counted out rather than asked of a `Date`, which takes ten times as long.
  const all = days + DAYS_BEFORE;
  const cycle = Math.floor(all / DAYS_IN_400_YEARS);
  const inCycle = all % DAYS_IN_400_YEARS;
  const leaps = Math.floor(inCycle / 1460) - Math.floor(inCycle / 36_524) + Math.floor(inCycle / 146_096);
  const year = Math.floor((inCycle - leaps) / 365);
  const inYear = inCycle - (365 * year + Math.floor(year / 4) - Math.floor(year / 100));
  const fromMarch = Math.floor((5 * inYear + 2) / 153);
  const isNext = fromMarch >= 10;
  return {
    year: cycle * 400 + year + (isNext ? 1 : 0),
    month: fromMarch + (isNext ? -9 : 3),
    day: inYear - Math.floor((153 * fromMarch + 2) / 5) + 1,
  };
}

/**
 * Build a serial from UTC calendar fields, or null when the result falls
 * outside the representable range.
 *
 * The year is taken **literally** — see {@link remapShortYear} for the
 * separate two-digit-year rule the `DATE` function applies first. Month and
 * day values outside their normal ranges roll into adjacent months and years:
 *
 * - `partsToSerial(2020, 13, 1)` is 2021-01-01,
 * - `partsToSerial(2020, 0, 1)` is 2019-12-01,
 * - `partsToSerial(2020, 1, 32)` is 2020-02-01,
 * - `partsToSerial(2020, 3, 0)` is 2020-02-29.
 *
 * Rolling over rather than rejecting is what makes `DATE(y, m + 1, 0)` — the
 * conventional "last day of month `m`" idiom — work.
 */
export function partsToSerial(year: number, month: number, day: number): number | null {
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }
  const y = Math.trunc(year);
  const m = Math.trunc(month);
  const d = Math.trunc(day);
  // Normalize the month into a year offset before touching Date, so the
  // calculation never depends on Date's own two-digit-year remapping.
  const monthIndex = m - 1;
  const yearShift = Math.floor(monthIndex / 12);
  const normalizedMonth = monthIndex - yearShift * 12;
  const targetYear = y + yearShift;
  if (targetYear < 0 || targetYear > 9999) {
    return null;
  }
  const date = new Date(0);
  date.setUTCFullYear(targetYear, normalizedMonth, 1);
  date.setUTCHours(0, 0, 0, 0);
  const real = (date.getTime() - EPOCH_MS) / MS_PER_DAY;
  const serial = (real < FIRST_REAL_DAY ? real - 1 : real) + d - 1;
  return isValidSerial(serial) ? serial : null;
}

/**
 * The `DATE` function's year rule, applied before {@link partsToSerial}:
 * a year of `0 … 1899` means `1900 + year`, so `DATE(24, 1, 1)` is 1924-01-01
 * and `DATE(1899, 1, 1)` is 3799-01-01. A year of `1900 … 9999` is used as
 * written; anything else is invalid and returns null.
 *
 * This lives apart from `partsToSerial` because it is a quirk of one
 * function's argument handling, not a property of the serial scale — mixing
 * the two would make it impossible to convert a real 1899 date at all.
 */
export function remapShortYear(year: number): number | null {
  if (!Number.isFinite(year)) {
    return null;
  }
  const y = Math.trunc(year);
  if (y < 0 || y > 9999) {
    return null;
  }
  return y < 1900 ? y + 1900 : y;
}

/** Serial for a UTC date-time in milliseconds since the Unix epoch. */
function millisToSerial(ms: number): number {
  return (ms - EPOCH_MS) / MS_PER_DAY;
}

/** The current UTC date as a whole-day serial (`TODAY()`). */
export function todaySerial(nowMs: number): number {
  return Math.floor(millisToSerial(nowMs));
}

/**
 * Day of week for a serial: `0` (Sunday) … `6` (Saturday), or `null` when out
 * of range. Used by `TEXT()`'s `ddd`/`dddd` format tokens
 * (`text-format.ts`); UTC, matching every other conversion here.
 */
export function weekdayOf(serial: number): number | null {
  if (!isValidSerial(serial)) {
    return null;
  }
  // The day before 1900-01-01 is a Saturday.
  return (Math.floor(serial) + 6) % 7;
}

/**
 * The current UTC date and time as a serial (`NOW()`), truncated to whole
 * seconds so two `NOW()` calls in the same recalculation agree.
 */
export function nowSerial(nowMs: number): number {
  return millisToSerial(Math.floor(nowMs / 1000) * 1000);
}

/** Units accepted by `DATEDIF`. */
export type DateDifUnit = 'Y' | 'M' | 'D' | 'YM' | 'YD' | 'MD';

/** True when `unit` (already upper-cased) is a supported `DATEDIF` unit. */
export function isDateDifUnit(unit: string): unit is DateDifUnit {
  return unit === 'Y' || unit === 'M' || unit === 'D' || unit === 'YM' || unit === 'YD' || unit === 'MD';
}

/**
 * `DATEDIF` for two whole-day serials, or null when the inputs are invalid or
 * reversed (`end` before `start`).
 *
 * The unit definitions, all counting **complete** periods:
 *
 * | Unit | Meaning                                                                |
 * | ---- | ---------------------------------------------------------------------- |
 * | `D`  | Elapsed whole days, `end - start`.                                     |
 * | `Y`  | Complete years; the anniversary must have been reached.                |
 * | `M`  | Complete months; the same day-of-month must have been reached.         |
 * | `YM` | Complete months ignoring years — always `0 … 11`.                      |
 * | `YD` | Days since the last anniversary of `start` on or before `end`.         |
 * | `MD` | Days between the days of the month, borrowing from the month before.   |
 *
 * The anniversary of a 29 February is 1 March in a common year. `MD` is below
 * 0 when the month before `end` is shorter than the day of `start`: from
 * 31 January to 1 March of a common year it is 1 + 28 − 31. Both are what
 * other spreadsheets give.
 */
export function dateDif(startSerial: number, endSerial: number, unit: DateDifUnit): number | null {
  const start = serialToParts(Math.floor(startSerial));
  const end = serialToParts(Math.floor(endSerial));
  if (!start || !end) {
    return null;
  }
  const startDay = Math.floor(startSerial);
  const endDay = Math.floor(endSerial);
  if (endDay < startDay) {
    return null;
  }
  if (unit === 'D') {
    return endDay - startDay;
  }
  // Complete months between the two dates: whole month steps, minus one when
  // the day-of-month has not been reached yet in the final month.
  const rawMonths = (end.year - start.year) * 12 + (end.month - start.month);
  const completeMonths = end.day < start.day ? rawMonths - 1 : rawMonths;
  switch (unit) {
    case 'Y':
      return Math.floor(completeMonths / 12);
    case 'M':
      return completeMonths;
    case 'YM':
      return ((completeMonths % 12) + 12) % 12;
    case 'YD': {
      const years = Math.floor(completeMonths / 12);
      const anniversary = partsToSerial(start.year + years, start.month, start.day);
      return anniversary === null ? null : endDay - anniversary;
    }
    case 'MD': {
      const days = end.day - start.day;
      return days >= 0 ? days : days + daysInMonth(end.year, end.month === 1 ? 12 : end.month - 1);
    }
  }
}

/**
 * `EDATE`: the date `months` whole months after the date of `serial` (before
 * it, when negative), on the same day of the month or, when the target month
 * is shorter, on its last day — one month after 31 January 2024 is 29
 * February 2024. The time of day is dropped and `months` is truncated toward
 * zero. Null when either date is out of range.
 */
export function addMonths(serial: number, months: number): number | null {
  const parts = serialToParts(serial);
  const shift = Math.trunc(months);
  if (!parts || !Number.isSafeInteger(shift)) {
    return null;
  }
  return advanceMonths(parts, shift);
}

/**
 * `EOMONTH`: the last day of the month `months` whole months after the month
 * of `serial` (before it, when negative). The time of day is dropped and
 * `months` is truncated toward zero. Null when either date is out of range.
 */
export function endOfMonth(serial: number, months: number): number | null {
  const parts = serialToParts(serial);
  const shift = Math.trunc(months);
  if (!parts || !Number.isSafeInteger(shift)) {
    return null;
  }
  // Day 31 clamps to whatever the target month's last day is.
  return advanceMonths({ ...parts, day: 31 }, shift);
}

/**
 * The serial of `parts` moved forward by `months`, clamping the day to the
 * target month's length (so 31 January plus one month is 28/29 February, not
 * a rolled-over 2/3 March). Used by `EDATE` and `EOMONTH`.
 */
function advanceMonths(parts: DateParts, months: number): number | null {
  const monthIndex = parts.month - 1 + months;
  const yearShift = Math.floor(monthIndex / 12);
  const targetMonth = monthIndex - yearShift * 12;
  const targetYear = parts.year + yearShift;
  const lastDay = daysInMonth(targetYear, targetMonth + 1);
  return partsToSerial(targetYear, targetMonth + 1, Math.min(parts.day, lastDay));
}

/** Days in a 1-based month of a proleptic-Gregorian year, in which 1900 has its 29 February (see the scale). */
export function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return isLeapYear(year) || year === 1900 ? 29 : 28;
  }
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** Proleptic-Gregorian leap year test. */
export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}
