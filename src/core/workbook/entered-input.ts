// SPDX-License-Identifier: MIT
/**
 * What a cell gets from text typed or pasted into it, where a spreadsheet
 * reads more in it than the letters:
 *
 * - `1,234`, `12%` and `¥1,000` are numbers, kept as `1234`, `0.12` and
 *   `1000` in a number format that shows them as typed. So are full-width
 *   digits. A number typed into a cell of percentages is one: 12 is 12%.
 * - `1 1/2` is a number too, shown as a fraction.
 * - `12/24`, `26/12/29` and `4-Dec` are days (`entered-day.ts`).
 * - `true` and `false` are the formulas `=TRUE` and `=FALSE`, and an error
 *   value such as `#N/A` is the formula `=#N/A`.
 * - In a cell of text, and after an apostrophe, digits stay the text they are
 *   (`="00123"`).
 *
 * Numbers apart by hyphens (`1-2`) or alone in brackets (`(1)`) stay text:
 * they are addresses, part numbers and items of a list far more often than
 * dates and amounts below zero. A whole date or a time needs nothing here;
 * `entered-format.ts` gives it its format.
 */
import { dateFromText, momentFromText, numberFromText, plainText, readMoment } from '../formula/text-number';
import { exactText, formatValue, type FormulaValue, parseNumericText } from '../formula/value';
import { shownParts } from './cell/number-format';
import { type CellStyle, MAX_NUMBER_FORMAT_DECIMALS, type NumberFormat } from './cell/style';
import { type DayInYear, nearbyYears } from './date-years';
import { startsWithMonth, typedDay, type YearPlace } from './entered-day';
import { formatOfText } from './entered-format';

/** The input a cell gets, with the number format that shows it as it was typed when it gets one too. */
export interface EnteredInput {
  input: string;
  numberFormat?: NumberFormat;
}

/** Longer text is neither a number nor a date anyone types. */
const MAX_LENGTH = 64;
/** Where such text starts, so that most text is told from it by one look. */
const START = /^[\s\d０-９.．,，+＋\-－¥￥$＄€££(（'#tTfFｔＴｆＦ]/;

/** Sign, currency, sign, whole part (grouped or not), decimals, percent sign. */
const AMOUNT = /^([-+]?) ?([¥$€£]?) ?([-+]?)([1-9]\d{0,2}(?:,\d{3})+|\d+)?(?:\.(\d*))?(%?)$/;
const IN_BRACKETS = /^\(([^()]*[,¥$€£][^()]*)\)$/;
/** Sign, whole part, and a fraction after it: without the whole part, it is a day (`1/2`). */
const WITH_FRACTION = /^([-+]?)(\d{1,15}) (\d{1,3})\/(\d{1,3})$/;
const ERROR = /^#(?:N\/A|DIV\/0!|REF!|VALUE!|NAME\?|NUM!|NULL!)$/i;

/** `text` as a formula that is nothing but that text. */
const quoted = (text: string): string => `="${text.replace(/"/g, '""')}"`;
const QUOTED = /^="((?:[^"]|"")*)"$/;

/** The text a cell with `input` holds as it is; null when a formula works something out. */
export function textInInput(input: string): string | null {
  const inside = QUOTED.exec(input)?.[1];
  return inside === undefined ? (input.startsWith('=') ? null : input) : inside.replace(/""/g, '"');
}

/** Whether `input` is a formula only in the way it is kept: a text, a truth value or an error that is not worked out. */
export const isKeptValue = (input: string): boolean =>
  /^=(TRUE|FALSE)$/.test(input) || QUOTED.test(input) || (input[1] === '#' && ERROR.test(input.slice(1)));

/** `digits` divided by a hundred, by moving the point: the division of `12.3` can leave a tiny rest. */
const hundredth = (digits: string): string => String(Number(`${digits}e-2`));

/**
 * What a cell with the number format `own` gets when `text` is typed into it
 * in `year`; null when that is the text itself. Only text that is typed can
 * have an apostrophe in front; pasted text that has one keeps it. `chosen` is
 * the year chosen for a day without one, and `yearPlace` where the person
 * writes the year in a day of numbers alone.
 */
