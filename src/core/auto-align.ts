// SPDX-License-Identifier: MIT
/**
 * Where a cell's text sits when the cell sets no alignment of its own (the
 * design system's grid conventions): numbers and dates on the right, so the
 * digits of a column line up and compare at a glance; TRUE/FALSE and error
 * values in the middle; any other text on the left.
 *
 * It is display only. The file is never changed, a CSV keeps every byte,
 * and an alignment the person sets (Format > Align) always wins.
 *
 * "A number" is what the rest of the app already counts as one (the status
 * bar's sum, sorting, filters and formulas: `literalToValue`), so a value on
 * the right is a value the app will add up. A formula's result counts by its
 * type. Dates are also text the app recognizes as a date: `2026-12-08`,
 * `2026/12/08`, `2026年12月8日`, optionally followed by a time of day.
 */
import { literalToValue, type FormulaValue } from './formula/value';
import type { HorizontalAlign } from './workbook/cell-style';

/** `2026-12-08` or `2026/12/08` (one separator), optionally with a time: ` 10:30`, `T10:30:15.5Z`, `T10:30+09:00`. */
const DATE_WITH_SEPARATOR =
  /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:[ T]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
/** `2026年12月8日`, optionally with a time: ` 10:30`. */
const DATE_IN_KANJI = /^(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s*\d{1,2}:\d{2}(?::\d{2})?)?$/;

/** True when `text` (trimmed) is a calendar date the app recognizes, with or without a time of day. */
function isDateText(text: string): boolean {
  const trimmed = text.trim();
  const separated = DATE_WITH_SEPARATOR.exec(trimmed);
  const kanji = separated ? null : DATE_IN_KANJI.exec(trimmed);
  const parts = separated ? [separated[1], separated[3], separated[4]] : kanji?.slice(1, 4);
  if (!parts) {
    return false;
  }
  const [year, month, day] = parts.map(Number) as [number, number, number];
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** The alignment a value gets when its cell sets none. */
export function autoAlign(value: FormulaValue): HorizontalAlign {
  switch (value.type) {
    case 'number':
      return 'right';
    case 'boolean':
    case 'error':
      return 'center';
    case 'string':
      return isDateText(value.value) ? 'right' : 'left';
    default:
      return 'left';
  }
}

/** The alignment a cell's typed text gets when it sets none (a CSV field, or a literal input). */
export function autoAlignText(text: string): HorizontalAlign {
  return autoAlign(literalToValue(text));
}
