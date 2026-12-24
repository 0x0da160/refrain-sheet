// SPDX-License-Identifier: MIT
import { isWorkbook } from '../../core/editor-document';
import { valueText } from '../../core/workbook/cell-number-format';
import type { Tab } from '../state';

/** A table read from a tab for analysis: the header row, then the data rows. */
export interface SourceTable {
  headers: string[];
  rows: string[][];
}

/**
 * Read a source table for an analysis command: the picked worksheet of an RSF
 * workbook (`sourceId` is its id; a stale id falls back to the active sheet),
 * or the whole CSV tab (`sourceId` is ignored). Row 0 is always the header row.
 *
 * Reads at most `maxDataRows` data rows, so a huge sheet is never fully
 * materialized just to answer one question. The caller passes one more than
 * its own cap, to detect and report an excess. A worksheet's used range is
 * read, not its fully allocated grid.
 *
 * Every cell reads as its computed value, dates as they are shown and
 * amounts as their numbers (`valueText`); the cells of `plainColumn` (when
 * not null) read as plain values (see `RsfDocument.getSheetPlainValue`),
 * dates included.
 */
export function readSourceTable(
  tab: Tab,
  sourceId: string,
  maxDataRows: number,
  plainColumn: number | null,
): SourceTable {
  const doc = tab.doc;
  if (isWorkbook(doc)) {
    const sheet = doc.sheetById(sourceId) ?? doc.activeSheet;
    // A worksheet's rowCount/columnCount is its fully allocated grid (e.g.
    // 100x26 for a new sheet), not its content — trim to the used range so
    // `SELECT * FROM data` doesn't return a wall of blank rows/columns.
    const { rows: totalRows, cols: columnCount } = sheet.usedExtent();
    const readRow = (r: number): string[] =>
      Array.from({ length: columnCount }, (_, c) =>
        c === plainColumn
          ? doc.getSheetPlainValue(sheet.id, r, c)
          : valueText(
              doc.evaluateInSheet(sheet, r, c),
              sheet.getStyle(r, c)?.numberFormat,
              doc.displayLanguage,
            ),
      );
    const headers = totalRows > 0 ? readRow(0) : [];
    const rows: string[][] = [];
    for (let r = 1; r < totalRows && rows.length < maxDataRows; r++) {
      rows.push(readRow(r));
    }
    return { headers, rows };
  }
  const columnCount = doc.columnCount;
  const totalRows = doc.rowCount;
  const readRow = (r: number): string[] => {
    const fields = doc.fieldCount(r);
    return Array.from({ length: columnCount }, (_, c) => (c < fields ? doc.getDisplayValue(r, c) : ''));
  };
  const headers = totalRows > 0 ? readRow(0) : [];
  const rows: string[][] = [];
  for (let r = 1; r < totalRows && rows.length < maxDataRows; r++) {
    rows.push(readRow(r));
  }
  return { headers, rows };
}

/**
 * A source table read a field at a time, for the pivot table: the header row,
 * how many data rows follow it (at most `maxDataRows`), and the texts of one
 * field, read only when asked for. Group fields read as shown; a value field
 * reads its plain values (`plain`), so a formatted amount is its number. A
 * worksheet's used range is read, as {@link readSourceTable} reads it.
 */
export interface SourceColumns {
  headers: string[];
  rowCount: number;
  column(field: number, plain: boolean): string[];
}

export function readSourceColumns(tab: Tab, sourceId: string, maxDataRows: number): SourceColumns {
  const doc = tab.doc;
  if (isWorkbook(doc)) {
    const sheet = doc.sheetById(sourceId) ?? doc.activeSheet;
    const { rows: totalRows, cols: columnCount } = sheet.usedExtent();
    const rowCount = Math.max(0, Math.min(totalRows - 1, maxDataRows));
    return {
      headers:
        totalRows > 0
          ? Array.from({ length: columnCount }, (_, c) => doc.getSheetDisplayValue(sheet.id, 0, c))
          : [],
      rowCount,
      column: (field, plain) => {
        const texts = new Array<string>(rowCount);
        for (let r = 0; r < rowCount; r++) {
          texts[r] = plain
            ? doc.getSheetPlainValue(sheet.id, r + 1, field)
            : doc.getSheetDisplayValue(sheet.id, r + 1, field);
        }
        return texts;
      },
    };
  }
  const columnCount = doc.columnCount;
  const totalRows = doc.rowCount;
  const rowCount = Math.max(0, Math.min(totalRows - 1, maxDataRows));
  const read = (r: number, c: number): string => (c < doc.fieldCount(r) ? doc.getDisplayValue(r, c) : '');
  return {
    headers: totalRows > 0 ? Array.from({ length: columnCount }, (_, c) => read(0, c)) : [],
    rowCount,
    column: (field) => {
      const texts = new Array<string>(rowCount);
      for (let r = 0; r < rowCount; r++) {
        texts[r] = read(r + 1, field);
      }
      return texts;
    },
  };
}
