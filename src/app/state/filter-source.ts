// SPDX-License-Identifier: MIT
/**
 * Where a document's filter reads its cells (see `FilterSource` in
 * `core/workbook/filter/model.ts`): the displayed text, the number a cell holds
 * whatever number format shows it, and today's date for relative date
 * conditions — in a workbook, in its own timezone, the one `TODAY()` uses;
 * in a CSV table, on this device's clock, like Ctrl+;.
 */
import { dateStamp } from '../../core/date-stamp';
import { isWorkbook, type EditorDocument } from '../../core/editor-document';
import { parseFilterNumber, type FilterSource } from '../../core/workbook/filter';
import { timeZoneOffsetMs } from '../../core/workbook/timezone';

/** Today's date for `doc`, `YYYY-MM-DD`, at `nowMs`. */
function filterToday(doc: EditorDocument, nowMs = Date.now()): string {
  const offset = isWorkbook(doc)
    ? timeZoneOffsetMs(nowMs, doc.timezone)
    : -new Date(nowMs).getTimezoneOffset() * 60_000;
  return dateStamp('date', nowMs, offset);
}

/** The cells of `doc`'s active sheet as a filter reads them. */
export function filterSourceOf(doc: EditorDocument, today = filterToday(doc)): FilterSource {
  const display = (row: number, col: number): string => doc.getDisplayValue(row, col);
  if (!isWorkbook(doc)) {
    return { display, today };
  }
  return {
    display,
    today,
    number: (row, col) => {
      const value = doc.evaluateCell(row, col);
      if (value.type === 'number') {
        return value.value;
      }
      return value.type === 'string' ? parseFilterNumber(value.value) : null;
    },
  };
}