export function enteredInput(
  text: string,
  own: NumberFormat | undefined,
  {
    year,
    typed,
    chosen = year,
    yearPlace,
  }: { year: number; typed: boolean; chosen?: number; yearPlace?: YearPlace },
): EnteredInput | null {
  if (text.length > MAX_LENGTH || !(START.test(text) || startsWithMonth(text))) {
    return null;
  }
  if (typed && text.startsWith("'")) {
    return text === "'" ? null : { input: inputOfText(text.slice(1)) };
  }
  if (own?.code === '@') {
    return parseNumericText(text) === null ? null : { input: quoted(text) };
  }
  const plain = plainText(text);
  if (/^(true|false)$/i.test(plain)) {
    return { input: `=${plain.toUpperCase()}` };
  }
  if (ERROR.test(plain)) {
    return { input: `=${plain.toUpperCase()}` };
  }
  return (
    typedDay(plain, own, { year, chosen, yearPlace }) ??
    withFraction(plain, own) ??
    amount(plain, own, plain !== text.trim())
  );
}

/** The input of a cell that holds `text` and nothing more, whatever can be read in it. */
function inputOfText(text: string): string {
  const isRead =
    text.startsWith('=') ||
    parseNumericText(text) !== null ||
    momentFromText(text) !== null ||
    enteredInput(text, undefined, { year: 2000, typed: false }) !== null;
  return isRead ? quoted(text) : text;
}

/** The input of a cell that holds the result of a formula without the formula. */
export function inputOfValue(value: FormulaValue): string {
  switch (value.type) {
    case 'string':
      return inputOfText(value.value);
    case 'boolean':
    case 'error':
      return `=${formatValue(value)}`;
    default:
      return exactText(value);
  }
}

/**
 * What a cell with the number format `own` gets when the text it holds is made
 * the number, date or time it stands for; null when it stands for none, or
 * when a formula works the text out.
 */
export function numberOfText(
  input: string,
  own: NumberFormat | undefined,
  year: number,
  yearPlace?: YearPlace,
): EnteredInput | null {
  const text = textInInput(input);
  if (text === null) {
    return null;
  }
  const entered = enteredInput(text, own?.code === '@' ? undefined : own, { year, typed: false, yearPlace });
  if (entered || parseNumericText(text) !== null) {
    return entered ?? { input: text };
  }
  const moment = readMoment(text);
  if (moment) {
    const shown = shownParts(own);
    const plain = [moment.day === null ? [] : ['yyyy/m/d'], moment.time === null ? [] : ['h:mm']].flat();
    const numberFormat = formatOfText(text) ?? {
      ...{ kind: 'number' as const, decimals: 0, thousands: false },
      dateFormat: plain.join(' '),
    };
    return shown.date || shown.time ? { input: text } : { input: text, numberFormat };
  }
  const number = numberFromText(text);
  return number === null ? null : { input: String(number) };
}

/** The days that `text`, a day as it is typed without a year, names near `year`; none for other text. */
export function daysWithoutYear(text: string, own: NumberFormat | undefined, year: number): DayInYear[] {
  if (text.length > MAX_LENGTH || own?.code === '@') {
    return [];
  }
  return nearbyYears(year).flatMap((chosen) => {
    const entered = typedDay(plainText(text), own, { year, chosen });
    const serial = entered && dateFromText(entered.input);
    return serial === null ? [] : [{ year: chosen, serial }];
  });
}

/** `1 1/2`: a whole number and a fraction, in a format that shows as many digits of one. */
function withFraction(text: string, own: NumberFormat | undefined): EnteredInput | null {
  const match = WITH_FRACTION.exec(text);
  const number = match && numberFromText(text);
  if (!match || number === null) {
    return null;
  }
  const places = '?'.repeat(Math.max(match[3].length, match[4].length));
  const numberFormat: NumberFormat = {
    ...{ kind: 'number', decimals: 0, thousands: false },
    code: `# ${places}/${places}`,
  };
  return own ? { input: String(number) } : { input: String(number), numberFormat };
}

