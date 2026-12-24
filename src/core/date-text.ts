// SPDX-License-Identifier: MIT
/**
 * Calendar dates written as text: `2026-12-08`, `2026/12/08` (one separator,
 * month and day with or without a leading zero), or `2026年12月8日`, each
 * optionally followed by a time of day. This is the one rule the app uses to
 * recognize a date in a cell: the grid puts such text on the right
 * (`auto-align.ts`), and a pivot table can group it by year, quarter, month
 * or day (`src/core/pivot/index.ts`). A day that does not exist (`2026-02-30`) is not a date.
 */

/** `2026-12-08` or `2026/12/08` (one separator), optionally with a time: ` 10:30`, `T10:30:15.5Z`, `T10:30+09:00`. */
const DATE_WITH_SEPARATOR =
  /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
/** `2026年12月8日`, optionally with a time: ` 10:30`. */
const DATE_IN_KANJI = /^(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s*\d{1,2}:\d{2}(?::\d{2})?)?$/;
/** Either of the above with no time of day. */
const DATE_ALONE = /^\d{4}(?:([-/])\d{1,2}\1\d{1,2}|年\d{1,2}月\d{1,2}日)$/;

/** A calendar date: the year, the month (1-12), and the day of the month. */
export interface DateParts {
  year: number;
  month: number;
  day: number;
}

/** The date `text` (trimmed) names, or null when it is not a date the app recognizes. */
export function parseDateText(text: string): DateParts | null {
  const trimmed = text.trim();
  // Every recognized date starts with a four-digit year, so most other text is turned away here, cheaply.
  if (trimmed.length < 8) {
    return null;
  }
  const first = trimmed.charCodeAt(0);
  if (first < 48 || first > 57) {
    return null;
  }
  const separated = DATE_WITH_SEPARATOR.exec(trimmed);
  const kanji = separated ? null : DATE_IN_KANJI.exec(trimmed);
  const parts = separated ? [separated[1], separated[3], separated[4]] : kanji?.slice(1, 4);
  if (!parts) {
    return null;
  }
  const [year, month, day] = parts.map(Number) as [number, number, number];
  const valid =
    month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
  return valid ? { year, month, day } : null;
}

/**
 * The date `text` (trimmed) names when it is a date alone, with no time of
 * day, or null. A cell's date display format redraws only such text
 * (`src/core/workbook/cell/number-format.ts`), so a time written after the date is never hidden.
 */
export function parseDateOnlyText(text: string): DateParts | null {
  const trimmed = text.trim();
  return DATE_ALONE.test(trimmed) ? parseDateText(trimmed) : null;
}
