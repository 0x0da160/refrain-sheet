// SPDX-License-Identifier: MIT
/**
 * The contract between the command layer and the UI (`UiPort`), plus the
 * input/result shapes of every dialog it drives. Types only: `src/app/`
 * depends on this interface, and `src/ui/` implements it (`Dialogs`),
 * which is what keeps the app layer from importing the UI layer.
 */
import type { NoticeStep } from '../commands/cell-hints';
import type { DelimiterId } from '../../core/csv/byte-csv-parser';
import type { OpenAsKind } from '../../core/interchange/open-kind';
import type { EncodingId } from '../../core/csv/encoding';
import type { ValidationSettings } from '../../core/workbook/validation/rule';
import type { SparklineLook } from '../../core/workbook/sparkline/rule';
import type { SqlQueryResult } from '../../core/sql/engine';
import type { ColumnFilter } from '../../core/workbook/filter';
import type { SortKey } from '../../core/workbook/sort';
import type { NcrCellReport, SaveOptions, UnrepresentableCell } from '../../core/csv/serializer';
import type { ValidationSummary } from '../../core/csv/validation';
import type { RsfHistorySnapshot } from '../../core/rsf/history';
import type { NewSheetKind } from '../../core/workbook/grid-paper';
import type { CaretPosition } from '../../core/text-editing';
import type { Tab } from '../state';
import type { LocaleId } from '../i18n';
import type { ConditionalFormatDialogInput, ConditionalFormatDialogResult } from './conditional-format-port';
import type { ChangeRecordDialogsPort } from './change-record-port';
import type { PivotDialogInput } from './pivot-port';
import type { CompareFilesPort } from './compare-port';
import type { CleanUpChoice, CleanUpDialogInput } from './clean-up-port';
import type { RemoveDuplicatesChoice, RemoveDuplicatesDialogInput } from './remove-duplicates-port';
import type { IndentationChoice, IndentationDialogInput, NumberPlaces } from './source-port';
import type { CsvStepsDialogsPort } from './csv-steps-port';
import type { CsvTableDialogsPort } from './csv-table-port';
import type { ExportDialogsPort } from './export-port';
import type { PackedFilesPort } from './packed-files-port';
import type { DefinedNamesPort } from './defined-names-port';
import type { LinkDialogPort } from './link-port';
import type { TableDialogPort } from './table-port';
import type { ColorDialogResult, FormatDialogsPort } from './format-port';
import type { LossReport, XlsxSaveQuestion } from './xlsx-port';
import type { AfterFailedSave, FailedSave } from './save-port';

export type * from './conditional-format-port';
export type * from './change-record-port';
export type * from './pivot-port';
export type * from './compare-port';
export type * from './clean-up-port';
export type * from './remove-duplicates-port';
export type * from './csv-steps-port';
export type * from './csv-table-port';
export type * from './export-port';
export type * from './packed-files-port';
export type * from './link-port';
export type * from './table-port';
export type * from './format-port';
export type * from './xlsx-port';
export type * from './save-port';
import type { SqlRunOutcome, SqlSource } from '../commands/sql';
import type { FlashFillPreview } from '../commands/fill';
import type { LocalSettings } from '../settings';

/**
 * Applies a side panel's result while the panel stays open — Apply never closes
 * a panel; only its Close button does). A panel given one calls it for every Apply/Clear the user
 * presses and resolves its own promise with null only once the user closes
 * it; a UI that cannot keep a panel open may instead resolve the promise with
 * the result, which the command then applies exactly as before.
 */
export type ApplyHandler<R> = (result: R) => Promise<unknown> | unknown;

/**
 * Everything the SQL query dialog needs. `sources` is the fixed, pre-computed
 * list of pickable data sources; `runQuery` is a live callback (like
 * `UiPort.promptSheetName`'s `validate`) so the dialog can run the same query
 * against different sources, or edit and re-run it, without a round trip
 * through `Commands.run` for every keystroke.
 */
export interface SqlQueryDialogInput {
  sources: SqlSource[];
  runQuery: (sourceId: string, query: string) => Promise<SqlRunOutcome>;
  /** Column names for a source, for the query editor's input suggestions. */
  columns: (sourceId: string) => string[];
  /**
   * Put a result into a new worksheet (a new spreadsheet tab for a CSV);
   * returns the new sheet's name, or null when none could be added.
   */
  writeResult: (result: SqlQueryResult) => string | null;
}

/**
 * Why a CSV document needs converting to an RSF spreadsheet document.
 * `command` is the explicit `Convert to RSF…` menu command (which opens a new
 * tab); the others are implicit conversions triggered by an edit that a
 * byte-preserving CSV cannot represent (they convert the current tab in place).
 */
