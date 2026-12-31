// SPDX-License-Identifier: MIT
/**
 * The dialogs of the commands that change the table of a CSV file as a
 * whole, part of `UiPort` (`./ui-port.ts`): what the command layer hands
 * them, and what they resolve with. Types only.
 */
import type { Diagnostic } from '../../core/csv/byte-csv-parser';

/** The rows of a CSV file that keep its columns from being changed. */
export interface UnsoundRowsInput {
  /** What is wrong with them, in the order of the rows. */
  problems: readonly Diagnostic[];
  /** Whether the file can be converted to a spreadsheet instead. */
  canConvert: boolean;
}

export interface CsvTableDialogsPort {
  /**
   * Say why the columns of a CSV file cannot be changed, with the rows that keep them from it. Resolves with a row to
   * go to, from 0, `convert` to change them in a spreadsheet instead, or null.
   */
  showUnsoundRows(input: UnsoundRowsInput): Promise<{ row: number } | 'convert' | null>;
}
