// SPDX-License-Identifier: MIT
/**
 * The Data > Clean Up Values dialog's side of `UiPort` (`./ui-port.ts`):
 * what the command layer hands the dialog, and what the dialog resolves
 * with. Types only, re-exported from `ui-port.ts`.
 */
import type { CleanUpError, CleanUpOptions, CleanUpTool } from '../../core/clean-up';

/**
 * What one of the Data > Clean Up Values tools would change, counted before
 * anything is written. `cells` is how many cells the tool looked at (the
 * target without rows a filter hides, a heading row left as it is, or
 * formula cells); `changes` how many of them it would change.
 */
export type CleanUpPreview =
  | {
      ok: true;
      cells: number;
      changes: number;
      /** Formula cells in the target: a tool never changes a formula. */
      formulas: number;
      /** Zero padding only: values with a character other than 0–9, which it leaves as they are. */
      notDigits: number;
      /** The first changes in reading order, each before and after. */
      sample: Array<{ cell: string; before: string; after: string }>;
    }
  /** `patternTooSlow`: a regular expression takes too long to match some value. */
  | { ok: false; error: CleanUpError | 'patternTooSlow'; detail: string };

/**
 * Everything a Clean Up Values dialog needs. The command layer works out the
 * target and counts the changes; the dialog only collects the options and
 * shows the count, so nothing is written until the user confirms.
 */
export interface CleanUpDialogInput {
  tool: CleanUpTool;
  /** What the preview counts: cells, or the lines of a text, which its `cells` and `cell` then are. */
  counts: 'cells' | 'lines';
  /** The cells the tool works on, in words: "Column B (1,201 rows)" or "Range B2:D40"; on a text, a whole sentence. */
  targetLabel: string;
  /** True when the target starts at row 1 of whole columns, so the dialog offers to leave that row (the headings) as it is. */
  offerKeepFirstRow: boolean;
  /** How many rows of the target a filter hides; they are never changed. */
  hiddenRows: number;
  /** The digit count zero padding starts at: the longest value of only digits in the target (at least 1). */
  defaultDigits: number;
  /** Count what `options` would change, writing nothing. Null when a newer count replaced this one. */
  preview(options: CleanUpOptions, keepFirstRow: boolean): Promise<CleanUpPreview | null>;
}

/** The options the user confirmed in a Clean Up Values dialog. */
export interface CleanUpChoice {
  options: CleanUpOptions;
  keepFirstRow: boolean;
}
