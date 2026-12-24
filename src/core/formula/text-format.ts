// SPDX-License-Identifier: MIT
/**
 * The format-code renderer behind `TEXT()` and a cell's date display format.
 *
 * Excel's custom number-format grammar is large: color codes, multi-section
 * conditional formats separated by `;`, fractions, scientific notation, a
 * text placeholder (`@`), and locale-specific calendars. This module renders
 * a **documented, Excel-compatible subset** of that grammar rather than a
 * second full format engine:
 *
 * - Numeric: `0` and `#,##0`, each with an optional `.` followed by one or
 *   more `0`s for a fixed decimal count, and an optional trailing `%`
 *   (`0`, `0.00`, `#,##0`, `#,##0.00`, `0%`, `0.00%`, `#,##0.00%`, ...).
 *   `#,##0` groups the integer part with thousands separators; `0` does not.
 *   Several `0`s in the integer part pad it with zeros (`000` shows 7 as
 *   `007`).
 * - Date: `yyyy`, `yy`, `m`/`mm` (`mmm`/`mmmm`: the English month name),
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
 *   as their lowercase form), matching Excel's own format-code grammar; the
 *   rendered output always uses this module's own casing regardless of the
 *   case used in the format string.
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
import { type DateParts, isValidSerial, serialToParts, weekdayOf } from './date';

const NUMERIC_FORMAT = /^(#,##0|0{1,30})(\.0+)?(%)?$/;

/** One piece of a date or time code: a duration, AM/PM, a field, quoted or escaped text, or a separator. */
const DATE_TOKENS =
  /\[(?:h{1,2}|m{1,2}|s{1,2})\]|am\/pm|a\/p|yyyy|yy|m{1,4}|d{1,4}|a{3,4}|g{1,3}|e{1,2}|h{1,2}|s{1,2}|"[^"]*"|\\[^]|[-/.:, 年月日時分秒()（）]/gi;

/**
 * Weekday names for `dddd` (full) and `ddd` (abbreviated), indexed `0`
 * (Sunday) … `6` (Saturday) — matching {@link weekdayOf}. Hardcoded here
 * rather than drawn from `src/locales/`: those catalogs belong to the
 * application's UI chrome (`src/app/i18n.ts`), a layer `src/core/` never
 * imports from, and are keyed to the *live* UI language rather than this
 * workbook-stored setting.
 */
const WEEKDAY_NAMES: Record<DisplayLanguageId, { long: readonly string[]; short: readonly string[] }> = {
  en: {
    long: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    short: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  },
  ja: {
    long: ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'],
    short: ['日', '月', '火', '水', '木', '金', '土'],
  },
};

export const MONTH_NAMES: readonly string[] = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The Japanese eras a serial can fall in, newest first, each with its first day as `yyyymmdd`. */
export const ERAS: ReadonlyArray<{ from: number; year: number; names: readonly [string, string, string] }> = [
  { from: 20190501, year: 2019, names: ['R', '令', '令和'] },
  { from: 19890108, year: 1989, names: ['H', '平', '平成'] },
  { from: 19261225, year: 1926, names: ['S', '昭', '昭和'] },
  { from: 19120730, year: 1912, names: ['T', '大', '大正'] },
  { from: 18680125, year: 1868, names: ['M', '明', '明治'] },
];

function eraOf(parts: DateParts): (typeof ERAS)[number] {
  const day = parts.year * 10_000 + parts.month * 100 + parts.day;
  return ERAS.find((era) => day >= era.from) ?? ERAS[ERAS.length - 1];
}

