// SPDX-License-Identifier: MIT
/**
 * Renders a cell's display for the `numberFormat` a `CellStyle` may carry
 * (Format > Number Format…, see `style.ts`), with the format codes
 * `TEXT()` draws (`text-format.ts`), so the cell and `TEXT()` agree.
 *
 * A format's `code` decides alone, when this release can read it: it may
 * also give the text a color or a filler ({@link drawnByCode}), and change
 * how text shows (`@"様"`). Its plain month and weekday names are English,
 * as in the files it comes from; `[$-411]` and the like ask for others.
 *
 * A number format with a `dateFormat` shows the value as a date. It draws a
 * number as a date serial. What is typed into a cell stays the text it is
 * (`2026/12/08`, `10:30`), since that is how most dates arrive in a CSV, but
 * under a date format that text **is** the date it names ({@link typedValue}):
 * formulas get its serial, and the cell shows it as the format says. This is
 * the one way a format changes what formulas read. A formula's text result is
 * no date for other formulas; a date format redraws it when it is a date with
 * no time of day (see `date-text.ts`).
 */
import type { NumberFormat } from './style';
import { DEFAULT_DISPLAY_LANGUAGE, type DisplayLanguageId } from '../display-language';
import { parseDateOnlyText } from '../../date-text';
import { MAX_SERIAL, partsToSerial } from '../../formula/date';
import { readFormatCode } from '../../formula/format-code';
import type { CodeParts } from '../../formula/format-date';
import { codeParts, type DrawnValue, drawWithCode } from '../../formula/format-draw';
import { isFormula } from '../../formula/refs';
import { readMoment } from '../../formula/text-number';
import { dateCodeParts, formatSerialAsDate, formatValueAsText } from '../../formula/text-format';
import { exactText, formatValue, literalToValue, numberToText, type FormulaValue } from '../../formula/value';

/**
 * The date codes Format > Number Format… offers, in its order. A file may
 * carry any other code `TEXT()` reads (a hand-edited one, say); these are
 * only the choices the dialog lists.
 */
export const DATE_FORMAT_PRESETS: readonly string[] = [
  'yyyy/mm/dd',
  'yyyy-mm-dd',
  'yyyy/mm/dd ddd',
  'yy/mm/dd',
  'mm/dd/yyyy',
  'yyyy-mm',
  'mm/dd',
  'dddd',
];

const baseCodes = new WeakMap<NumberFormat, string>();

/** The `TEXT()` code for `format`'s decimals/thousands, without a currency symbol. */
function baseFormatCode(format: NumberFormat): string {
  let code = baseCodes.get(format);
  if (code === undefined) {
    code = writeBaseCode(format);
    baseCodes.set(format, code);
  }
  return code;
}

function writeBaseCode(format: NumberFormat): string {
  const integerPart = format.thousands ? '#,##0' : '0';
  const decimalPart = format.decimals > 0 ? `.${'0'.repeat(format.decimals)}` : '';
  const percentSuffix = format.kind === 'percent' ? '%' : '';
  return `${integerPart}${decimalPart}${percentSuffix}`;
}

/** Insert `symbol` right after a leading minus sign, e.g. `-1,234.56` -> `-$1,234.56`. */
function withCurrencySymbol(rendered: string, symbol: string): string {
  return rendered.startsWith('-') ? `-${symbol}${rendered.slice(1)}` : `${symbol}${rendered}`;
}

/** The date code `format` shows its values with, or undefined when it shows numbers. */
function dateCode(format: NumberFormat): string | undefined {
  return format.kind === 'number' ? format.dateFormat : undefined;
}

/** Whether `format` may show text otherwise than it is written, or a number as something else than one. */
export const redraws = (format: NumberFormat | undefined): boolean =>
  format !== undefined && (format.code !== undefined || format.dateFormat !== undefined);

/**
 * What the format's `code` makes of a value: its text, color and filler.
 * Null without a code, when this release cannot read it, or when it cannot
 * draw the value (a date before 1900, say): the rest of the format then shows it.
 */
