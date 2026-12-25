// SPDX-License-Identifier: MIT
/**
 * Draws a value with a number format code that `format-code.ts` has read.
 *
 * Numbers are rounded from their first 15 digits, as `ROUND` does, so 1.005
 * with `0.00` is 1.01. A minus sign is added wherever a section also takes
 * numbers that are not below 0; a section for those below 0 alone says itself
 * how they look, as in `(#,##0)`.
 */
import type { DisplayLanguageId } from '../workbook/display-language';
import {
  type CodePart,
  type CodeSection,
  type Condition,
  type FormatCode,
  type FractionParts,
  type NumberParts,
  readFormatCode,
} from './format-code';
import { type CodeParts, drawDate, namesNeeded, partsShown } from './format-date';
import { type DigitStyle, kanjiNumber, namesOf, plainNames, restyleDigits } from './format-names';
import { numberToText } from './value';

/** A value as a format code draws it. */
export interface DrawnValue {
  text: string;
  /** The color the code gives it, `''` for the usual color of text; null when it gives none. */
  color: string | null;
  /** Where the cell is filled with a character repeated, as an index into `text`. */
  fill: { at: number; text: string } | null;
}

/** What has been drawn so far. */
class Drawing implements DrawnValue {
  text = '';
  fill: DrawnValue['fill'] = null;

  constructor(
    readonly color: string | null,
    private readonly digits: DigitStyle = 0,
  ) {}

  /** Add digits, or a mark among them. */
  put(digits: string): void {
    this.text += restyleDigits(digits, this.digits);
  }

  /** Add a part: `drawn` is what its digits or fields come to. */
  add(part: CodePart, drawn = ''): void {
    if (part.kind === 'text') {
      this.text += part.text;
    } else if (part.kind !== 'fill') {
      this.put(drawn);
    } else if (part.text !== '') {
      this.fill = { at: this.text.length, text: part.text };
    }
  }
}

// ----- Digits -----

/** The significant digits of a number above 0, and where the point stands in them: `12` and 3 are 120. */
interface Decimal {
  digits: string;
  point: number;
}

const ZERO: Decimal = { digits: '', point: 0 };

function decimalOf(value: number): Decimal {
  if (value === 0) {
    return ZERO;
  }
  // Above 15 digits a whole number keeps the digits it is written with everywhere else.
  const [mantissa, exponent] = (value < 1e15 ? value.toExponential(14) : value.toExponential()).split('e');
  return { digits: mantissa.replace('.', '').replace(/0+$/, ''), point: Number(exponent) + 1 };
}

/** A decimal rounded to `places` digits after the point, half of them up. */
function roundDecimal({ digits, point }: Decimal, places: number): Decimal {
  const kept = point + places;
  if (kept >= digits.length) {
    return { digits, point };
  }
  if (kept < 0 || digits[kept] < '5') {
    const left = kept <= 0 ? '' : digits.slice(0, kept).replace(/0+$/, '');
    return left === '' ? ZERO : { digits: left, point };
  }
  let i = kept - 1;
  while (i >= 0 && digits[i] === '9') i -= 1;
  return i < 0
    ? { digits: '1', point: point + 1 }
    : { digits: digits.slice(0, i) + String(Number(digits[i]) + 1), point };
}

/** The digits before the point (none for 0) and after it. */
function split({ digits, point }: Decimal): { whole: string; decimals: string } {
  return point <= 0
    ? { whole: '', decimals: digits === '' ? '' : '0'.repeat(-point) + digits }
    : { whole: digits.slice(0, point).padEnd(point, '0'), decimals: digits.slice(point) };
}

