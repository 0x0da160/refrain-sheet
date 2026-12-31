// SPDX-License-Identifier: MIT
/**
 * The dialogs of the commands that change the table of a CSV file as a
 * whole, or make other files of it, part of `UiPort` (`./ui-port.ts`): what
 * the command layer hands them, and what they resolve with. Types only.
 */
import type { Diagnostic } from '../../core/csv/byte-csv-parser';
import type { LookupOptions, LookupOutline } from '../../core/csv/column-lookup';
import type { JoinOutline } from '../../core/csv/join-files';
import type { SplitOptions, SplitOutline } from '../../core/csv/split-column';
import type { FileSplit } from '../../core/csv/split-file';

/** The rows of a CSV file that keep its columns from being changed. */
export interface UnsoundRowsInput {
  /** What is wrong with them, in the order of the rows. */
  problems: readonly Diagnostic[];
  /** Whether the file can be converted to a spreadsheet instead. */
  canConvert: boolean;
}

/** A column a dialog offers. */
export interface TableColumn {
  letter: string;
  /** What the first row of the table has in it, which may be a heading. */
  heading: string;
}

export interface SplitColumnDialogInput {
  columns: readonly TableColumn[];
  /** The column chosen at first, from 0. */
  column: number;
  /** How many rows a filter hides, which are not divided. */
  hiddenRows: number;
  /** What the values of a column are likely divided at. */
  likelySeparator(column: number): string;
  /** What a split as `options` says would do; null once a newer call took its place. */
  preview(options: SplitOptions): Promise<SplitOutline | null>;
}

export interface AddColumnsDialogInput {
  /** The name of the other file. */
  name: string;
  columns: readonly TableColumn[];
  /** The columns of the other file. */
  otherColumns: readonly TableColumn[];
  /** The columns taken for the keys at first: the first two with the same heading. */
  key: number;
  otherKey: number;
  /** What adding columns as `options` says would do; null once a newer call took its place. */
  preview(options: LookupOptions): Promise<LookupOutline | null>;
}

/** The files a split would give. */
export interface FileSplitOutline {
  /** How many; null for more than are ever made (`MAX_FILE_PARTS`). */
  count: number | null;
  /** The first of them, each with how many rows of the table it has. */
  files: { name: string; rows: number }[];
}

export interface FileSplitDialogInput {
  columns: readonly TableColumn[];
  /** The column chosen at first, from 0. */
  column: number;
  /** How many rows the table has, its headings among them. */
  rows: number;
  /** Whether the user picks a folder for the files next. Otherwise they are downloaded in a ZIP file. */
  toFolder: boolean;
  /** The files that splitting as `split` says would give; null once a newer call took its place. */
  preview(split: FileSplit): Promise<FileSplitOutline | null>;
}

export interface FileJoinDialogInput {
  /** What joining the files would do, by whether the first row of each holds its headings. */
  outline(headerRow: boolean): JoinOutline;
}

export interface CsvTableDialogsPort {
  /**
   * Say why the columns of a CSV file cannot be changed, with the rows that keep them from it. Resolves with a row to
   * go to, from 0, `convert` to change them in a spreadsheet instead, or null.
   */
  showUnsoundRows(input: UnsoundRowsInput): Promise<{ row: number } | 'convert' | null>;
  /** Split Column…: which column, at what, and into how many. */
  chooseSplitColumn(input: SplitColumnDialogInput): Promise<SplitOptions | null>;
  /** Add Columns from Another CSV…: the columns that hold the keys, and the ones to add. */
  chooseAddColumns(input: AddColumnsDialogInput): Promise<LookupOptions | null>;
  /** Split CSV File…: by a number of rows, or by the values of a column. */
  chooseFileSplit(input: FileSplitDialogInput): Promise<FileSplit | null>;
  /** Join CSV Files…: the files, in their order, and what keeps them from being joined. */
  confirmFileJoin(input: FileJoinDialogInput): Promise<{ headerRow: boolean } | null>;
}