export function drawnByCode(value: FormulaValue, format: NumberFormat | undefined): DrawnValue | null {
  const code = format?.code;
  if (code === undefined || (value.type !== 'number' && value.type !== 'string')) {
    return null;
  }
  const serial = value.type === 'string' ? redrawnDate(value.value, format) : null;
  return drawWithCode(serial ?? value.value, code, 'en');
}

/** The color of a cell's text, `''` for the sheet's own: what a rule says, then the number format, then the cell. */
export const shownTextColor = (
  drawn: DrawnValue | null,
  style: { ruleTextColor?: string; textColor?: string } | null,
): string => style?.ruleTextColor ?? drawn?.color ?? style?.textColor ?? '';

/**
 * Render `value` per `format`. Every simple code this module builds from a
 * `NumberFormat` is inside `formatValueAsText`'s supported numeric grammar,
 * so the `null` (unsupported format) case never actually happens here; the
 * plain shortest-round-trip fallback exists only to keep this function total
 * without an internal assertion.
 *
 * A `code` draws it first. With a `dateFormat`, `value` is a date serial drawn in that code, the
 * weekday names in `language` (the workbook's, as `TEXT()` uses). A value
 * that is not a representable date, or a code this release cannot draw,
 * shows the number instead, as a release that predates dates would.
 */
export function formatCellNumber(
  value: number,
  format: NumberFormat,
  language: DisplayLanguageId = DEFAULT_DISPLAY_LANGUAGE,
): string {
  if (format.code !== undefined) {
    const drawn = drawWithCode(value, format.code, 'en');
    if (drawn) {
      return drawn.text;
    }
  }
  const code = dateCode(format);
  if (code !== undefined) {
    const date = formatSerialAsDate(value, code, language);
    if (date !== null) {
      return date;
    }
  }
  const rendered = formatValueAsText(value, baseFormatCode(format));
  if (rendered === null) {
    return numberToText(value);
  }
  return format.kind === 'currency' ? withCurrencySymbol(rendered, format.currencySymbol ?? '$') : rendered;
}

/**
 * Whether `format` is to show `value` as a date or a time and there is none:
 * a day before the first or after 9999-12-31. A sheet draws `#`s for it.
 */
export function isNoDate(value: number, format: NumberFormat | undefined): boolean {
  if (value >= 0 && value < MAX_SERIAL + 1) {
    return false;
  }
  const { date, time } = shownParts(format);
  return (date || time) && (format?.code === undefined || drawWithCode(value, format.code, 'en') === null);
}

/**
 * The date serial of text that is a date alone (`2026/12/08`,
 * `2026年12月8日`), or null for any other text, a date with a time of day
 * included — the text a date format redraws.
 */
export function dateTextSerial(text: string): number | null {
  const parts = parseDateOnlyText(text);
  return parts ? partsToSerial(parts.year, parts.month, parts.day) : null;
}

const NO_PARTS: CodeParts = { date: false, year: false, time: false };
/** What {@link shownParts} found out; a column's cells share their format, and formulas read them all. */
const partsOf = new WeakMap<NumberFormat, CodeParts>();

/** Whether `format` shows a part of the date, the year, and a part of the time of day; none for a format of numbers. */
export function shownParts(format: NumberFormat | undefined): CodeParts {
  if (!format) {
    return NO_PARTS;
  }
  let parts = partsOf.get(format);
  if (!parts) {
    const { code } = format;
    const simple = dateCode(format);
    parts =
      code !== undefined && readFormatCode(code)
        ? codeParts(code)
        : simple === undefined
          ? NO_PARTS
          : dateCodeParts(simple);
    partsOf.set(format, parts);
  }
  return parts;
}

/**
 * The serial of text `format` redraws as a date: a date alone, under a
 * format that shows the day. Null when the text keeps its own spelling.
 */
export function redrawnDate(text: string, format: NumberFormat | undefined): number | null {
  // A format for the time of day alone would hide the date the text names.
  return shownParts(format).date ? dateTextSerial(text) : null;
}

/** The longest text that can name a date and a time, and a digit, which every one of them has. */
const MAX_MOMENT_LENGTH = 64;
const DIGIT = /[\d０-９]/;

/**
 * The serial that typed text stands for in a cell with `format`, or null when
 * it is text there. The format has to show the date the text names, or the
 * time of day of a date with one; and a time alone is no date, so a format
 * that shows the day leaves it the text it is.
 */
