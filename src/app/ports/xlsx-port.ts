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

/** What saving into an `.xlsx` file would leave out (see `chooseXlsxSave`). */
export interface XlsxSaveQuestion {
  name: string;
  /**
   * Why it is asked: `part` of the changes would not be written, or none could
   * be, since what belongs together `moved` apart or the file is an `odd` one.
   */
  reason: 'part' | 'moved' | 'odd';
  rows: LossReport['rows'];
  /** The file has a password, which an `.rsf` file made of it does not get. */
  losesPassword: boolean;
}