/** `value` with exactly `places` decimals, rounded as `ROUND` does: its digits before the point and after it. */
export function fixedDigits(value: number, places: number, scale = 0): { whole: string; decimals: string } {
  const moved = value * 10 ** (places + scale);
  // Away from a half, the rounding errors of `moved` change nothing.
  if (moved < 1e12 && Math.abs((moved % 1) - 0.5) > 0.01) {
    const digits = String(Math.round(moved));
    if (places === 0) {
      return { whole: digits, decimals: '' };
    }
    const all = digits.padStart(places + 1, '0');
    const point = all.length - places;
    return { whole: all.slice(0, point), decimals: all.slice(point) };
  }
  const { digits, point } = decimalOf(value);
  const { whole, decimals } = split(
    roundDecimal(digits === '' ? ZERO : { digits, point: point + scale }, places),
  );
  return { whole: whole === '' ? '0' : whole, decimals: decimals.padEnd(places, '0') };
}

const BLANK_DIGIT = { '0': '0', '?': ' ', '#': '' } as const;
const countDigits = (parts: readonly CodePart[]): number => parts.filter((p) => p.kind === 'digit').length;

/**
 * What each part shows of the digits before the point, filled from the
 * right; the first digit of the code takes all that are left over.
 */
function wholeDigits(parts: readonly CodePart[], whole: string, grouped: boolean): string[] {
  const out = parts.map(() => '');
  const first = parts.findIndex((part) => part.kind === 'digit');
  let left = whole.length;
  let drawn = 0;
  const next = (blank: string): string => {
    left -= 1;
    const digit = left >= 0 ? whole[left] : blank;
    const comma = grouped && drawn > 0 && drawn % 3 === 0 && digit !== '' ? (digit === ' ' ? ' ' : ',') : '';
    drawn += 1;
    return digit + comma;
  };
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (part.kind === 'digit') {
      out[i] = next(BLANK_DIGIT[part.place]);
      while (i === first && left > 0) {
        out[i] = next('') + out[i];
      }
    }
  }
  return out;
}

function drawWhole(out: Drawing, parts: readonly CodePart[], whole: string, grouped = false): void {
  const drawn = wholeDigits(parts, whole, grouped);
  parts.forEach((part, i) => out.add(part, drawn[i]));
}

/** The digits after the point, from the left; zeros at the end show as their place says. */
function drawDecimals(out: Drawing, parts: readonly CodePart[], decimals: string): void {
  let i = 0;
  for (const part of parts) {
    out.add(part, part.kind === 'digit' ? (decimals[i++] ?? BLANK_DIGIT[part.place]) : '');
  }
}

/** Digits in groups of three. */
export function groupThousands(digits: string): string {
  let at = digits.length % 3 || 3;
  let out = digits.slice(0, at);
  for (; at < digits.length; at += 3) {
    out += `,${digits.slice(at, at + 3)}`;
  }
  return out;
}

/** A number code whose digits stand together, zeros last: `#,##0.00`, with text before and after it. */
interface PlainNumber {
  before: readonly CodePart[];
  /** The fewest digits before the point. */
  whole: number;
  decimals: number;
  after: readonly CodePart[];
}

/** By the number it is of; null for one that is not that plain. */
const plainNumbers = new WeakMap<NumberParts, PlainNumber | null>();

function plainNumberOf(number: NumberParts): PlainNumber | null {
  let plain = plainNumbers.get(number);
  if (plain === undefined) {
    plain = readPlainNumber(number);
    plainNumbers.set(number, plain);
  }
  return plain;
}

function readPlainNumber({ whole, decimals, exponent }: NumberParts): PlainNumber | null {
  const isDigit = (part: CodePart): boolean => part.kind === 'digit';
  const isZero = (part: CodePart): boolean => part.kind === 'digit' && part.place === '0';
  const start = whole.findIndex(isDigit);
  if (exponent || start < 0) {
    return null;
  }
  const digits = whole.slice(start);
  const ofDigits = (parts: readonly CodePart[]): number => {
    const end = parts.findIndex((part) => !isDigit(part));
    return end < 0 ? parts.length : end;
  };
  const count = ofDigits(digits);
  const places = ofDigits(decimals ?? []);
  const after = [...digits.slice(count), ...(decimals ?? []).slice(places)];
  const zeros = digits.slice(0, count).filter(isZero).length;
  return after.some(isDigit) ||
    (decimals && digits.length > count) ||
    !digits.slice(count - zeros, count).every(isZero) ||
    digits.slice(0, count).some((part) => part.kind === 'digit' && part.place === '?') ||
    !(decimals ?? []).slice(0, places).every(isZero)
    ? null
    : { before: whole.slice(0, start), whole: zeros, decimals: decimals ? places : -1, after };
}