export type ConvertReason =
  | 'formula'
  | 'paste'
  | 'structure'
  | 'insertRows'
  | 'insertCopied'
  | 'columns'
  | 'fill'
  | 'command'
  | 'validation'
  | 'conditionalFormat'
  | 'sparklines'
  | 'names'
  | 'comment'
  | 'link'
  | 'table'
  | 'move';

/**
 * Resolution of the Sheet ▸ File Version History… dialog (see
 * `UiPort.chooseVersionHistory`): either the enabled/cap settings were
 * confirmed, or a specific snapshot's Restore action was chosen.
 */
/** What the edited-cells list was closed with: save the file, go to one of the cells, or open Check Import. */
export type CsvChangesChoice =
  { kind: 'save' | 'record' | 'check' } | { kind: 'goTo'; row: number; col: number };

/** The Help menu's side panels other than Formula and Function Help, by the end of their `help.*` command id. */
export type HelpSection = 'about' | 'shortcuts' | 'gettingStarted' | 'jsonTable' | 'releaseNotes' | 'terms';

/**
 * A file format that has no place for a workbook's timezone, display language
 * and all or most display settings: an `.xlsx` file, or a text file.
 */
export type FormatWithoutSettings = 'xlsx' | 'text';

/** The file a panel is about, for a panel that stays open while the file changes or another one is shown. */
export interface PanelFile {
  name(): string;
  /** Whether it is the file on the screen. */
  isShown(): boolean;
  /** Whether it was closed, or read again as another document. */
  isGone(): boolean;
  isProtected(): boolean;
  unprotect(): void;
  /** Call `listener` after any of these may have changed; returns the function that stops it. */
  onChange(listener: () => void): () => void;
}

/** One row of the File > Open Recent… list (see `chooseRecentFile`). */
export interface RecentFileChoice {
  id: string;
  name: string;
  /** Epoch milliseconds of the last open or save. */
  openedAt: number;
  /** A file on this device, or one in Google Drive (listed apart). */
  where: 'device' | 'drive';
  /** The browser lets the app read it only when it is picked again. */
  isPickedAgain: boolean;
}

export type VersionHistoryChoice =
  | { kind: 'save'; enabled: boolean; maxOverride: number | null | undefined }
  | { kind: 'restore'; index: number };

/** The summary shown before a range move replaces existing destination cells. */
export interface RangeMoveConfirmInput {
  /** Destination rectangle in A1 notation ("C4:E9"). */
  target: string;
  /** Non-empty destination cells that would be replaced. */
  overwriteCount: number;
  /** Cells being moved. */
  movedCells: number;
}

/** The summary shown before a workbook-wide Replace All mutates anything. */
export interface WorkbookReplaceConfirmInput {
  /** Worksheets that contain at least one match. */
  sheets: number;
  /** Cells that contain at least one match. */
  cells: number;
  /** Total replacements that would be made. */
  matches: number;
  /** Worksheets in the workbook (context for "3 of 12"). */
  totalSheets: number;
}

/**
 * Everything the filter dialog needs to edit one column's criteria. The
 * command layer prepares it (including the bounded distinct-value list,
 * enumerated in time slices for large ranges) so the dialog itself stays a
 * pure presentation surface.
 */
export interface FilterDialogInput {
  /** Absolute document column index being edited. */
  col: number;
  /** Column letter (A, B, …) for labels. */
  colLetter: string;
  /** The column's header text (empty when the range has no header row). */
  header: string;
  /** Human-readable A1 range of the filter, e.g. "A1:D200". */
  rangeLabel: string;
  /** Whether the range's first row is treated as a header. */
  headerRow: boolean;
  /** True when a filter already exists (its range/header are then fixed). */
  hasActiveFilter: boolean;
  /** Existing criteria for this column, or null. */
  existing: ColumnFilter | null;
  /** Count of *other* columns that also carry criteria. */
  otherColumns: number;
  /** Bounded, sorted list of distinct displayed values in the data rows. */
  values: string[];
  /** How many of those rows hold each of `values` (same order); without it no counts show. */
  counts?: number[];
  /** True when the column holds more distinct values than `values` lists. */
  valuesTruncated: boolean;
}

/** What the filter dialog resolved to (null = cancelled, nothing changes). */
export type FilterDialogResult =
  | { action: 'apply'; headerRow: boolean; column: ColumnFilter | null }
  | { action: 'clearColumn' }
  | { action: 'clearAll' };

