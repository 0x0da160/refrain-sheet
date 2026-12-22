// SPDX-License-Identifier: MIT
/**
 * Renders a cell's numeric display for the `numberFormat` a `CellStyle` may
 * carry (Format > Number Format…, see `cell-style.ts`). Built on top of the
 * Excel-compatible numeric grammar `formula-text-format.ts` already
 * implements for `TEXT()` — reused for the `number`/`percent` cases rather
 * than duplicated. Currency is composed on top of that rendering instead of
 * being added to the shared grammar, so `TEXT()`'s documented, tested subset
 * is untouched (a literal `"$0.00"` format code stays unsupported there —
 * see `tests/core/formula-functions.test.ts`).
 *
 * A number format with a `dateFormat` shows the value as a date, drawn with
 * `TEXT()`'s date codes (`yyyy/mm/dd`), so the cell and `TEXT()` agree. It
 * draws a number as a date serial, and also text the app already reads as a
 * date with no time of day (`2026/12/08`, `2026年12月8日`; see
 * `date-text.ts`), since that is how most dates arrive in a CSV. The value
 * itself never changes.
 */
import type { NumberFormat } from './cell-style';
import { DEFAULT_DISPLAY_LANGUAGE, type DisplayLanguageId } from './display-language';
import { parseDateOnlyText } from '../date-text';
import { partsToSerial } from '../formula/date';
import { dateCodeParts, formatSerialAsDate, formatValueAsText } from '../formula/text-format';
import { formatValue, numberToText, type FormulaValue } from '../formula/value';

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

/** The `formula-text-format.ts` code for `format`'s decimals/thousands, without a currency symbol. */
function baseFormatCode(format: NumberFormat): string {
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

/**
 * Render `value` per `format`. Every code this module builds from a
 * `NumberFormat` is inside `formatValueAsText`'s supported numeric grammar,
 * so the `null` (unsupported format) case never actually happens here; the
 * plain shortest-round-trip fallback exists only to keep this function total
 * without an internal assertion.
 *
 * With a `dateFormat`, `value` is a date serial drawn in that code, the
 * weekday names in `language` (the workbook's, as `TEXT()` uses). A value
 * that is not a representable date, or a code this release cannot draw,
 * shows the number instead, as a release that predates dates would.
 */
export function formatCellNumber(
  value: number,
  format: NumberFormat,
  language: DisplayLanguageId = DEFAULT_DISPLAY_LANGUAGE,
): string {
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
 * The date serial of text that is a date alone (`2026/12/08`,
 * `2026年12月8日`), or null for any other text, a date with a time of day
 * included — the text a date format redraws.
 */
export function dateTextSerial(text: string): number | null {
  const parts = parseDateOnlyText(text);
  return parts ? partsToSerial(parts.year, parts.month, parts.day) : null;
}

/**
 * Render a text value per `format`: a date alone redrawn in the format's
 * date code, or null when the text keeps its own spelling (any other text,
 * or a format without a `dateFormat`).
 */
export function formatCellText(
  text: string,
  format: NumberFormat,
  language: DisplayLanguageId = DEFAULT_DISPLAY_LANGUAGE,
): string | null {
  const code = dateCode(format);
  // A code for the time of day alone would hide the date the text names.
  const serial = code === undefined || !dateCodeParts(code).date ? null : dateTextSerial(text);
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