function drawPlainNumber(
  out: Drawing,
  plain: PlainNumber,
  { grouped, scale }: NumberParts,
  value: number,
): void {
  const { before, after } = plain;
  for (const part of before) out.add(part);
  const { whole, decimals } = fixedDigits(value, Math.max(0, plain.decimals), scale);
  const digits = (whole === '0' ? '' : whole).padStart(plain.whole, '0');
  out.put(grouped ? groupThousands(digits) : digits);
  if (plain.decimals >= 0) {
    out.put(`.${decimals}`);
  }
  for (const part of after) out.add(part);
}

function drawNumber(out: Drawing, number: NumberParts, value: number): void {
  const plain = plainNumberOf(number);
  if (plain) {
    drawPlainNumber(out, plain, number, value);
    return;
  }
  const { whole, decimals, exponent, grouped } = number;
  // The power of ten says the size of a scientific number, so that a `%` or a `,` there is only a mark.
  const scale = exponent ? 0 : number.scale;
  const places = countDigits(decimals ?? []);
  const exact = decimalOf(value);
  let shown = exact.digits === '' ? ZERO : { digits: exact.digits, point: exact.point + scale };
  let power = 0;
  if (exponent) {
    ({ shown, power } = scientific(shown, countDigits(whole), places));
  } else {
    shown = roundDecimal(shown, places);
  }
  const digits = split(shown);
  drawWhole(out, whole, digits.whole || (exponent ? '0' : ''), grouped);
  if (decimals) {
    // A code such as `.00` has no digit for what stands before the point.
    out.put(countDigits(whole) === 0 ? `${digits.whole}.` : '.');
    drawDecimals(out, decimals, digits.decimals);
  }
  if (exponent) {
    out.text += exponent.letter;
    // Its sign stands before its digits, behind what is written between the two.
    const first = exponent.parts.findIndex((part) => part.kind === 'digit');
    exponent.parts.slice(0, first).forEach((part) => out.add(part));
    out.put(power < 0 ? '-' : exponent.plus ? '+' : '');
    drawWhole(out, exponent.parts.slice(first), String(Math.abs(power)));
  }
}

/**
 * The digits and the power of ten of a scientific number. With several digits
 * before the point, as in `##0.0E+0`, the power is a multiple of their count.
 */
function scientific(value: Decimal, whole: number, places: number): { shown: Decimal; power: number } {
  if (value.digits === '') {
    return { shown: ZERO, power: 0 };
  }
  const step = Math.max(1, whole);
  const room = whole === 0 ? 0 : step;
  const at = (point: number): { shown: Decimal; power: number } => {
    const power = whole === 0 ? point : Math.floor((point - 1) / step) * step;
    return { shown: roundDecimal({ digits: value.digits, point: value.point - power }, places), power };
  };
  const drawn = at(value.point);
  // 9.996 with two decimals is 10.00, which is 1.00 a power higher.
  return drawn.shown.point > room ? at(value.point + 1) : drawn;
}

/** The characters General has for a number, its point included. */
const GENERAL_WIDTH = 11;

/** A number from 0 up as `General` shows it: rounded to `width` characters, or with a power of ten. */
export function generalNumber(value: number, width = GENERAL_WIDTH): string {
  const written = String(value);
  // With at most 15 digits, and a point, it is the number as it is.
  if (written.length <= Math.min(width, 16) && !written.includes('e')) {
    return written;
  }
  const exact = decimalOf(value);
  const { point } = exact;
  const places = Math.max(0, width - 1 - Math.max(1, point));
  const rounded = roundDecimal(exact, places);
  // Below 0.0001 only a number that needs no rounding stays without a power.
  const fits = point > -4 || rounded.digits === exact.digits;
  if (value === 0 || (fits && rounded.point <= width)) {
    const { whole, decimals } = split(rounded);
    return (whole || '0') + (decimals === '' ? '' : `.${decimals}`);
  }
  const { shown, power } = scientific(exact, 1, Math.min(5, Math.max(0, width - 6)));
  const digits = `${shown.digits[0]}${shown.digits.length > 1 ? `.${shown.digits.slice(1)}` : ''}`;
  return `${digits}E${power < 0 ? '-' : '+'}${String(Math.abs(power)).padStart(2, '0')}`;
}