/**
 * Everything the header-row column menu needs: the compact popover a filter
 * button on a header cell opens, offering a one-click sort by that column and
 * a searchable checklist of the column's values. The command layer prepares
 * it (the distinct values of the rows the *other* columns' criteria leave
 * visible, enumerated in time slices for large ranges) so the popover itself
 * stays a pure presentation surface — mirrors `FilterDialogInput`.
 */
export interface ColumnMenuInput {
  /** Absolute document column index. */
  col: number;
  /** Column letter (A, B, …) for labels. */
  colLetter: string;
  /** The column's header text. */
  header: string;
  /**
   * Where to place the popover (viewport coordinates of the button that
   * opened it), or null to place it near the top-left of the viewport.
   */
  anchor: { left: number; top: number; right: number; bottom: number } | null;
  /** Bounded, sorted list of distinct displayed values. */
  values: string[];
  /** How many rows hold each of `values` (same order); without it no counts show. */
  counts?: number[];
  /** True when the column holds more distinct values than `values` lists. */
  valuesTruncated: boolean;
  /** The values currently allowed for this column, or null when all are. */
  selected: string[] | null;
  /** True when this column also carries comparison conditions (edited in the Filter panel). */
  hasConditions: boolean;
  /** True when this column carries any criteria at all. */
  hasColumnFilter: boolean;
  /** Whether a filter is on, which could be applied again. */
  hasFilter: boolean;
  /** This column's direction in the active sort, or null when it is not the sort key. */
  sorted: 'asc' | 'desc' | null;
}

/** What the column menu resolved to (null = dismissed, nothing changes). */
export type ColumnMenuResult =
  | { action: 'sort'; ascending: boolean }
  | { action: 'clearSort' }
  | { action: 'apply'; values: string[] | null }
  | { action: 'clearColumn' }
  | { action: 'reapply' }
  | { action: 'more' };

/**
 * Everything the sort dialog needs to edit the sheet's compound sort keys.
 * The command layer prepares it (range detection, per-column header labels)
 * so the dialog itself stays a pure presentation surface — mirrors
 * `FilterDialogInput`.
 */
export interface SortDialogInput {
  /** Human-readable A1 range of the sort, e.g. "A1:D200". */
  rangeLabel: string;
  /** Whether the range's first row is treated as a header (never reordered). */
  headerRow: boolean;
  /** Every column of the range, for the key column pickers. */
  columns: Array<{ col: number; letter: string; header: string }>;
  /** The active sort's current keys (empty when nothing is sorted yet). */
  existingKeys: SortKey[];
  /** The column a new sort's first key starts on: the active cell's, when it is in the range. */
  startColumn?: number;
  /** True when a sort already exists (its range is then fixed). */
  hasActiveSort: boolean;
}

/** What the sort dialog resolved to (null = cancelled, nothing changes). */
export type SortDialogResult = { action: 'apply'; headerRow: boolean; keys: SortKey[] } | { action: 'clear' };

/** Everything the data-validation panel needs to edit the rule of the selected range. */
export interface DataValidationDialogInput {
  /** The selected range, such as "A1:A20". */
  rangeLabel: string;
  /** The first cell of that range: the formulas are the ones for it. */
  firstCell: string;
  /** What the rule there is now says, or null when there is none. */
  existing: ValidationSettings | null;
  /** The ranges of that rule, when it is not for exactly the selected one, and whether they take that in. */
  all?: { label: string; checked: boolean };
  /** The selected columns' label (e.g. "B–C"), whether the rule is for all of them, and whether it skips a header row. */
  columns: { label: string; checked: boolean; headerRow: boolean };
}

/** The cells a rule is applied to: the selected range, all of those it was for, or the selected columns to the last row. */
export type ValidationScope = 'range' | 'all' | { headerRow: boolean };

/** What the data-validation panel resolved to (null = cancelled, nothing changes). */
export type DataValidationDialogResult =
  | { action: 'apply'; settings: ValidationSettings; scope: ValidationScope }
  | { action: 'clear'; scope: ValidationScope };

/** The range the values of sparklines are in, and the cells that show them, as text. */
export interface SparklineRanges {
  source: string;
  cells: string;
}

/** What is wrong with them: one of the two, or that they do not go together. */
export type SparklineProblem = 'source' | 'cells' | 'fit';

/** Everything the sparklines panel needs to change the ones of a cell, or to make new ones. */
export interface SparklinesDialogInput {
  /** What the ranges start as; null when they are not in one range each, and stay as they are. */
  ranges: SparklineRanges | null;
  /** The cells of the sparklines it changes, or null for new ones, and their look. */
  where: string | null;
  look: SparklineLook | null;
  check(ranges: SparklineRanges): SparklineProblem | null;
}

