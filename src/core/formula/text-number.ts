// SPDX-License-Identifier: MIT
/**
 * Numbers, dates and times written as text: for `VALUE`, `DATEVALUE` and
 * `TIMEVALUE`, and wherever a formula has text where a number is needed.
 *
 * - A number can have a sign, thousands separators in their places, a
 *   currency sign in front, `%` behind and an exponent, or stand in brackets
 *   for a negative one. A fraction can follow a whole number (`1 1/2`).
 * - A date is written year first (`2026-12-24`, `2026/12/24`, `2026/12`,
 *   `2026年12月24日`), in a Japanese era (`令和8年12月24日`, `R8.12.24`), or
 *   with the English name of its month (`24-Dec-2026`, `Dec 24, 2026`), whose
 *   year can have two digits.
 * - A time is `10:30`, `10:30:15`, `10:30 PM` or `10時30分`; its hours can go
 *   past 24.
 * - A date can be followed by a time.
 *
 * Full-width digits and marks count as the usual ones. A date of numbers
 * alone with the year last, or in two digits (`1/2/26`), means different days
 * in different countries, and one without a year depends on the day it is
 * read. A file must give the same result everywhere, so neither is read.
 */
import { partsToSerial, serialToParts } from './date';
import { convertWidth } from './text';
import { ERAS, MONTH_NAMES } from './text-format';
import type { FormulaValue } from './value';

/** Sign, currency, sign, whole part (grouped or not), decimals, exponent, percent signs. */
const NUMBER = /^([-+]?) ?[¥$€£]? ?([-+]?)(\d{1,3}(?:,\d{3})+|\d+)?(\.\d*)?(e[-+]?\d+)?(%*)$/i;
/** The usual way, which needs no closer look. */
const PLAIN_NUMBER = /^-?\d{1,15}(\.\d{1,15})?$/;
const IN_BRACKETS = /^\(([^()+-]+)\)$/;
/** Without a whole number in front it would be a day. */
const WITH_FRACTION = /^([-+]?)(\d{1,15}) +(\d{1,5})\/(\d{1,5})$/;

const YEAR_FIRST = /^(\d{4})([-/])(\d{1,2})(?:\2(\d{1,2}))?$/;
const IN_KANJI = /^(\d{4})年(\d{1,2})月(?:(\d{1,2})日)?$/;
/** The era, its year (元 is the first), month and day. */
const IN_ERA =
  /^([a-z]|\p{Script=Han}{1,2})(\d{1,2}|元)(?:年(\d{1,2})月(\d{1,2})日|([-/.])(\d{1,2})\5(\d{1,2}))$/iu;
const DAY_MONTH_YEAR = /^(\d{1,2})[- ]([a-z]{3,9})[- ](\d{4}|\d{2})$/i;
const MONTH_DAY_YEAR = /^([a-z]{3,9}) (\d{1,2})(?:,? (\d{4})|, (\d{2}))$/i;

/** A time of day at the end of the text, after a space, a `T` or the 日 of a date, or alone. */
const TIME_AT_END =
  /(^|[ T]|日)(午前|午後)?(\d{1,4})(?::(\d{1,2})(?::(\d{1,2}(?:\.\d+)?))?(?: ?([ap])m)?|時(?:(\d{1,2})分(?:(\d{1,2})秒)?)?)$/i;
/** Longer than any date with a time; longer text is not looked at. */
const MAX_LENGTH = 64;

const ASCII = /^[ -~]*$/;

/** `text` with half-width letters, digits and marks, and no space around it. */
export const plainText = (text: string): string =>
  (ASCII.test(text) ? text : convertWidth(text, 'half', 'keep').replace('￥', '¥')).trim();

/** The number `text` stands for, or null when it is not written as one. */
export function numberFromText(text: string): number | null {
  if (PLAIN_NUMBER.test(text)) {
    return Number(text);
  }
  const written = plainText(text);
  const fraction = written.includes('/') ? WITH_FRACTION.exec(written) : null;
  if (fraction) {
    const [, sign, whole, above, below] = fraction;
    const value = Number(whole) + Number(above) / Number(below);
    return Number.isFinite(value) ? (sign === '-' ? -value : value) : null;
  }
  const inBrackets = IN_BRACKETS.exec(written);
  const match = NUMBER.exec(inBrackets ? inBrackets[1] : written);
  if (!match) {
    return null;
  }
  const [, before, after, whole = '', decimals = '', exponent = '', percents] = match;
  if ((before && after) || (whole === '' && decimals.length < 2)) {
    return null;
  }
  const size = Number(`${whole.replace(/,/g, '') || '0'}${decimals}${exponent}`) / 100 ** percents.length;
  return Number.isFinite(size) ? (inBrackets || before === '-' || after === '-' ? -size : size) : null;
}

