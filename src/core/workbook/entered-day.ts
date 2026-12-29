// SPDX-License-Identifier: MIT
/**
 * Days as people type them where the text alone does not say which day it is:
 * without a year (`12/24`, `12月24日`, `4-Dec`), with a year of two digits
 * (`26/12/29`), or with the year last (`12/29/2026`). Whoever types says what
 * is missing: the year it is for them, and the order they write days in.
 * What the cell keeps is the whole day, year first, so it is the same day for
 * everyone who opens the file.
 */
import { formatSerialAsDate, MONTH_NAMES } from '../formula/text-format';
import { momentFromText } from '../formula/text-number';
import { shownParts } from './cell/number-format';
import type { NumberFormat } from './cell/style';
import { withYear } from './date-years';
import { TIME_CODES } from './entered-format';
import type { EnteredInput } from './entered-input';

/** Where the year of a day of numbers alone stands: `26/12/29`, or `12/29/26` with the month first. */
export type YearPlace = 'first' | 'last';

/** A day as it was typed, and the codes of the formats that show it so, the likeliest first. */
interface TypedDay {
  /** Null when it was typed without one. */
  year: number | null;
  month: number | string;
  day: string;
  time: string | undefined;
  codes: readonly string[];
}

const SHORT = /^(\d{1,2})\/(\d{1,2})(?: (\S.*))?$/;
const SHORT_IN_KANJI = /^(\d{1,2})月(\d{1,2})日(?: ?(\S.*))?$/;
const MONTHS = MONTH_NAMES.map((name) => `${name}|${name.slice(0, 3)}`).join('|');
const DAY_OF_MONTH = new RegExp(`^(\\d{1,2})([- ])(${MONTHS})$`, 'i');
const MONTH_AND_DAY = new RegExp(`^(${MONTHS}) (\\d{1,2})$`, 'i');
const YEAR_FIRST = /^(\d{2})\/(\d{1,2})\/(\d{1,2})(?: (\S.*))?$/;
const YEAR_LAST = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?: (\S.*))?$/;

/** Whether text that starts with a letter can be a day: `Dec 4`. */
export const startsWithMonth = (text: string): boolean => MONTH_AND_DAY.test(text);

const monthOf = (name: string): number =>
  MONTH_NAMES.findIndex((month) => month.slice(0, 3).toLowerCase() === name.slice(0, 3).toLowerCase()) + 1;

/** A year of two digits is one from 1950 to 2049, as in other spreadsheets today. */
const wholeYear = (year: string): number =>
  year.length === 4 ? Number(year) : Number(year) + (Number(year) < 50 ? 2000 : 1900);

function readDay(text: string, yearPlace: YearPlace | undefined): TypedDay | null {
  const short = SHORT.exec(text);
  if (short) {
    return { year: null, month: short[1], day: short[2], time: short[3], codes: ['m/d', 'mm/dd'] };
  }
  const inKanji = SHORT_IN_KANJI.exec(text);
  if (inKanji) {
    const [, month, day, time] = inKanji;
    return { year: null, month, day, time, codes: ['m月d日', 'mm月dd日'] };
  }
  const named = DAY_OF_MONTH.exec(text);
  if (named) {
    const [, day, between, month] = named;
    const codes = [`d${between}mmm`, `d${between}mmmm`];
    return { year: null, month: monthOf(month), day, time: undefined, codes };
  }
  const nameFirst = MONTH_AND_DAY.exec(text);
  if (nameFirst) {
    const [, month, day] = nameFirst;
    return { year: null, month: monthOf(month), day, time: undefined, codes: ['mmm d', 'mmmm d'] };
  }
  const whole = yearPlace && (yearPlace === 'first' ? YEAR_FIRST : YEAR_LAST).exec(text);
  if (!whole) {
    return null;
  }
  const [, a, b, c, time] = whole;
  return yearPlace === 'first'
    ? { year: wholeYear(a), month: b, day: c, time, codes: ['yyyy/m/d', 'yyyy/mm/dd'] }
    : { year: wholeYear(c), month: a, day: b, time, codes: ['m/d/yyyy', 'mm/dd/yyyy'] };
}

/**
 * What a cell with the number format `own` gets from a day that is typed so,
 * or null for other text. One without a year is of the `chosen` one, which
 * shows when it is not this `year`, so that nobody takes it for this one.
 * Without a `yearPlace`, a day of numbers alone with its year is not read.
 */
export function typedDay(
  text: string,
  own: NumberFormat | undefined,
  { year, chosen, yearPlace }: { year: number; chosen: number; yearPlace?: YearPlace },
): EnteredInput | null {
  const typed = readDay(text, yearPlace);
  if (!typed) {
    return null;
  }
  const { month, day, time } = typed;
  const input = `${typed.year ?? chosen}/${month}/${day}${time === undefined ? '' : ` ${time}`}`;
  const serial = momentFromText(input);
  const shown = shownParts(own);
  if (serial === null || (own && !shown.date && !shown.time)) {
    return null;
  }
  const format = shown.date && own ? own : formatShowing(text, serial, typed);
  const isThisYear = typed.year !== null || chosen === year;
  const full = isThisYear || shownParts(format).year ? null : withYear(format);
  const numberFormat = full ?? format;
  return numberFormat === own ? { input } : { input, numberFormat };
}

/** The format that shows a day, and the time after it, as they were typed. */
function formatShowing(text: string, serial: number, { time, codes }: TypedDay): NumberFormat {
  const written = text.toUpperCase();
  const draw = (code: string): string => (formatSerialAsDate(serial, code) ?? '').toUpperCase();
  const date =
    codes.find((code) => written === draw(code) || written.startsWith(`${draw(code)} `)) ?? codes[0];
  const clock = time?.toUpperCase();
  const at = clock === undefined ? null : (TIME_CODES.find((code) => draw(code) === clock) ?? TIME_CODES[0]);
  return {
    ...{ kind: 'number', decimals: 0, thousands: false },
    dateFormat: at === null ? date : `${date} ${at}`,
  };
}