/** What the sparklines panel resolved to (null = cancelled, nothing changes). */
export type SparklinesDialogResult =
  { action: 'apply'; ranges: SparklineRanges | null; look: SparklineLook } | { action: 'clear' };

/** Everything the cell-comment dialog needs to edit the active cell's comment. */
export interface CellCommentDialogInput {
  /** Human-readable A1 label of the target cell, e.g. "B3". */
  cellLabel: string;
  /** The comment already on this cell, or null when adding a new one. */
  existing: string | null;
}

/** What the cell-comment dialog resolved to (null = cancelled, nothing changes). */
export type CellCommentDialogResult = { action: 'apply'; text: string } | { action: 'clear' };

/** Why a password did not open a file. An `.rsf` file does not tell the two apart. */
export type PasswordRefusal = 'wrong' | 'wrongOrDamaged';

/** Non-blocking notices, simple message/confirm dialogs, and the busy indicator — the feedback every flow uses. */
export interface NotifyPort {
  confirm(title: string, message: string, okLabel: string, cancelLabel: string): Promise<boolean>;
  /**
   * Ask in the protection banner, not a dialog, to start editing the protected `tab` (design system
   * D-57). False on Esc, any other key or press, or another document; the caller turns protection off.
   */
  requestEditing(tab: Tab): Promise<boolean>;
  /** Say something until it is closed. With `help`, a button beside OK closes it and opens that Help panel. */
  showMessage(title: string, message: string, help?: HelpSection): Promise<void>;
  /** Show what a conversion between file formats changed or left out, until it is closed. */
  showLossReport(report: LossReport): Promise<void>;
  /**
   * Show a notice. With `undoable`, the change it reports (that tab's latest) can be undone from the
   * notice itself until something else changes; `instead` puts another button in the place of Undo.
   */
  notify(text: string, kind: 'info' | 'warn' | 'error', undoable?: Tab, instead?: NoticeStep): void;
  /** Show a notice with a button that does something about it, for as long as that `applies`. */
  offer(text: string, step: NoticeStep & { applies(): boolean }): void;
  /**
   * Show or hide the busy/loading indicator. `label` is already-localized
   * text describing the current operation; `null` hides the indicator.
   * `progress` is a real completion percentage (0-100) when the caller has
   * one to report — it shows a determinate progress bar in place of the
   * indeterminate spinner. Omit it when no honest percentage exists.
   * With `onCancel`, a button on it stops the operation, as Escape does.
   */
  setBusy(label: string | null, progress?: number | null, onCancel?: () => void): void;
}

/** A CSV file that takes much of the memory of the device. */
export interface LargeOpen {
  name: string;
  /** Its size in MB. */
  size: number;
  /** About how much memory it takes, in GB. */
  memory: string;
  /** How many of the open files have changes that are not saved. */
  unsaved: number;
}

