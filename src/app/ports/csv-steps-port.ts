// SPDX-License-Identifier: MIT
/**
 * The saved-steps dialogs' side of `UiPort` (`./ui-port.ts`): Data > Clean
 * Up Values > Save as Steps… and Run Steps…, and the result of a run
 * (knowledge/formats/csv-steps.md). The command layer reads and writes the
 * steps; the dialogs only show them and collect the user's choices. Types
 * only, re-exported from `ui-port.ts`.
 */
import type { RoutineDifference } from '../../core/csv/routine';
import type { RoutineRunProblem } from '../../core/csv/routine-run';
import type { ColumnLookup, CsvStep, CsvSteps, CsvStepsSaveSettings } from '../../core/csv/steps';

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
  unsavable: 'range' | 'filtered' | 'fixedCells' | 'columns' | 'tooLarge' | null;
}

/**
 * What Save as Steps can keep with the steps to make them a routine
 * (knowledge/formats/csv-check-sheets.md, decision 9).
 */
export interface CsvStepsRoutineOptions {
  /**
   * Row 1's headings as the file was opened (after any notes): the next file
   * with them is offered the steps. Null when a steps file cannot hold them.
   */
  headings: string[] | null;
  /** The names of the check sheets kept on this device. */
  checkSheets: string[];
  /** How the file is saved now: the save settings offered first. */
  save: CsvStepsSaveSettings;
}

/** What the user kept with the steps: none of it makes them a plain set. */
export interface CsvStepsRoutineChoice {
  /** Keep the headings, to offer the steps for the next file with them. */
  match: boolean;
  /** The check sheet kept on this device to check the result against, by name, or null. */
  check: string | null;
  /** The settings to save the result in, or null to save it as it was opened. */
  save: CsvStepsSaveSettings | null;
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
  routine: CsvStepsRoutineOptions;
}

/** What the user confirmed in the Save as Steps dialog. */
export interface CsvStepsSaveChoice {
  /** Keep the steps on this device, or save them as a steps file. */
  to: 'device' | 'file';
  name: string;
  /** Positions in `items`, ascending; all savable, and one set by `joinSteps`. */
  picks: number[];
  /** What to keep with the steps to make them a routine; absent keeps the steps alone. */
  routine?: CsvStepsRoutineChoice;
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
  /** What differs between the open file and the routine `steps` (`routineDifferences`). */
  differences(steps: CsvSteps): RoutineDifference[];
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
  /** The routine's save settings, offered as a button, or null. */
  save: CsvStepsSaveSettings | null;
  /** The routine has a check sheet: Check Import opens with it after the dialog. */
  check: boolean;
}

/** Everything the Run Steps on Several Files dialog needs. */
export interface CsvStepsBatchDialogInput {
  /** The sets kept on this device, most recently saved first. */
  saved: CsvSteps[];
  /** A set read from a steps file this time, or null. */
  fromFile: CsvSteps | null;
  /** The set shown first; null shows the first one listed. */
  selected: CsvStepsSelection | null;
  /** The names of the files chosen to run the steps on. */
  files: string[];
  /** The name of the folder the results are saved in, or null to download them. */
  output: string | null;
  /** True when the browser can choose a folder: to read the CSV files in, or to save the results in. */
  folders: boolean;
  /** False when steps kept on this device last only until the app is closed. */
  keptOnDevice: boolean;
}

/** What the user chose in the Run Steps on Several Files dialog: run, or an action that comes back to it. */
export type CsvStepsBatchChoice =
  | { action: 'run'; steps: CsvSteps }
  | {
      action: 'openFile' | 'pickFiles' | 'pickFolder' | 'pickOutput';
      selected: CsvStepsSelection | null;
    };

/** What happened to one file in a run on several files. */
export interface CsvStepsBatchFile {
  name: string;
  /** What differs from the routine, as read. */
  differences: RoutineDifference[];
  /** Per step: the cells it changed, or the rows it deleted; empty when the steps did not run. */
  counts: number[];
  /** The routine's check sheet on the result, or null. */
  check: { rules: number; cells: number } | null;
  /** The name the result was saved or downloaded as, or null when it was not written. */
  savedAs: string | null;
  /**
   * Why the steps did not run or the result was not written: as
   * `runStepsOnBytes` says, or `tooLarge` (not read), `exists` (a file of
   * that name is in the folder already, and is never replaced) or
   * `writeFailed`.
   */
  problem:
    | RoutineRunProblem
    | { kind: 'tooLarge' }
    | { kind: 'exists' }
    | { kind: 'writeFailed'; message: string }
    | null;
}

/** What a run on several files did, for the dialog that lists it. */
export interface CsvStepsBatchResultInput {
  name: string;
  steps: CsvStep[];
  /** The folder the results were saved in, or null when they were downloaded. */
  output: string | null;
  files: CsvStepsBatchFile[];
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
  /**
   * What a run of saved steps did, step by step. Resolves true when the user
   * chose to save the file in the routine's save settings.
   */
  showCsvStepsResult(input: CsvStepsResultInput): Promise<boolean>;
  /**
   * Run Steps on Several Files: a set, the files and where the results go.
   * Resolves with the run or another action, or null when cancelled.
   */
  chooseCsvStepsForFiles(input: CsvStepsBatchDialogInput): Promise<CsvStepsBatchChoice | null>;
  /** What a run on several files did, file by file. */
  showCsvStepsBatchResult(input: CsvStepsBatchResultInput): Promise<void>;
  /**
   * Check Import's Fix Cells: the tools and how many cells they fix, with
   * examples. Resolves true to fix them, false when cancelled.
   */
  confirmImportFix(input: ImportFixDialogInput): Promise<boolean>;
}