/** A date, a time of day or both, as parts of a serial number; null for the part the text does not name. */
interface Moment {
  day: number | null;
  time: number | null;
}

/** The day and the time of day `text` names, or null when it names neither or something else as well. */
export function readMoment(text: string): Moment | null {
  const written = plainText(text);
  if (written.length > MAX_LENGTH || !/\d/.test(written)) {
    return null;
  }
  const match = /[:時]/.test(written) ? TIME_AT_END.exec(written) : null;
  const time = match && timeOf(match);
  const date = (match ? written.slice(0, match.index) + match[1] : written).trim();
  const day = date === '' ? null : dateOf(date);
  return (match && time === null) || (date !== '' && day === null) ? null : { day, time };
}

/** The day `text` names, as a serial, or null. A time after it is left out. */
export function dateFromText(text: string): number | null {
  return readMoment(text)?.day ?? null;
}

/** The time of day `text` names, as a part of a day, or null. A date before it is left out. */
export function timeFromText(text: string): number | null {
  const time = readMoment(text)?.time ?? null;
  return time === null ? null : time % 1;
}

/** The date, the time or both that `text` names, as a serial, or null. */
export function momentFromText(text: string): number | null {
  const moment = readMoment(text);
  return moment && (moment.day ?? 0) + (moment.time ?? 0);
}

/** A value as a number, by the rules in the header of `value.ts`, or null. */
export function toNumber(value: FormulaValue): number | null {
  switch (value.type) {
    case 'number':
      return value.value;
    case 'boolean':
      return value.value ? 1 : 0;
    case 'empty':
      return 0;
    case 'string':
      return numberFromText(value.value) ?? momentFromText(value.value);
    case 'error':
      return null;
  }
}

function dateOf(written: string): number | null {
  const first = YEAR_FIRST.exec(written);
  if (first) {
    return serialOf(first[1], first[3], first[4] ?? '1');
  }
  const kanji = IN_KANJI.exec(written);
  if (kanji) {
    return serialOf(kanji[1], kanji[2], kanji[3] ?? '1');
  }
  const era = IN_ERA.exec(written);
  if (era) {
    const [, name, year, month, day, , otherMonth, otherDay] = era;
    const found = ERAS.find(({ names }) => (names as readonly string[]).includes(name.toUpperCase()));
    return found
      ? serialOf(found.year - 1 + (year === '元' ? 1 : Number(year)), month ?? otherMonth, day ?? otherDay)
      : null;
  }
  const dayFirst = DAY_MONTH_YEAR.exec(written);
  if (dayFirst) {
    return serialOf(wholeYear(dayFirst[3]), monthOf(dayFirst[2]), dayFirst[1]);
  }
  const monthFirst = MONTH_DAY_YEAR.exec(written);
  return monthFirst
    ? serialOf(wholeYear(monthFirst[3] ?? monthFirst[4]), monthOf(monthFirst[1]), monthFirst[2])
    : null;
}

/** A year of two digits is one from 1950 to 2049, as in other spreadsheets today. */
export const wholeYear = (year: string): number =>
  year.length === 4 ? Number(year) : Number(year) + (Number(year) < 50 ? 2000 : 1900);

/** 1 to 12 for a month's English name, whole or its first three letters; 0 for anything else. */
function monthOf(name: string): number {
  const wanted = name.toLowerCase();
  return (
    MONTH_NAMES.findIndex((month) => {
      const known = month.toLowerCase();
      return known === wanted || known.slice(0, 3) === wanted;
    }) + 1
  );
}

/** The serial of a day that exists, or null. */
function serialOf(year: string | number, month: string | number, day: string | number): number | null {
  const serial = partsToSerial(Number(year), Number(month), Number(day));
  // A day past the end of its month moves on into the next one.
  const parts = serial === null ? null : serialToParts(serial);
  return parts && parts.month === Number(month) && parts.day === Number(day) ? serial : null;
}

/** The time a match of {@link TIME_AT_END} names, as a part of a day (more than 1 past 24 hours), or null. */
function timeOf(match: RegExpExecArray): number | null {
  const [, , before, hourText, minutes, seconds, after, minutesInKanji, secondsInKanji] = match;
  const hour = Number(hourText);
  const minute = Number(minutes ?? minutesInKanji ?? 0);
  const second = Number(seconds ?? secondsInKanji ?? 0);
  if (minute >= 60 || second >= 60) {
    return null;
  }
  const half = before ?? after?.toLowerCase();
  if (half && (hour > 12 || (before && after))) {
    return null;
  }
  const counted = half ? (hour % 12) + (half === '午後' || half === 'p' ? 12 : 0) : hour;
  return (counted * 3600 + minute * 60 + second) / 86_400;
}
