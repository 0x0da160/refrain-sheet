// SPDX-License-Identifier: MIT
/**
 * The part of the UI port (`./ui-port.ts`, which re-exports it) the exports
 * use: the dialogs that explain what a format leaves out and ask how to
 * write it.
 */
import type { DelimiterId } from '../../core/csv/byte-csv-parser';
import type { CsvExportOptions } from '../../core/interchange/csv-export';
import type { XlsxExportChoice } from './xlsx-port';

export interface ExportDialogsPort {
  /**
   * The CSV export options dialog: explains the lossy conversion and lets the
   * user choose encoding, delimiter, quoting, line endings, and BOM
   * behavior. `currentDelimiter` is the source document's own delimiter,
   * shown as the "keep" choice's effective value. Resolving with options
   * *is* the explicit confirmation; null cancels the export.
   */
  chooseExportCsv(name: string, currentDelimiter: DelimiterId): Promise<CsvExportOptions | null>;
  /** The same dialog for a TSV export, whose delimiter is always a tab. */
  chooseExportTsv(name: string): Promise<CsvExportOptions | null>;
  /**
   * Choose which worksheet a multi-worksheet workbook exports to CSV. CSV holds
   * exactly one worksheet, so the choice is always explicit — the export never
   * silently takes the active worksheet. Resolves with the worksheet id, or
   * null when cancelled.
   */
  chooseExportSheet(sheets: Array<{ id: string; name: string }>, currentId: string): Promise<string | null>;
  /**
   * Explain the XLSX export and ask how to write it. Unlike CSV, every
   * worksheet is included, so there is no worksheet picker. `workbook` is
   * false for a CSV file, which has no formulas to choose about. Resolving
   * with a choice *is* the explicit confirmation; null cancels the export and
   * leaves the document untouched.
   */
  chooseExportXlsx(name: string, workbook: boolean): Promise<XlsxExportChoice | null>;
  /**
   * Explain and confirm the lossy JSON export: calculated values only, one
   * worksheet (see `chooseExportSheet`). Resolving true is the explicit
   * confirmation to proceed; false cancels and leaves the document untouched.
   */
  confirmExportJson(name: string): Promise<boolean>;
  /** The same for a JSONL export: one object on each line. */
  confirmExportJsonl(name: string): Promise<boolean>;
}
