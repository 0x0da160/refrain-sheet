// SPDX-License-Identifier: MIT
/** Draws the date and time fields of a format code (`yyyy`, `ggge`, `h:mm:ss.00`, `[h]`). */
import { type DateParts, isValidSerial, serialToParts, weekdayOf } from './date';
import type { CodePart } from './format-code';
import {
  type DateNames,
  type DigitStyle,
  eraOf,
  kanjiNumber,
  restyleDigits,
  WEEKDAY_NAMES,
} from './format-names';

/** How the words and digits of a date are written. */
export interface DateLook {
  names: DateNames;
  digits?: DigitStyle;
  /** The first year of an era is 元年. */
  gannen?: boolean;
}

/** What a date code's fields are drawn from. */
interface DateFields {
  /** Whole seconds since serial 0 (a code with a time), and the day they fall on. */
  seconds: number;
  /** The digits of the second's fraction. */
  fraction: string;
  day: number;
  parts: DateParts;
  /** Hours run 1–12 (the code has AM/PM). */
  twelve: boolean;
  look: DateLook;
}

const TIME_FIELD = /^(?:h|n|s|\[|\.|a[m/])/;

/** Whether a field shows a part of the time of day, or a duration. */
const isTimeField = (field: string): boolean => TIME_FIELD.test(field);

/** Which parts of a date serial a code shows. */
export interface CodeParts {
  /** The day, or a part of it. */
  date: boolean;
  /** The year, in any calendar. */
  year: boolean;
  /** The time of day or a duration, or a part of it. */
  time: boolean;
}

/** The parts that the fields of a date code show. */
export const partsShown = (fields: readonly string[]): CodeParts => ({
  date: fields.some((field) => !isTimeField(field)),
  year: fields.some((field) => /^[yeg]/.test(field)),
  time: fields.some(isTimeField),
});

/** Whether a date code writes a month, a weekday or a half of the day in words. */
export const namesNeeded = (parts: readonly CodePart[]): boolean =>
  parts.some((part) => part.kind === 'date' && /^(?:m{3,}|d{3,}|am\/pm)$/.test(part.field));

/** `n` with at least as many digits as the field has letters; in kanji it is read aloud instead. */
function digitsOf(n: number, width: number, { digits = 0 }: DateLook): string {
  return digits === 1 || digits === 2
    ? kanjiNumber(String(n), digits)
    : restyleDigits(String(n).padStart(width, '0'), digits);
}

function timeText(field: string, at: DateFields): string {
  const hours = Math.floor(at.seconds / 3600) % 24;
  const digits = (n: number, width = field.length): string => digitsOf(n, width, at.look);
  switch (field[0]) {
    case 'h':
      return digits(at.twelve ? hours % 12 || 12 : hours);
    case 'n':
      return digits(Math.floor(at.seconds / 60) % 60);
    case 's':
      return digits(at.seconds % 60);
    case '.':
      return restyleDigits(`.${at.fraction.slice(0, field.length - 1)}`, at.look.digits ?? 0);
    case '[': {
      const unit = field[1] === 'h' ? 3600 : field[1] === 'm' ? 60 : 1;
      return digits(Math.floor(at.seconds / unit), field.length - 2);
    }
    default:
      return field === 'a/p' ? (hours < 12 ? 'A' : 'P') : at.look.names.halves[hours < 12 ? 0 : 1];
  }
}

function dateText(field: string, { day, parts, look }: DateFields): string {
  const { months, weekdays } = look.names;
  const weekday = weekdayOf(day)!;
  const year = (n: number, width: number): string =>
    restyleDigits(String(n).padStart(width, '0'), look.digits ?? 0);
  switch (field) {
    case 'yyyy':
      return year(parts.year, 4);
    case 'yy':
      return year(parts.year % 100, 2);
    case 'mmmmm':
      return months.long[parts.month - 1].slice(0, 1);
    case 'mmmm':
      return months.long[parts.month - 1];
    case 'mmm':
      return months.short[parts.month - 1];
    case 'mm':
    case 'm':
      return digitsOf(parts.month, field.length, look);
    case 'dddd':
      return weekdays.long[weekday];
    case 'ddd':
      return weekdays.short[weekday];
    case 'aaaa':
      return WEEKDAY_NAMES.ja.long[weekday];
    case 'aaa':
      return WEEKDAY_NAMES.ja.short[weekday];
    case 'dd':
    case 'd':
      return digitsOf(parts.day, field.length, look);
    case 'ee':
    case 'e': {
      const inEra = parts.year - eraOf(parts).year + 1;
      return inEra === 1 && look.gannen ? '元' : digitsOf(inEra, field.length, look);
    }
    default: // g, gg, ggg
      return eraOf(parts).names[(field.length - 1) as 0 | 1 | 2];
  }
}

/**
 * The text of each part of a date section for a serial, in their order (a
 * part that is no field gives ''), or null when the serial is no date the
 * app represents.
 *
 * A code that shows a time of day draws the serial rounded to its smallest
 * unit, so an accumulated floating-point error cannot show 11:59 for noon.
 */
export function drawDateParts(parts: readonly CodePart[], serial: number, look: DateLook): string[] | null {
  if (!isValidSerial(serial)) {
    return null;
  }
  const fields = parts.flatMap((part) => (part.kind === 'date' ? [part.field] : []));
  const places = Math.max(0, ...fields.map((field) => (field[0] === '.' ? field.length - 1 : 0)));
  const units = Math.round(serial * 86_400 * 10 ** places);
  const seconds = Math.floor(units / 10 ** places);
  const day = fields.some(isTimeField) ? Math.floor(seconds / 86_400) : Math.floor(serial);
  const calendar = serialToParts(day);
  if (!calendar) {
    return null; // the last second of 9999-12-31 rounded up past the range
  }
  const at: DateFields = {
    seconds,
    fraction: String(units % 10 ** places).padStart(places, '0'),
    day,
    parts: calendar,
    twelve: fields.includes('am/pm') || fields.includes('a/p'),
    look,
  };
  return parts.map((part) =>
    part.kind !== 'date' ? '' : isTimeField(part.field) ? timeText(part.field, at) : dateText(part.field, at),
  );
}
