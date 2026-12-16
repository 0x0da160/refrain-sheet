// SPDX-License-Identifier: MIT
/**
 * The saved-steps dialogs' side of `UiPort` (`./ui-port.ts`): Data > Clean
 * Up Values > Save as Steps… and Run Steps…, and the result of a run
 * (docs/proposals/csv-steps.md). The command layer reads and writes the
 * steps; the dialogs only show them and collect the user's choices. Types
 * only, re-exported from `ui-port.ts`.
 */
import type { ColumnLookup, CsvStep, CsvSteps } from '../core/csv-steps';

/** A column of the open file: its letter, and its heading (its value in row 1, or after the notes). */
interface CsvStepsFileColumn {
  letter: string;
  heading: string;
}

/** A step done to the open file, as the Save as Steps dialog lists it. */
export interface CsvStepsSaveItem {
  step: CsvStep;
  /** Row 1 held the headings when the step was done (Remove Notes Above Table does not use it). */
  headerRow: boolean;
  /**
   * Why the step cannot be saved, or null: it ran on a selected range, on
   * the rows a filter showed, only on the cells Fix Cells fixed, or it
   * names more than a steps file holds.
   */
  unsavable: 'range' | 'filtered' | 'fixedCells' | 'tooLarge' | null;
}

/** Everything the Save as Steps dialog needs. */
export interface CsvStepsSaveDialogInput {
  /** The steps done to the open file, oldest first. */
  items: CsvStepsSaveItem[];
  /** The name the field starts with. */
  defaultName: string;
  /** The names of the sets kept on this device: saving under one replaces it. */
  savedNames: string[];
  /** False when steps kept on this device last only until the app is closed. */
  keptOnDevice: boolean;
}

/** What the user confirmed in the Save as Steps dialog. */
export interface CsvStepsSaveChoice {
  /** Keep the steps on this device, or save them as a steps file. */
  to: 'device' | 'file';
  name: string;
  /** Positions in `items`, ascending; all savable, and one set by `joinSteps`. */
  picks: number[];
}

/** Which set the Run Steps dialog shows: one kept on this device, by name, or the one read from a file. */
export type CsvStepsSelection = { source: 'device'; name: string } | { source: 'file' };

/** Everything the Run Steps dialog needs. */
export interface CsvStepsRunDialogInput {
  /** The sets kept on this device, most recently saved first. */
  saved: CsvSteps[];
  /** A set read from a steps file this time and not kept on this device, or null. */
  fromFile: CsvSteps | null;
  /** The set shown first; null shows the first one listed. */
  selected: CsvStepsSelection | null;
  /**
   * The open file's columns, in order, with the headings `steps` name them
   * by: row 1, or the first row after the notes when the steps start with
   * Remove Notes Above Table.
   */
  columns(steps: CsvSteps): CsvStepsFileColumn[];
  /** False when steps kept on this device last only until the app is closed. */
  keptOnDevice: boolean;
  /** The columns `steps` name, looked up in the open file (`lookUpColumns`). */
  lookUp(steps: CsvSteps): ColumnLookup[];
}

/**
 * What the user chose in the Run Steps dialog: run the shown set with every
 * column it names at a position (`columns`: each lookup's key to a column
 * index), or one of the actions that come back to the dialog afterwards.
 */
export type CsvStepsRunChoice =
  | { action: 'run'; steps: CsvSteps; columns: Map<string, number> }
  | { action: 'openFile'; selected: CsvStepsSelection | null }
  | { action: 'saveToFile'; selected: CsvStepsSelection; steps: CsvSteps }
  | { action: 'keepOnDevice'; steps: CsvSteps }
  | { action: 'delete'; name: string };

/** What a run did, for the dialog that shows it. */
export interface CsvStepsResultInput {
  name: string;
  steps: CsvStep[];
  /** Per step: the cells it changed, or the rows it deleted. */
  counts: number[];
}

/** A cell Fix Cells changes, as the dialog shows it. */
interface ImportFixSample {
  cell: string;
  before: string;
  after: string;
}

/** Check Import's Fix Cells: what it would do to the cells that fail one rule. */
export interface ImportFixDialogInput {
  /** The rule, as the Check Import panel names it. */
  rule: string;
  /** The Clean Up Values tools it runs, in order, as steps on the rule's column. */
  steps: CsvStep[];
  /** Row 1 holds the headings and is left alone. */
  headerRow: boolean;
  /** The cells the tools fix, and the cells that fail the rule. */
  fixed: number;
  failing: number;
  /** The first fixes, as examples. */
  sample: ImportFixSample[];
}

/** The saved-steps dialogs, part of `RangeDialogsPort`. */
export interface CsvStepsDialogsPort {
  /**
   * Save as Steps: the steps done to the open file, to pick from and name.
   * Resolves with where to save them, or null when cancelled.
   */
  chooseCsvStepsToSave(input: CsvStepsSaveDialogInput): Promise<CsvStepsSaveChoice | null>;
  /**
   * Run Steps: a set to run, shown in full, and its columns matched to the
   * open file's. Resolves with the run or another action, or null when
   * cancelled (nothing changes).
   */
  chooseCsvStepsToRun(input: CsvStepsRunDialogInput): Promise<CsvStepsRunChoice | null>;
  /** What a run of saved steps did, step by step. */
  showCsvStepsResult(input: CsvStepsResultInput): Promise<void>;
  /**
   * Check Import's Fix Cells: the tools and how many cells they fix, with
   * examples. Resolves true to fix them, false when cancelled.
   */
  confirmImportFix(input: ImportFixDialogInput): Promise<boolean>;
}