export function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function formatNumeric(value: number, format: string): string | null {
  const match = NUMERIC_FORMAT.exec(format);
  if (!match) {
    return null;
  }
  const [, integerPart, decimalPart, percent] = match;
  const grouped = integerPart === '#,##0';
  const decimals = decimalPart ? decimalPart.length - 1 : 0;
  const scaled = percent ? value * 100 : value;
  const fixed = Math.abs(scaled).toFixed(decimals);
  const [whole, frac] = fixed.split('.');
  const wholeOut = grouped ? groupThousands(whole) : whole.padStart(integerPart.length, '0');
  const sign = scaled < 0 ? '-' : '';
  const body = frac === undefined ? wholeOut : `${wholeOut}.${frac}`;
  return `${sign}${body}${percent ? '%' : ''}`;
}

/** What one token of a date code stands for: a field, or text shown as it is. */
interface DatePiece {
  /** The field and how many letters it was written with, or null for text. */
  field: string | null;
  text: string;
}

/** The fields that make an `m` beside them minutes. */
const isHour = (field: string | null): boolean => field !== null && /^\[?h/.test(field);
const isSecond = (field: string | null): boolean => field !== null && /^\[?s/.test(field);

function readPiece(token: string): DatePiece {
  if (token[0] === '"') {
    return { field: null, text: token.slice(1, -1) };
  }
  if (token[0] === '\\') {
    return { field: null, text: token.slice(1) };
  }
  return /^[-/.:, 年月日時分秒()（）]$/.test(token)
    ? { field: null, text: token }
    : { field: token.toLowerCase(), text: token };
}

/** A field's kind (`yyyy` and `yy` differ, `h` and `hh` do not), so no field is used twice. */
function fieldKind(field: string): string {
  if (field === 'am/pm' || field === 'a/p') {
    return 'ampm';
  }
  if (/^\[/.test(field)) {
    return 'elapsed';
  }
  return field === 'yyyy' || field === 'yy' || field.length > 2 ? field : field[0];
}

/** Turn each `m` that means minutes into `n`, by the fields around it. */
function markMinutes(pieces: DatePiece[]): void {
  const fields = pieces.filter((piece) => piece.field !== null);
  fields.forEach((piece, i) => {
    if (
      (piece.field === 'm' || piece.field === 'mm') &&
      (isHour(fields[i - 1]?.field ?? null) || isSecond(fields[i + 1]?.field ?? null))
    ) {
      piece.field = piece.field === 'm' ? 'n' : 'nn';
    }
  });
}

const parsedCodes = new Map<string, DatePiece[] | null>();
/** Codes kept parsed (a column draws one code for all its cells). */
const MAX_PARSED_CODES = 256;

/** A date or time code as its pieces, or null when it is not one this module draws. */
function parseDateCode(format: string): DatePiece[] | null {
  const known = parsedCodes.get(format);
  if (known !== undefined) {
    return known;
  }
  const tokens = format.match(DATE_TOKENS);
  let pieces: DatePiece[] | null = null;
  if (tokens && tokens.join('') === format) {
    pieces = tokens.map(readPiece);
    markMinutes(pieces);
    const kinds = pieces.flatMap((piece) => (piece.field === null ? [] : [fieldKind(piece.field)]));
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

const TIME_FIELD = /^(?:h|n|s|\[|a[m/])/;

/** True when `format` is a date or time code this module draws. */
export function isDateFormatCode(format: string): boolean {
  return parseDateCode(format) !== null;
}

/** Whether a date or time code shows any part of the date, and any part of the time of day. */
export function dateCodeParts(format: string): { date: boolean; time: boolean } {
  const fields = (parseDateCode(format) ?? []).flatMap((piece) => piece.field ?? []);
  return {
    date: fields.some((field) => !TIME_FIELD.test(field)),
    time: fields.some((field) => TIME_FIELD.test(field)),
  };
}

/** What a date code's fields are drawn from. */
interface DateFields {
  /** Whole seconds since serial 0 (a code with a time), and the day they fall on. */
  seconds: number;
  day: number;
  /** The calendar day; null for a code with no date field (a plain time of day). */
  parts: DateParts | null;
  /** Hours run 1–12 (the code has AM/PM). */
  twelve: boolean;
  weekdays: { long: readonly string[]; short: readonly string[] };
}

const pad = (n: number, field: string): string => String(n).padStart(field.length, '0');

function timeText(field: string, at: DateFields): string {
  const hours = Math.floor(at.seconds / 3600) % 24;
  switch (field[0]) {
    case 'h':
      return pad(at.twelve ? hours % 12 || 12 : hours, field);
    case 'n':
      return pad(Math.floor(at.seconds / 60) % 60, field);
    case 's':
      return pad(at.seconds % 60, field);
    case '[': {
      const unit = field[1] === 'h' ? 3600 : field[1] === 'm' ? 60 : 1;
      return pad(Math.floor(at.seconds / unit), field.slice(1, -1));
    }
    default:
      return field === 'a/p' ? (hours < 12 ? 'A' : 'P') : hours < 12 ? 'AM' : 'PM';
  }
}

function dateText(field: string, at: DateFields, parts: DateParts): string {
  switch (field) {
    case 'yyyy':
      return String(parts.year).padStart(4, '0');
    case 'yy':
      return String(parts.year % 100).padStart(2, '0');
    case 'mmmm':
      return MONTH_NAMES[parts.month - 1];
    case 'mmm':
      return MONTH_NAMES[parts.month - 1].slice(0, 3);
    case 'mm':
    case 'm':
      return pad(parts.month, field);
    case 'dddd':
      return at.weekdays.long[weekdayOf(at.day)!];
    case 'ddd':
      return at.weekdays.short[weekdayOf(at.day)!];
    case 'aaaa':
      return WEEKDAY_NAMES.ja.long[weekdayOf(at.day)!];
    case 'aaa':
      return WEEKDAY_NAMES.ja.short[weekdayOf(at.day)!];
    case 'dd':
    case 'd':
      return pad(parts.day, field);
    case 'ee':
    case 'e':
      return pad(parts.year - eraOf(parts).year + 1, field);
    default: // g, gg, ggg
      return eraOf(parts).names[(field.length - 1) as 0 | 1 | 2];
  }
}

/**
 * Render a date serial with a date or time format code alone (the date half
 * of the grammar above), or null when `format` is not such a code — a numeric
 * code such as `0.00` included — or `serial` is not a representable date. A
 * cell's date display format (`cell-number-format.ts`) draws through this, so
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
  if (!pieces || !isValidSerial(serial)) {
    return null;
  }
  const hasTime = pieces.some((piece) => piece.field !== null && TIME_FIELD.test(piece.field));
  const seconds = Math.round(serial * 86_400);
  const day = hasTime ? Math.floor(seconds / 86_400) : Math.floor(serial);
  const at: DateFields = {
    seconds,
    day,
    parts: serialToParts(day),
    twelve: pieces.some((piece) => piece.field === 'am/pm' || piece.field === 'a/p'),
    weekdays: WEEKDAY_NAMES[language],
  };
  const { parts } = at;
  if (!parts) {
    return null; // the last second of 9999-12-31 rounded up past the range
  }
  return pieces
    .map(({ field, text }) =>
      field === null ? text : TIME_FIELD.test(field) ? timeText(field, at) : dateText(field, at, parts),
    )
    .join('');
}

/**
 * Render `value` (a plain number or a date serial — the two share one scale;
 * see `formula-date.ts`) according to `format`. Returns `null` when `format`
 * falls outside the supported grammar, or when it is a date format and
 * `value` is not a representable date serial. `language` selects the weekday
 * name for `dddd`/`ddd` (defaults to English); it is ignored by every other
 * token.
 */
export function formatValueAsText(
  value: number,
  format: string,
  language: DisplayLanguageId = DEFAULT_DISPLAY_LANGUAGE,
): string | null {
  const numeric = formatNumeric(value, format);
  return numeric !== null ? numeric : formatSerialAsDate(value, format, language);
}
