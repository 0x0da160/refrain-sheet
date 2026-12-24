// SPDX-License-Identifier: MIT
/**
 * Where a document's filter reads its cells (see `FilterSource` in
 * `core/workbook/filter/model.ts`): a workbook's as `workbookFilterSource`
 * says, a CSV table's by the text they show, with today's date on this
 * device's clock, like Ctrl+;.
 */
import { dateStamp } from '../../core/date-stamp';
import { type EditorDocument, isWorkbook } from '../../core/editor-document';
import type { FilterSource } from '../../core/workbook/filter';
import { workbookFilterSource } from '../../core/workbook/filter-source';

/** The cells of `doc`'s active sheet as a filter reads them. */
export function filterSourceOf(doc: EditorDocument): FilterSource {
  if (isWorkbook(doc)) {
    return workbookFilterSource(doc, doc.activeSheet);
  }
  const now = Date.now();
  return {
    display: (row, col) => doc.getDisplayValue(row, col),
    today: dateStamp('date', now, -new Date(now).getTimezoneOffset() * 60_000),
  };
}