/** A number with separators, a currency or a percent sign, or one that was typed in full-width digits. */
function amount(text: string, own: NumberFormat | undefined, wide: boolean): EnteredInput | null {
  const inBrackets = IN_BRACKETS.exec(text);
  const match = AMOUNT.exec(inBrackets ? inBrackets[1] : text);
  if (!match) {
    return null;
  }
  const [, before, currencySymbol, after, whole = '', decimals = '', percent] = match;
  const signs = `${inBrackets ? '-' : ''}${before}${after}`;
  if (signs.length > 1 || whole + decimals === '' || (percent && currencySymbol)) {
    return null;
  }
  const grouped = whole.includes(',');
  const isPercent = percent !== '';
  const digits = canonical(whole.replace(/,/g, ''), decimals);
  const input = (signs === '-' && Number(digits) !== 0 ? '-' : '') + (isPercent ? hundredth(digits) : digits);
  if (!grouped && !currencySymbol && !isPercent) {
    return bareNumber(text, input, own, wide);
  }
  const places = { decimals: Math.min(decimals.length, MAX_NUMBER_FORMAT_DECIMALS) };
  if (isPercent) {
    return own?.kind === 'percent'
      ? { input }
      : { input, numberFormat: { kind: 'percent', ...places, thousands: grouped } };
  }
  if (!currencySymbol) {
    return own ? { input } : { input, numberFormat: { kind: 'number', ...places, thousands: true } };
  }
  const isPlain = !own || (own.kind === 'number' && own.code === undefined && own.dateFormat === undefined);
  const thousands = grouped || whole.length <= 3;
  return isPlain
    ? { input, numberFormat: { kind: 'currency', ...places, thousands, currencySymbol } }
    : { input };
}

/** A number with nothing around it, which is `input` as the app writes one; null when it is typed just so. */
function bareNumber(
  text: string,
  input: string,
  own: NumberFormat | undefined,
  wide: boolean,
): EnteredInput | null {
  if (own?.kind === 'percent' && Math.abs(Number(input)) >= 1) {
    return { input: hundredth(input) };
  }
  return wide || text.includes(' ') ? { input: keptZeros(text, input) } : null;
}

/** A number typed in full-width digits, with the zeros in front that the usual digits would keep as well. */
const keptZeros = (text: string, input: string): string => (/^[-+]?0\d/.test(text) ? text : input);

/** Digits as a number is written: no zeros in front of it, and none behind its decimals. */
function canonical(whole: string, decimals: string): string {
  const [front, behind] = [whole.replace(/^0+(?=\d)/, ''), decimals.replace(/0+$/, '')];
  return `${front || '0'}${behind && `.${behind}`}`;
}

/**
 * What an editor shows of a cell's input, which gives the same input when it
 * is typed: the percentage in a cell of percentages, where 12 typed is 12%;
 * a text or a truth value without the formula it is kept in (`'00123`,
 * `TRUE`); and else the input itself.
 */
export function editedText(input: string, style: CellStyle | null): string {
  if (isKeptValue(input)) {
    return keptValueText(input, style?.numberFormat);
  }
  if (style?.numberFormat?.kind !== 'percent' || !/^-?\d+(\.\d+)?$/.test(input)) {
    return input;
  }
  const percentage = String(Number(`${input}e2`));
  return /^-?\d+(\.\d+)?$/.test(percentage) ? `${percentage}%` : input;
}

/** `="00123"` as `'00123`, or as `00123` in a cell of text; the input itself where neither gives it back. */
function keptValueText(input: string, own: NumberFormat | undefined): string {
  const text = textInInput(input);
  const shorter = text === null ? [input.slice(1)] : [text, `'${text}`];
  const gives = (typed: string): string | undefined =>
    enteredInput(typed, own, { year: 2000, typed: true })?.input;
  return shorter.find((typed) => gives(typed) === input) ?? input;
}