/** Opening, saving, converting, exporting and reopening files. */
export interface FileDialogsPort extends ExportDialogsPort, ChangeRecordDialogsPort, PackedFilesPort {
  confirmValidation(name: string, summary: ValidationSummary): Promise<boolean>;
  confirmUnsaved(names: string[]): Promise<'save' | 'discard' | 'cancel'>;
  /** Whether to open a CSV file that takes much of the memory, and to save the files with changes first. */
  confirmLargeOpen(file: LargeOpen): Promise<'open' | 'saveAndOpen' | 'cancel'>;
  /**
   * The file `name` was changed on disk (another browser tab or app) after
   * this tab opened or last saved it. Overwrite it anyway, save to a
   * different file instead, or cancel the save.
   */
  confirmChangedOnDisk(name: string): Promise<'overwrite' | 'saveAs' | 'cancel'>;
  /** The same for a Google Drive file, whose earlier version Drive keeps for a while. `saveAs` makes a new file there. */
  confirmChangedOnDrive(name: string): Promise<'overwrite' | 'saveAs' | 'cancel'>;
  /**
   * A save made its bytes, but the file could not be written: say why, and ask
   * what to do. Closing the dialog keeps the changes unsaved and writes nothing.
   */
  chooseAfterFailedSave(failed: FailedSave): Promise<AfterFailedSave>;
  chooseSaveOptions(tab: Tab, downloadNote: string | null): Promise<SaveOptions | null>;
  /** The same choice for the next save, which is not made now. Null when cancelled. */
  chooseWrittenFormat(tab: Tab): Promise<SaveOptions | null>;
  /**
   * The edited cells of a CSV file, each with its value before and after,
   * and what a save keeps (encoding, line endings, the other cells' bytes).
   * Resolves with Save, Save and Make Change Record, Check Import, a cell to go to, or null when closed. With
   * `exportList`, the list offers to write itself to a CSV file, staying
   * open: it resolves with the line to show after it, or null when cancelled.
   */
  reviewCsvChanges(tab: Tab, exportList?: () => Promise<string | null>): Promise<CsvChangesChoice | null>;
  /** The Check Import result for `tab`'s file as it is now, or null. */
  importCheckSummary(tab: Tab): import('../../core/csv/change-record').ChangeRecordCheck | null;
  /**
   * Ask for the filename to create in Google Drive, preselected with
   * `suggested`. Resolves with the chosen name, or null when cancelled.
   */
  promptDriveName(suggested: string): Promise<string | null>;
  /**
   * Ask for the password of the encrypted file named `name`. `refused` says why
   * the last password did not open it, and is null at first. Resolves to the
   * password as typed (not trimmed), or null when cancelled.
   */
  promptFilePassword(name: string, refused: PasswordRefusal | null): Promise<string | null>;
  /**
   * Ask for a new password, to encrypt the `.rsf` file named `name`. The
   * password is typed twice and checked before it is accepted. Resolves to the
   * password as typed (not trimmed), or null when cancelled.
   */
  promptNewRsfPassword(name: string): Promise<string | null>;
  /** Lists the cells with characters the encoding cannot hold, or for a text file the characters alone. */
  confirmUnrepresentable(
    encodingLabel: string,
    cells: UnrepresentableCell[] | { chars: string[] },
  ): Promise<boolean>;
  notifyNcr(reports: NcrCellReport[]): Promise<void>;
  confirmUndecodableEdit(cells: Array<{ row: number; col: number }>): Promise<boolean>;
  /**
   * Confirm that a save writes the listed cells of a JSONL file as text,
   * because what is typed in them is no longer a number, `true`/`false` or
   * JSON as the value was. False cancels the save.
   */
  confirmJsonlTypeChange(cells: Array<{ row: number; col: number }>): Promise<boolean>;
  chooseReopen(tab: Tab): Promise<{ encoding: EncodingId; delimiter: DelimiterId } | null>;
  /**
   * Ask which kind of document to open `name` as: when opening a file whose
   * name and content do not say (`'open'`), or when reopening the current
   * file as another kind (`'reopen'`, File > Reopen as…). Resolves to the
   * chosen kind, or null when cancelled.
   */
  chooseFileType(name: string, purpose: 'open' | 'reopen'): Promise<OpenAsKind | null>;
  /**
   * File > Open Recent…: pick one of the recently opened files (newest
   * first). Resolves to the chosen entry's id, `'clear'` to forget the whole
   * list, or null when cancelled.
   */
  chooseRecentFile(
    entries: RecentFileChoice[],
    forget: (id: string) => Promise<void>,
  ): Promise<string | 'clear' | null>;
  /** Explain and confirm the explicit CSV -> RSF conversion. */
  confirmConvert(reason: ConvertReason, name: string, losesPassword?: boolean): Promise<boolean>;
  /** Explain that a spreadsheet document is saved as .rsf (per-tab, once). */
  explainRsfSave(name: string): Promise<boolean>;
  /**
   * Changes would be lost by saving into the `.xlsx` file: save the values and
   * formulas into it anyway (offered for `part` only), save everything as a
   * new `.rsf` file, or null to go back.
   */
  chooseXlsxSave(question: XlsxSaveQuestion): Promise<'xlsx' | 'rsf' | null>;
  /**
   * Ask before a save that will drop the oldest `dropped` recorded versions,
   * because this file keeps `max` at most (File ▸ This File ▸ File Version
   * History…). Carries a "don't ask again" checkbox (default off) whose choice
   * is persisted locally (`app/settings.ts`'s `setSuppressHistoryCapWarning`),
   * never written into the file. Resolves true to proceed with the save,
   * false to cancel it.
   */
  confirmHistoryCapExceeded(name: string, max: number, dropped: number): Promise<boolean>;
}

