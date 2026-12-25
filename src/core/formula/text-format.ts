// SPDX-License-Identifier: MIT
/**
 * The format-code renderer behind `TEXT()` and a cell's display format.
 *
 * Most codes in use are one of two plain kinds, which this module draws
 * itself:
 *
 * - Numeric: `0` and `#,##0`, each with an optional `.` followed by one or
 *   more `0`s for a fixed decimal count, and an optional trailing `%`
 *   (`0`, `0.00`, `#,##0`, `#,##0.00`, `0%`, `0.00%`, `#,##0.00%`, ...).
 *   `#,##0` groups the integer part with thousands separators; `0` does not.
 *   Several `0`s in the integer part pad it with zeros (`000` shows 7 as
 *   `007`).
 * - Date (the codes a `numberFormat.dateFormat` can hold): `yyyy`, `yy`,
 *   `m`/`mm` (`mmm`/`mmmm`: the English month name),
 *   `d`/`dd`, `ddd`/`dddd` (weekday), `aaa`/`aaaa` (the Japanese weekday,
 *   `土`/`土曜日`), and the Japanese era: `g`/`gg`/`ggg` (`R`/`令`/`令和`)
 *   with `e`/`ee` for the year in it.
 * - Time: `h`/`hh`, `m`/`mm` (minutes when it follows an hour or comes before
 *   seconds), `s`/`ss`, `AM/PM` or `A/P` (which makes the hours run 1–12),
 *   and one of `[h]`, `[m]`, `[s]` for a duration that does not start again
 *   at 24 hours (60 minutes, 60 seconds).
 * - Between them: any of `-`, `/`, `.`, `:`, `,`, a space, the characters
 *   `年月日時分秒()（）`, text in double quotes, and a character after `\`.
 *   Each field is usable at most once (for example `yyyy-mm-dd`,
 *   `yyyy/m/d h:mm`, `yyyy"年"m"月"d"日"`, `dd.mm.yyyy`, `dddd`).
 *   Matching is case-insensitive (`"YYYY-MM-DD"` and `"DDDD"` work the same
 *   as their lowercase form); the rendered output always uses this module's
 *   own casing regardless of the case used in the format string.
 *
 * Every other code goes to `format-draw.ts`: sections separated by `;`,
 * conditions, `#` and `?`, fractions, scientific notation, text around the
 * number, a field used twice, and the names of other languages. The grammar
 * is in the header of `format-code.ts`.
 *
 * `dddd`/`ddd` render the weekday name in `language` — see
 * `display-language.ts`. That is a workbook-stored setting, not the live UI
 * language, so the same formula renders identical text wherever the workbook
 * is opened.
 *
 * A `format_text` outside this grammar is not an error to recover from — it
 * is reported to the caller as unsupported (`null`), which `TEXT()` turns
 * into `#VALUE!`.
 */

import { DEFAULT_DISPLAY_LANGUAGE, type DisplayLanguageId } from '../workbook/display-language';
import { type CodePart, markTimes } from './format-code';
import { type CodeParts, drawDate, partsShown } from './format-date';
import { drawWithCode, fixedDigits, groupThousands } from './format-draw';
import { plainNames } from './format-names';

export { ERAS, MONTH_NAMES } from './format-names';

const NUMERIC_FORMAT = /^(#,##0|0{1,30})(\.0+)?(%)?$/;

/** One piece of a date or time code: a duration, AM/PM, a field, quoted or escaped text, or a separator. */
const DATE_TOKENS =
  /\[(?:h{1,2}|m{1,2}|s{1,2})\]|am\/pm|a\/p|yyyy|yy|m{1,4}|d{1,4}|a{3,4}|g{1,3}|e{1,2}|h{1,2}|s{1,2}|"[^"]*"|\\[^]|[-/.:, 年月日時分秒()（）]/gi;

/** Codes kept parsed (a column draws one code for all its cells). */
const MAX_PARSED_CODES = 256;

/** A numeric code: its fewest digits before the point, and how many after it. */
interface NumericCode {
  grouped: boolean;
  whole: number;
  decimals: number;
  percent: boolean;
}

const numericCodes = new Map<string, NumericCode | null>();

function numericCode(format: string): NumericCode | null {
  let code = numericCodes.get(format);
  if (code === undefined) {
    const match = NUMERIC_FORMAT.exec(format);
    code = match && {
      grouped: match[1] === '#,##0',
      whole: match[1] === '#,##0' ? 1 : match[1].length,
      decimals: match[2] ? match[2].length - 1 : 0,
      percent: match[3] !== undefined,
    };
    if (numericCodes.size >= MAX_PARSED_CODES) {
      numericCodes.clear();
    }
    numericCodes.set(format, code);
  }
  return code;
}

