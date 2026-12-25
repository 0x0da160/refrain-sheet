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
  plan: DateCode;
  /** Whole seconds since serial 0 (a code with a time), and the day they fall on. */
  seconds: number;
  /** The second's fraction, in units of the last digit the code shows of it. */
  fraction: number;
  day: number;
  parts: DateParts;
  look: DateLook;
}

/** What a date code asks for, which is the same for every date. */
interface DateCode {
  /** For each part whether it is a field, and one of the time of day. */
  kinds: ReadonlyArray<'date' | 'time' | null>;
  /** Whether any part shows a time. */
  timed: boolean;
  /** Digits of the second's fraction. */
  places: number;
  /** Hours run 1–12 (the code has AM/PM). */
  twelve: boolean;
}

const TIME_FIELD = /^(?:h|n|s|\[|\.|am|a\/)/i;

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
      return digits(at.plan.twelve ? hours % 12 || 12 : hours);
    case 'n':
      return digits(Math.floor(at.seconds / 60) % 60);
    case 's':
      return digits(at.seconds % 60);
    case '.': {
      const fraction = String(at.fraction).padStart(at.plan.places, '0');
      return restyleDigits(`.${fraction.slice(0, field.length - 1)}`, at.look.digits ?? 0);
    }
    case '[': {
      const unit = field[1] === 'h' ? 3600 : field[1] === 'm' ? 60 : 1;
      return digits(Math.floor(at.seconds / unit), field.length - 2);
    }
    default:
      return field[1] === '/' ? field[hours < 12 ? 0 : 2] : at.look.names.halves[hours < 12 ? 0 : 1];
  }
}

function dateText(field: string, { day, parts, look }: DateFields): string {
  const { months, weekdays } = look.names;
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
      return weekdays.long[weekdayOf(day)!];
    case 'ddd':
      return weekdays.short[weekdayOf(day)!];
    case 'aaaa':
      return WEEKDAY_NAMES.ja.long[weekdayOf(day)!];
    case 'aaa':
      return WEEKDAY_NAMES.ja.short[weekdayOf(day)!];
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

const dateCodes = new WeakMap<readonly CodePart[], DateCode>();

function dateCodeOf(parts: readonly CodePart[]): DateCode {
  let code = dateCodes.get(parts);
  if (!code) {
    const fields = parts.flatMap((part) => (part.kind === 'date' ? [part.field] : []));
    code = {
      kinds: parts.map((part) => (part.kind !== 'date' ? null : isTimeField(part.field) ? 'time' : 'date')),
      timed: fields.some(isTimeField),
      places: Math.max(0, ...fields.map((field) => (field[0] === '.' ? field.length - 1 : 0))),
      twelve: fields.some((field) => /^a[m/]/i.test(field)),
    };
    dateCodes.set(parts, code);
  }
  return code;
}

/** A date as a code writes it, and where the code fills the cell. */
export interface DrawnDate {
  text: string;
  /** Where the cell is filled with a character repeated, as an index into `text`. */
  fill: { at: number; text: string } | null;
}

/**
 * What a date section makes of a serial, or null when the serial is no date
 * the app represents.
 *
 * A code that shows a time of day draws the serial rounded to its smallest
 * unit, so an accumulated floating-point error cannot show 11:59 for noon.
 */
export function drawDate(parts: readonly CodePart[], serial: number, look: DateLook): DrawnDate | null {
  if (!isValidSerial(serial)) {
    return null;
  }
  const plan = dateCodeOf(parts);
  let seconds = 0;
  let fraction = 0;
  let day = Math.floor(serial);
  if (plan.timed) {
    const second = 10 ** plan.places;
    const units = Math.round(serial * 86_400 * second);
    seconds = Math.floor(units / second);
    fraction = units % second;
    day = Math.floor(seconds / 86_400);
  }
  const calendar = serialToParts(day);
  if (!calendar) {
    return null; // the last second of 9999-12-31 rounded up past the range
  }
  const at: DateFields = { plan, seconds, fraction, day, parts: calendar, look };
  const drawn: DrawnDate = { text: '', fill: null };
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.kind === 'date') {
      drawn.text += plan.kinds[i] === 'time' ? timeText(part.field, at) : dateText(part.field, at);
    } else if (part.kind === 'text') {
      drawn.text += part.text;
    } else if (part.kind === 'fill' && part.text !== '') {
      drawn.fill = { at: drawn.text.length, text: part.text };
    }
  }
  return drawn;
}
