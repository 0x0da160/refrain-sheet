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
 * type. Dates are also text the app recognizes as a date (`date-text.ts`):
 * `2026-12-08`, `2026/12/08`, `2026年12月8日`, optionally followed by a time of day.
 */
import { parseDateText } from './date-text';
import { literalToValue, type FormulaValue } from './formula/value';
import type { HorizontalAlign } from './workbook/cell/style';

/** The alignment a value gets when its cell sets none. */
export function autoAlign(value: FormulaValue): HorizontalAlign {
  switch (value.type) {
    case 'number':
      return 'right';
    case 'boolean':
    case 'error':
      return 'center';
    case 'string':
      return parseDateText(value.value) ? 'right' : 'left';
    default:
      return 'left';
  }
}

/** The alignment a cell's typed text gets when it sets none (a CSV field, or a literal input). */
export function autoAlignText(text: string): HorizontalAlign {
  return autoAlign(literalToValue(text));
}

/** What a typed text is as far as its side goes: a number, a date, or anything else. */
export type AlignedKind = 'number' | 'date' | 'text';

export function alignedKind(text: string): AlignedKind {
  const value = literalToValue(text);
  return value.type === 'number'
    ? 'number'
    : value.type === 'string' && parseDateText(value.value)
      ? 'date'
      : 'text';
}
