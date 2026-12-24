// SPDX-License-Identifier: MIT
/**
 * The type of what a cell holds, as formulas read it: a number, a date, a
 * time, a text, a truth value or an error. A date is a number in a format
 * that shows the day, so the type follows both the value and the format.
 *
 * And texts that look like a number or a date (`1,234` and `2026/12/24` from
 * a CSV file, `="35"`): formulas pass over them, and nothing but the side
 * they stand on tells them from the real ones.
 */
import { numberFromText, plainText, readMoment } from '../../formula/text-number';
import type { FormulaValue } from '../../formula/value';
import { shownParts } from './number-format';
import type { NumberFormat } from './style';
import { numberOfText, textInInput } from '../entered-input';
import type { RsfDocument } from '../../rsf/document';

/** The types, in the order the key of the colors lists them. */
export const CELL_TYPES = ['number', 'date', 'time', 'text', 'boolean', 'error'] as const;
export type CellType = (typeof CELL_TYPES)[number];

/** Digits that a number would not keep: zeros in front, or more of them than a cell shows. */
const ONLY_AS_TEXT = /^[-+]?0\d|\d{16}/;
/** An item of a list, as typed: `(1)`. */
const LIST_NUMBER = /^\(\d+\)$/;

/** The type of `value` in a cell with `format`; null for nothing, and for an empty text. */
function typeOf(value: FormulaValue, format: NumberFormat | undefined): CellType | null {
  switch (value.type) {
    case 'number': {
      const { date, time } = shownParts(format);
      return date ? 'date' : time ? 'time' : 'number';
    }
    case 'string':
      return value.value === '' ? null : 'text';
    case 'empty':
      return null;
    default:
      return value.type;
  }
}

/** The type of what the cell at `row`, `col` of the active worksheet holds or works out; null for an empty one. */
export const cellTypeAt = (doc: RsfDocument, row: number, col: number): CellType | null =>
  typeOf(doc.evaluateCell(row, col), doc.getStyle(row, col)?.numberFormat);

/**
 * What the text in the cell at `row`, `col` would be if it were not a text,
 * or null when it is best left one: any other text, a code that a number
 * would change (`00123`), the result of a formula, and the text of a cell
 * whose format says that it is one (`@`).
 */
export function lookalikeAt(doc: RsfDocument, row: number, col: number): 'number' | 'date' | 'time' | null {
  const value = doc.evaluateCell(row, col);
  if (value.type !== 'string' || !/\d|[０-９]/.test(value.value)) {
    return null;
  }
  const text = textInInput(doc.getValue(row, col));
  const format = doc.getStyle(row, col)?.numberFormat;
  if (text === null || format?.code === '@') {
    return null;
  }
  const plain = plainText(text);
  const made = ONLY_AS_TEXT.test(plain) || LIST_NUMBER.test(plain) ? null : numberOfText(text, format, 2000);
  if (!made) {
    return null;
  }
  if (made.numberFormat?.dateFormat !== undefined) {
    return shownParts(made.numberFormat).date ? 'date' : 'time';
  }
  // A cell that shows a day or a time already needs no other format.
  const moment = numberFromText(plain) === null ? readMoment(plain) : null;
  return moment ? (moment.day === null ? 'time' : 'date') : 'number';
}