// ----- Fractions -----

/**
 * `value` as a fraction whose denominator is at most `most`: the last step of
 * its continued fraction that fits. So 0.456 with one digit is 1/2, as other
 * spreadsheets show it, although 4/9 is a little closer. Like theirs, the
 * steps run on the rounding errors of the value (0.3 is 2/7 and 1.3 is 1 1/3).
 */
function fractionOf(value: number, most: number): [number, number] {
  let [p0, q0, p1, q1] = [0, 1, 1, 0];
  let rest = value;
  for (;;) {
    const whole = Math.floor(rest);
    const q2 = q0 + whole * q1;
    if (q2 > most) {
      return [p1, q1];
    }
    [p0, q0, p1, q1] = [p1, q1, p0 + whole * p1, q2];
    if (rest - whole < 5e-8) {
      return [p1, q1];
    }
    rest = 1 / (rest - whole);
  }
}

function drawFraction(out: Drawing, fraction: FractionParts, value: number): void {
  const { before, numerator, line, denominator, after } = fraction;
  const mixed = countDigits(before) > 0;
  const fixed = typeof denominator === 'number';
  const [all, below] = fixed
    ? [Math.round(value * denominator), denominator]
    : fractionOf(value, 10 ** Math.min(countDigits(denominator), 10) - 1);
  const whole = mixed ? Math.floor(all / below) : 0;
  const above = all - whole * below;
  const zeros = [...numerator, ...(fixed ? [] : denominator)].some(
    (p) => p.kind === 'digit' && p.place === '0',
  );
  if (mixed && above === 0 && !zeros) {
    // A whole number: the place of the fraction stays empty, so that a column lines up.
    const last = before.reduce((at, part, i) => (part.kind === 'digit' ? i : at), 0);
    drawWhole(out, before.slice(0, last + 1), String(whole));
    const spaces = [...numerator, ...(fixed ? [] : denominator)].some(
      (p) => p.kind === 'digit' && p.place === '?',
    );
    if (spaces) {
      const width =
        numerator.length + line.length + (fixed ? String(denominator).length : denominator.length);
      before.slice(last + 1).forEach((part) => out.add(part));
      out.put(' '.repeat(width));
    }
  } else {
    drawWhole(out, before, whole === 0 ? '' : String(whole));
    drawWhole(out, numerator, above === 0 ? '0' : String(above));
    out.text += line;
    if (fixed) {
      out.put(String(denominator));
    } else {
      // The denominator starts right after the line: its blanks come last.
      const digits = String(below);
      const [first] = denominator;
      const blank = first?.kind === 'digit' ? first.place : '#';
      out.put(
        blank === '0'
          ? digits.padStart(denominator.length, '0')
          : digits.padEnd(blank === '?' ? denominator.length : 0, ' '),
      );
    }
  }
  after.forEach((part) => out.add(part));
}

// ----- Choosing a section -----

function meets(value: number, { op, limit }: Condition): boolean {
  switch (op) {
    case '<':
      return value < limit;
    case '<=':
      return value <= limit;
    case '>':
      return value > limit;
    case '>=':
      return value >= limit;
    case '=':
      return value === limit;
    default:
      return value !== limit;
  }
}

/** Whether only numbers below 0 (and perhaps 0) meet a condition. */
const onlyNegative = ({ op, limit }: Condition): boolean =>
  op === '=' ? limit < 0 : op[0] === '<' && op !== '<>' && limit <= 0;

