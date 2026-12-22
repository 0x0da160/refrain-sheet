// SPDX-License-Identifier: MIT
/**
 * The part of the UI port (`./ui-port.ts`, which re-exports it) the dialogs
 * around `.xlsx` files use: how to write one, and what a conversion changed.
 */

/** What a conversion between file formats changed or left out (see `showLossReport`). */
export interface LossReport {
  title: string;
  /** The text above the list; `**…**` marks its point. */
  message: string;
  rows: Array<{
    /** What it is and what became of it. */
    what: string;
    count: number;
    /** Where the first one is: a cell, a worksheet, or the whole file. */
    where: string;
  }>;
}

/** How to write an `.xlsx` file (see `chooseExportXlsx`). */
export interface XlsxExportChoice {
  /** Write the result of each formula instead of the formula. */
  values: boolean;
}