/** Paste, Flash Fill, range moves, replace-all and Go to Cell. */
export interface EditDialogsPort {
  /** Choose the shift direction for Insert Copied Cells… (null cancels). */
  chooseInsertShift(rows: number, cols: number): Promise<'right' | 'down' | null>;
  /**
   * The accessible Flash Fill preview: the inferred operation, affected
   * range, a bounded before/after sample, and the change/overwrite counts.
   * Resolving true is the explicit confirmation to apply; false cancels and
   * leaves the document untouched.
   */
  confirmFlashFill(preview: FlashFillPreview): Promise<boolean>;
  /**
   * Confirm a workbook-wide Replace All before anything is mutated. Returns
   * false to cancel, which must leave every worksheet untouched.
   */
  confirmReplaceAllWorkbook(input: WorkbookReplaceConfirmInput): Promise<boolean>;
  /**
   * Confirm a range move that would replace non-empty destination cells.
   * Cancel is the default; nothing is mutated until this resolves true.
   */
  confirmRangeMoveOverwrite(input: RangeMoveConfirmInput): Promise<boolean>;
  /**
   * Ask for a destination for "Move Selected Cells…" — the keyboard-equivalent
   * of dragging the selection. Returns the top-left destination cell in A1
   * notation, or null when cancelled. `validate` returns a localized error for
   * an unusable entry, or null when it is acceptable.
   */
  promptMoveTarget(
    source: string,
    suggestion: string,
    validate: (text: string) => string | null,
  ): Promise<string | null>;
  /**
   * "Go to Cell…": ask for a cell reference (e.g. "B12") to jump the
   * selection to. `suggestion` seeds the field with the current cell;
   * `validate` returns a localized error for an unusable entry, or null
   * when it is acceptable. Resolves with the entered text, or null when
   * cancelled.
   */
  promptGoToCell(suggestion: string, validate: (text: string) => string | null): Promise<string | null>;
  /** "Go to Line…": the same for a line number of a text sheet, seeded with the caret's. */
  promptGoToLine(
    caret: Pick<CaretPosition, 'line' | 'lines'>,
    validate: (text: string) => string | null,
  ): Promise<string | null>;
  /**
   * Format > Row Height…: ask for a row height in px (at 100% zoom),
   * seeded with `current`. Resolves with the height, `'auto'` for the
   * automatic height, or null when cancelled.
   */
  promptRowHeight(current: number): Promise<number | 'auto' | null>;
}

/** Rules attached to a range: filter, sort, data validation, conditional formatting, cell comments and links. */
export interface RangeDialogsPort
  extends CsvStepsDialogsPort, DefinedNamesPort, LinkDialogPort, TableDialogPort {
  /**
   * The accessible filter dialog for one column: conditions, AND/OR join,
   * the bounded searchable value list, and the header-row setting. Resolves
   * with the chosen action, or null when cancelled (nothing changes).
   */
  chooseFilter(
    input: FilterDialogInput,
    onApply?: ApplyHandler<FilterDialogResult>,
  ): Promise<FilterDialogResult | null>;
  /**
   * The header-row column menu: a small popover anchored beside a header
   * cell's filter button with sort buttons and a searchable value checklist.
   * Resolves with the chosen action, or null when dismissed (nothing changes).
   */
  chooseColumnMenu(input: ColumnMenuInput): Promise<ColumnMenuResult | null>;
  /**
   * The accessible sort dialog: compound sort keys (column + direction) and
   * the header-row setting. Resolves with the chosen action, or null when
   * cancelled (nothing changes).
   */
  chooseSort(
    input: SortDialogInput,
    onApply?: ApplyHandler<SortDialogResult>,
  ): Promise<SortDialogResult | null>;
  /**
   * The accessible data-validation dialog for the selected range: a rule
   * kind (a fixed list of choices, or a numeric range) and its parameters.
   * Resolves with the chosen action, or null when cancelled (nothing
   * changes).
   */
  chooseDataValidation(
    input: DataValidationDialogInput,
    onApply?: ApplyHandler<DataValidationDialogResult>,
  ): Promise<DataValidationDialogResult | null>;
  /** The panel that puts small charts in cells, or null when it was closed (nothing changes). */
  chooseSparklines(
    input: SparklinesDialogInput,
    onApply?: ApplyHandler<SparklinesDialogResult>,
  ): Promise<SparklinesDialogResult | null>;
  /**
   * The accessible conditional-formatting panel for the selected range and
   * the rules of its sheet: a rule of any kind and its parameters. Resolves
   * with the chosen action, or null when cancelled (nothing changes).
   */
  chooseConditionalFormat(
    input: ConditionalFormatDialogInput,
    onApply?: ApplyHandler<ConditionalFormatDialogResult>,
  ): Promise<ConditionalFormatDialogResult | null>;
  /**
   * The accessible cell-comment dialog for the active cell: a free-text note
   * independent of the cell's value. Resolves with the chosen action, or
   * null when cancelled (nothing changes).
   */
  chooseCellComment(input: CellCommentDialogInput): Promise<CellCommentDialogResult | null>;
  /**
   * A Data > Clean Up Values dialog: the tool's options, with a live count
   * and sample of the cells they would change. Resolves with the confirmed
   * options, or null when cancelled (nothing changes).
   */
  chooseCleanUp(input: CleanUpDialogInput): Promise<CleanUpChoice | null>;
  /** Edit > Lines > Indentation…: tabs or spaces, and how wide. Null when cancelled. */
  chooseIndentation(input: IndentationDialogInput): Promise<IndentationChoice | null>;
  /** Edit > Lines > Insert Numbers…: the text for each place. Null when cancelled. */
  chooseNumbers(places: NumberPlaces): Promise<string[] | null>;
  /** Remove Duplicate Rows: the columns to compare, with a live count. Null when cancelled. */
  chooseRemoveDuplicates(input: RemoveDuplicatesDialogInput): Promise<RemoveDuplicatesChoice | null>;
}