/** Whether every number from 0 up, or above 0, meets a condition. */
const allPositive = ({ op, limit }: Condition): boolean => op[0] === '>' && limit <= 0;

/** The section a number is drawn with, and whether that one is for numbers below 0 alone. Null when none is. */
function sectionFor(
  { numbers }: FormatCode,
  value: number,
): { section: CodeSection; negative: boolean } | null {
  const [first, second, third] = numbers;
  const [one, two] = [first.condition, second?.condition ?? null];
  if (!second) {
    return !one || meets(value, one) ? { section: first, negative: false } : null;
  }
  if (one ? meets(value, one) : third ? value > 0 : value >= 0) {
    return { section: first, negative: one !== null && onlyNegative(one) };
  }
  if (two ? meets(value, two) : value < 0 || (!third && one !== null)) {
    const negative = two ? onlyNegative(two) : third !== undefined || one === null || allPositive(one);
    return { section: second, negative };
  }
  return third ? { section: third, negative: false } : null;
}

// ----- Drawing -----

const plain = (text: string): DrawnValue => ({ text, color: null, fill: null });

function drawParts(out: Drawing, parts: readonly CodePart[], text: string): DrawnValue {
  parts.forEach((part) => out.add(part, text));
  return out;
}

function drawWith(section: CodeSection, value: number, language: DisplayLanguageId): DrawnValue | null {
  const { color, digits } = section;
  const size = Math.abs(value);
  switch (section.kind) {
    case 'number': {
      const out = new Drawing(color, digits);
      drawNumber(out, section.number, size);
      return out;
    }
    case 'fraction': {
      const out = new Drawing(color, digits);
      drawFraction(out, section.fraction, size);
      return out;
    }
    case 'general':
      return drawParts(new Drawing(color), section.parts, kanjiNumber(generalNumber(size), digits));
    case 'text':
      return drawParts(new Drawing(color), section.parts, numberToText(value));
    case 'date': {
      const names =
        section.language === null
          ? plainNames(language)
          : (namesOf(section.language) ?? (namesNeeded(section.parts) ? null : plainNames(language)));
      const gannen = section.gannen || digits === 1;
      const drawn = names && drawDate(section.parts, value, { names, digits, gannen });
      return drawn && { ...drawn, color };
    }
  }
}

/**
 * A number or a text drawn with a format code. Null when the code is not one
 * the app reads, or when it shows a date and the number is none.
 *
 * `language` is the one weekdays show in where the code names none; months
 * are English there.
 */
export function drawWithCode(
  value: number | string,
  code: string,
  language: DisplayLanguageId,
): DrawnValue | null {
  const read = readFormatCode(code);
  if (!read) {
    return null;
  }
  if (typeof value === 'string') {
    const section = read.text;
    return section && 'parts' in section
      ? drawParts(new Drawing(section.color), section.parts, value)
      : plain(value);
  }
  if (read.numbers.length === 0) {
    return read.text && drawWith(read.text, value, language); // `@"様"`: a number as it is written
  }
  const chosen = sectionFor(read, value);
  if (!chosen) {
    return plain(numberToText(value));
  }
  const drawn = drawWith(chosen.section, value, language);
  const signed =
    value < 0 && !chosen.negative && ['number', 'fraction', 'general'].includes(chosen.section.kind);
  if (!drawn || !signed) {
    return drawn;
  }
  const sign = restyleDigits('-', chosen.section.digits);
  const { text, color, fill } = drawn;
  return { text: sign + text, color, fill: fill && { ...fill, at: fill.at + sign.length } };
}

/** Which parts of a date a code shows numbers as (`h:mm` shows no day); neither for a code of numbers. */
export function codeParts(code: string): CodeParts {
  const first = readFormatCode(code)?.numbers[0];
  const parts = first?.kind === 'date' ? first.parts : [];
  return partsShown(parts.flatMap((part) => (part.kind === 'date' ? [part.field] : [])));
}

/** Whether a code shows numbers as dates, with at least one part of the day itself (`h:mm` has none). */
export const showsDay = (code: string): boolean => codeParts(code).date;
