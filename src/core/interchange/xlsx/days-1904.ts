// SPDX-License-Identifier: MIT
/**
 * Files that count their days from 1904, as older versions for the Mac made
 * them. The app counts from 1900, so a number that stands for a day is 1,462
 * more here than in such a file. The format of its cell tells which ones do: it
 * shows the day. A time of day and a duration are the same number in both.
 */
import { MAX_SERIAL } from '../../formula/date';
import { shownParts } from '../../workbook/cell/number-format';
import type { NumberFormat } from '../../workbook/cell/style';
import { momentOperand, type Operand } from '../../workbook/rules/operand';
import type { Worksheet } from '../../workbook/worksheet';
import type { Area } from './area';

/** The first day such a file has, as the app counts. */
export const FIRST_DAY = 1462;

/** The days `value` of the file as the app counts them. */
export function serialFrom1904(value: number): number {
  const shifted = value + FIRST_DAY;
  return shifted <= MAX_SERIAL ? shifted : value;
}

/** The app's `value` as the file counts it. One before the file's first day is no day there: 0 for a blank cell stays 0. */
export const serialIn1904 = (value: number): number => (value >= FIRST_DAY ? value - FIRST_DAY : value);

export const showsDay = (format: NumberFormat | null | undefined): boolean =>
  shownParts(format ?? undefined).date;

/** How many rows of a range are looked at: there may be headings above its values. */
const MAX_HEADINGS = 20;

/** Tells whether the numbers in a range of `sheet` stand for days, by its first cells. */
export const daysOn =
  (sheet: Worksheet) =>
  ({ top, left, bottom }: Area): boolean => {
    for (let row = top; row <= Math.min(bottom, top + MAX_HEADINGS, sheet.rowCount - 1); row++) {
      if (showsDay(sheet.getStyle(row, left)?.numberFormat)) {
        return true;
      }
    }
    return false;
  };

/** The operand of a rule that names the day `value` of the file. */
export const operandFrom1904 = (value: number): Operand => momentOperand('date', serialFrom1904(value));