function typedSerial(text: string, format: NumberFormat | undefined): number | null {
  const shows = shownParts(format);
  if (!shows.date && !shows.time) {
    return null;
  }
  const moment = readMoment(text);
  if (!moment) {
    return null;
  }
  const { day, time } = moment;
  const shown = day === null ? !shows.date : shows.date || time !== null;
  return shown ? (day ?? 0) + (time ?? 0) : null;
}

/**
 * The serial a file whose own format is one of dates holds for typed text:
 * what formulas read here, or the date alone that `format` would not show.
 */
export function serialInFile(text: string, format: NumberFormat | undefined): number | null {
  return typedSerial(text, format) ?? dateTextSerial(text);
}

/** What a cell with `format` holds when `input`, which is no formula, is typed into it. */
export function typedValue(input: string, format: () => NumberFormat | undefined): FormulaValue {
  const value = literalToValue(input);
  if (value.type !== 'string' || input.length > MAX_MOMENT_LENGTH || !DIGIT.test(input)) {
    return value;
  }
  const serial = typedSerial(input, format());
  return serial === null ? value : { type: 'number', value: serial, written: input };
}

/** Whether formulas read a cell that holds `input` otherwise after its format changed. */
export function readsOtherwise(
  input: string,
  before: NumberFormat | undefined,
  after: NumberFormat | undefined,
): boolean {
  const [was, now] = [shownParts(before), shownParts(after)];
  return (
    (was.date !== now.date || was.time !== now.time) &&
    !isFormula(input) &&
    typedValue(input, () => before).type !== typedValue(input, () => after).type
  );
}

/**
 * Render a text value per `format`: a date alone redrawn as the format shows
 * dates, or the text as the format's `code` shows it (`@"様"`). Null when the
 * text keeps its own spelling.
 */
export function formatCellText(
  text: string,
  format: NumberFormat,
  language: DisplayLanguageId = DEFAULT_DISPLAY_LANGUAGE,
): string | null {
  const drawn = drawnByCode({ type: 'string', value: text }, format);
  if (drawn) {
    return drawn.text === text ? null : drawn.text;
  }
  const serial = redrawnDate(text, format);
  const code = dateCode(format);
  return serial === null || code === undefined ? null : formatSerialAsDate(serial, code, language);
}

/**
 * A computed value as a cell shows it under `format` (none: as
 * `formatValue` always has): a number through {@link formatCellNumber}, a
 * date written as text through {@link formatCellText}, anything else as is.
 */
export function formatCellValue(
  value: FormulaValue,
  format: NumberFormat | undefined,
  language: DisplayLanguageId = DEFAULT_DISPLAY_LANGUAGE,
): string {
  if (format && value.type === 'number') {
    return formatCellNumber(value.value, format, language);
  }
  if (format && value.type === 'string') {
    return formatCellText(value.value, format, language) ?? value.value;
  }
  return formatValue(value);
}

/** Whether `format` shows numbers as dates or times. */
export const showsDates = (format: NumberFormat | undefined): boolean =>
  format?.code !== undefined && readFormatCode(format.code)
    ? readFormatCode(format.code)?.numbers[0]?.kind === 'date'
    : format?.dateFormat !== undefined;

/**
 * A cell as text to add up or query by: a number without the digits' looks
 * its format gives it (`1980`, not `1,980円`), anything else, a date
 * included, as it is shown.
 */
export function valueText(
  value: FormulaValue,
  format: NumberFormat | undefined,
  language: DisplayLanguageId = DEFAULT_DISPLAY_LANGUAGE,
): string {
  return value.type === 'number' && !showsDates(format)
    ? exactText(value)
    : formatCellValue(value, format, language);
}

/**
 * A cell as text to sort by: a number however it is shown, dates included
 * (a formula's text counts as one where the format redraws it), or the text
 * itself.
 */
export function sortText(value: FormulaValue, format: NumberFormat | undefined): string {
  const number =
    value.type === 'number' ? value.value : value.type === 'string' ? redrawnDate(value.value, format) : null;
  return number === null ? exactText(value) : String(number);
}