/** One place a worksheet or folder can go, in the Move to Folder dialog. */
export interface FolderPickerOption {
  /** The folder's id, or null for the top level. */
  id: string | null;
  name: string;
  /** Nesting depth, 0 for the top level and top-level folders. */
  depth: number;
}

/** What the Move to Folder dialog shows: what is moving, and where it can go. */
export interface FolderPickerInput {
  /** A worksheet or a folder is moving (sets the wording). */
  subject: 'sheet' | 'folder';
  /** The worksheet's or folder's name. */
  name: string;
  options: FolderPickerOption[];
  /** Where it is now (null = top level); preselected. */
  current: string | null;
}

/** Worksheet naming and deletion. */
export interface WorksheetDialogsPort {
  /**
   * Ask for a sheet folder's name (`create` for a new folder, `rename`).
   * `validate` returns an already-localized message for an unacceptable
   * name, or null. Resolves with the trimmed name, or null when cancelled.
   */
  promptFolderName(
    mode: 'create' | 'rename',
    current: string,
    validate: (name: string) => string | null,
  ): Promise<string | null>;
  /**
   * The Move to Folder dialog. Resolves with the chosen place (`folderId`
   * null = top level), or null when cancelled (nothing changes).
   */
  chooseFolder(input: FolderPickerInput): Promise<{ folderId: string | null } | null>;
  /**
   * The Show Hidden Sheets dialog: which of `sheets` to show again, with
   * `current` (the hidden sheet on screen, if any) already picked. Resolves
   * with the ids of the picked ones, or null when cancelled.
   */
  chooseHiddenSheets(
    sheets: readonly { id: string; name: string }[],
    current: string | null,
  ): Promise<string[] | null>;
  /**
   * The Tab Color dialog for the active worksheet: ready-made colors plus
   * any color, preselected from `current` (null when the tab has none).
   * Resolves with the chosen color, `'clear'` to remove it, or null when
   * cancelled (nothing changes).
   */
  chooseSheetTabColor(current: string | null): Promise<ColorDialogResult | null>;
  /**
   * Ask for a worksheet name when adding, renaming, or duplicating. `validate`
   * returns an already-localized error message for an unacceptable name (empty,
   * too long, duplicate, or containing a character the formula/file syntax
   * reserves) or null when it is acceptable, so the dialog can report the
   * problem inline instead of silently refusing. Resolves with the trimmed
   * name (and, for `mode === 'add'`, the chosen kind), or null when cancelled.
   *
   * `kindOptions` is supplied only for `mode === 'add'`: it renders a
   * worksheet-kind picker (grid/Markdown/JSON/YAML/text) alongside the name
   * field, defaulting to `kindOptions.initialKind`. Changing the picker calls
   * `suggestName(kind)` to refill the name field with that kind's default
   * name — but only while the user has not yet typed a name of their own, so
   * an intentional custom name is never clobbered by switching kinds.
   * `rename`/`duplicate` omit it; the resolved `kind` is meaningless there
   * and callers ignore it.
   */
  promptSheetName(
    mode: 'add' | 'rename' | 'duplicate',
    current: string,
    validate: (name: string) => string | null,
    kindOptions?: { initialKind: NewSheetKind; suggestName: (kind: NewSheetKind) => string },
  ): Promise<SheetNameResult | null>;
  /**
   * Confirm deleting a worksheet that holds content, a filter, or non-default
   * display settings. `referenceCount` is how many formulas elsewhere in the
   * workbook point at it and will become #REF!, so the warning is truthful.
   */
  confirmDeleteSheet(name: string, referenceCount: number, chartCount: number): Promise<boolean>;
}

