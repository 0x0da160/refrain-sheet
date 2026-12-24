// SPDX-License-Identifier: MIT
/**
 * Where a filter of a workbook reads its cells: the text each one shows, the
 * number it holds whatever number format shows it, and today's date in the
 * workbook's own timezone, the one `TODAY()` uses.
 */
import { dateStamp } from '../date-stamp';
import type { FormulaValue } from '../formula/value';
import { type FilterSource, parseFilterNumber } from './filter';
import { timeZoneOffsetMs } from './timezone';
import type { Worksheet } from './worksheet';

/** What of a workbook a filter reads. */
export interface FilteredWorkbook {
  readonly sheets: readonly Worksheet[];
  readonly timezone: string;
  evaluateInSheet(sheet: Worksheet, row: number, col: number): FormulaValue;
  getSheetDisplayValue(sheetId: string, row: number, col: number): string;
}

/** The cells of `sheet` as its filter reads them. */
export function workbookFilterSource(
  workbook: FilteredWorkbook,
  sheet: Worksheet,
  today = dateStamp('date', Date.now(), timeZoneOffsetMs(Date.now(), workbook.timezone)),
): FilterSource {
  return {
    display: (row, col) => workbook.getSheetDisplayValue(sheet.id, row, col),
    today,
    number: (row, col) => {
      const value = workbook.evaluateInSheet(sheet, row, col);
      if (value.type === 'number') {
        return value.value;
      }
      return value.type === 'string' ? parseFilterNumber(value.value) : null;
    },
  };
}