function formatNumeric(value: number, format: string): string | null {
  const code = numericCode(format);
  if (!code) {
    return null;
  }
  const { grouped, percent } = code;
  const { whole, decimals: frac } = fixedDigits(Math.abs(value), code.decimals, percent ? 2 : 0);
  const wholeOut = grouped ? groupThousands(whole) : whole.padStart(code.whole, '0');
  const sign = value < 0 ? '-' : '';
  const body = frac === '' ? wholeOut : `${wholeOut}.${frac}`;
  return `${sign}${body}${percent ? '%' : ''}`;
}

function readPiece(token: string): CodePart {
  if (token[0] === '"') {
    return { kind: 'text', text: token.slice(1, -1) };
  }
  if (token[0] === '\\') {
    return { kind: 'text', text: token.slice(1) };
  }
  return /^[-/.:, 年月日時分秒()（）]$/.test(token)
    ? { kind: 'text', text: token }
    : { kind: 'date', field: /^a\/p$/i.test(token) ? token : token.toLowerCase() };
}

const fieldsOf = (parts: readonly CodePart[]): string[] =>
  parts.flatMap((part) => (part.kind === 'date' ? [part.field] : []));

/** A field's kind (`yyyy` and `yy` differ, `h` and `hh` do not), so no field is used twice. */
function fieldKind(field: string): string {
  if (/^a(?:m\/pm|\/p)$/i.test(field)) {
    return 'ampm';
  }
  if (/^\[/.test(field)) {
    return 'elapsed';
  }
  return field === 'yyyy' || field === 'yy' || field.length > 2 ? field : field[0];
}

const parsedCodes = new Map<string, CodePart[] | null>();

/** A date or time code as its pieces, or null when it is not one this module draws. */
function parseDateCode(format: string): CodePart[] | null {
  const known = parsedCodes.get(format);
  if (known !== undefined) {
    return known;
  }
  const tokens = format.match(DATE_TOKENS);
  let pieces: CodePart[] | null = null;
  if (tokens && tokens.join('') === format) {
    pieces = tokens.map(readPiece);
    markTimes(pieces);
    const kinds = fieldsOf(pieces).map(fieldKind);
    if (kinds.length === 0 || new Set(kinds).size !== kinds.length) {
      pieces = null;
    }
  }
  if (parsedCodes.size >= MAX_PARSED_CODES) {
    parsedCodes.clear();
  }
  parsedCodes.set(format, pieces);
  return pieces;
}

/** True when `format` is a date or time code this module draws. */
export function isDateFormatCode(format: string): boolean {
  return parseDateCode(format) !== null;
}

/** Whether a date or time code shows any part of the date, and any part of the time of day. */
export const dateCodeParts = (format: string): CodeParts => partsShown(fieldsOf(parseDateCode(format) ?? []));

/**
 * Render a date serial with a date or time format code alone (the date half
 * of the grammar above), or null when `format` is not such a code — a numeric
 * code such as `0.00` included — or `serial` is not a representable date. A
 * cell's date display format (`src/core/workbook/cell/number-format.ts`) draws through this, so
 * it reads exactly the codes `TEXT()` does.
 *
 * A code that shows a time of day draws the serial rounded to the nearest
 * second, so an accumulated floating-point error cannot show 11:59 for noon.
 */
export function formatSerialAsDate(
  serial: number,
  format: string,
  language: DisplayLanguageId = DEFAULT_DISPLAY_LANGUAGE,
): string | null {
  const pieces = parseDateCode(format);
  const drawn = pieces && drawDate(pieces, serial, { names: plainNames(language) });
  return drawn && drawn.text;
}

/**
 * Render `value` (a text, or a plain number or a date serial — the two share
 * one scale; see `date.ts`) according to `format`. Returns `null` when `format`
 * falls outside the supported grammar, or when it is a date format and
 * `value` is not a representable date serial. `language` selects the weekday
 * name for `dddd`/`ddd` (defaults to English); it is ignored by every other
 * token.
 */
export function formatValueAsText(
  value: number | string,
  format: string,
  language: DisplayLanguageId = DEFAULT_DISPLAY_LANGUAGE,
): string | null {
  if (typeof value === 'string') {
    return drawWithCode(value, format, language)?.text ?? null;
  }
  return (
    formatNumeric(value, format) ??
    formatSerialAsDate(value, format, language) ??
    drawWithCode(value, format, language)?.text ??
    null
  );
}