/**
 * The Add/Rename/Duplicate Sheet dialog's answer. `fromCsv` means the user
 * chose to add sheets from CSV files instead (Add Sheet only).
 */
export interface SheetNameResult {
  name: string;
  kind: NewSheetKind;
  fromCsv?: true;
}

/** Panels and settings dialogs the command catalog opens directly. */
interface PanelsPort {
  openFindBar(replaceMode: boolean): void;
  findNext(direction: 1 | -1): void;
  /** Open a Help side panel (About by default). */
  showAbout(section?: HelpSection): void;
  /** Open the offline formula & function help panel. */
  showFormulaHelp(): void;
  /** Open the local, read-only SQL query panel (see `src/core/sql/engine.ts`). */
  showSqlQuery(input: SqlQueryDialogInput): Promise<void>;
  /** Open the pivot table panel: the active table, summarized into a new sheet (`src/core/pivot/index.ts`). */
  showPivot(input: PivotDialogInput): Promise<void>;
  /**
   * Edit local settings; returns the chosen values, or null when cancelled.
   * `lostIn` is the file's format when closing the file loses the display
   * settings of the file and its sheets, which the dialog then says.
   */
  chooseSettings(current: LocalSettings, lostIn: FormatWithoutSettings | null): Promise<LocalSettings | null>;
  /**
   * The workbook Timezone… dialog: pick an IANA zone from every zone the
   * runtime knows, with `current` preselected. `lostIn` is the file's format
   * when closing the file loses the choice, which the dialog then says.
   * Resolves with the chosen zone name, or null when cancelled (nothing changes).
   */
  chooseTimezone(current: string, lostIn: FormatWithoutSettings | null): Promise<string | null>;
  /**
   * The workbook Display language… dialog: pick `en` or `ja`, with `current`
   * preselected and `lostIn` as for {@link chooseTimezone}. Resolves with the
   * chosen language, or null when cancelled (nothing changes).
   */
  chooseDisplayLanguage(current: LocaleId, lostIn: FormatWithoutSettings | null): Promise<LocaleId | null>;
  /**
   * The Sheet ▸ File Version History… dialog: whether this file records a
   * snapshot on every successful save, the per-file retained-snapshot cap
   * override (`maxOverride`: `undefined` = default, `null` = unlimited, or an
   * explicit number), and the recorded snapshots themselves (oldest first) so
   * one can be restored. Resolves `{ kind: 'save', ... }` when the enabled
   * checkbox / cap setting is confirmed, `{ kind: 'restore', index }` when a
   * snapshot's Restore action is chosen, or null when cancelled or when
   * `file` is gone (nothing changes). Nothing can be chosen while another file
   * is shown, and Restore cannot be while `file` is protected. Never deletes
   * anything — clearing is `sheet.clearVersionHistory`.
   */
  chooseVersionHistory(
    current: boolean,
    maxOverride: number | null | undefined,
    history: readonly RsfHistorySnapshot[],
    file: PanelFile,
  ): Promise<VersionHistoryChoice | null>;
}

/** Grid view actions the command layer asks for; the UI moves the view, nothing else. */
export interface GridViewPort {
  /**
   * Scroll the grid so an object of `height` sheet pixels placed on this cell
   * is in view: its left edge at the left of the scrolled columns, and the
   * view moves vertically only as far as it must (its top goes to the top of
   * the view when it cannot fit). A phone uses it for a chart placed under the
   * data. Selects nothing and changes no cell. Optional: a UI without a grid
   * has nothing to scroll.
   */
  scrollObjectIntoView?(tab: Tab, row: number, col: number, height: number): void;
  /**
   * How many rows at the top stay in place while the grid scrolls (the frozen
   * rows, or the first row the grid keeps on screen by itself). They are drawn
   * over the sheet's objects, so a new object is placed below them. Optional:
   * a UI without a grid pins nothing.
   */
  pinnedRowCount?(tab: Tab): number;
}

/**
 * The UI surface the command layer talks to. Menu items, context menus,
 * keyboard shortcuts, and drag-and-drop all execute the same commands; the
 * commands drive dialogs and notifications only through this port, which
 * keeps the layer unit-testable without a DOM.
 */
export interface UiPort
  extends
    NotifyPort,
    FileDialogsPort,
    EditDialogsPort,
    RangeDialogsPort,
    FormatDialogsPort,
    CompareFilesPort,
    CsvTableDialogsPort,
    WorksheetDialogsPort,
    PanelsPort,
    GridViewPort {}
