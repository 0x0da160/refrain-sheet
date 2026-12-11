// SPDX-License-Identifier: MIT
/**
 * The Remove Duplicate Rows dialog's side of `UiPort` (`./ui-port.ts`): what
 * the command layer hands the dialog, and what the dialog resolves with.
 * Types only, re-exported from `ui-port.ts`.
 */

/** The options the user confirmed: the columns to compare, and whether row 1 holds the headings. */
export interface RemoveDuplicatesChoice {
  /** Column indexes, ascending; at least one. */
  columns: number[];
  /** Row 1 holds the headings: it is never compared or deleted. */
  headerRow: boolean;
}

/** What the options on screen would delete, counted before anything is deleted. */
export interface RemoveDuplicatesPreview {
  /** Rows looked at: not the headings, not the rows a filter hides. */
  rows: number;
  /** Rows that repeat an earlier row: the ones that would be deleted. */
  duplicates: number;
  /** Rows whose compared values are all empty: never compared or deleted. */
  blank: number;
  /** Rows with characters that could not be read in a compared column: never compared or deleted. */
  undecodable: number;
}

/** Everything the Remove Duplicate Rows dialog needs; it only collects the options and shows the count. */
export interface RemoveDuplicatesDialogInput {
  /** One label per column, in order: its letter, and its heading from row 1 when there is one. */
  columns: Array<{ letter: string; heading: string }>;
  /** True when the table has more than one row, so row 1 can be the headings (checked at first). */
  offerHeaderRow: boolean;
  /** How many rows a filter hides; they are never compared or deleted. */
  hiddenRows: number;
  /** Count what `choice` would delete, deleting nothing. Null when a newer count replaced this one. */
  preview(choice: RemoveDuplicatesChoice): Promise<RemoveDuplicatesPreview | null>;
}
