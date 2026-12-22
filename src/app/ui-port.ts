// SPDX-License-Identifier: MIT
/**
 * The contract between the command layer and the UI (`UiPort`), plus the
 * input/result shapes of every dialog it drives. Types only: `src/app/`
 * depends on this interface, and `src/ui/` implements it (see `main.ts`),
 * which is what keeps the app layer from importing the UI layer. Re-exported
 * from `commands.ts` for existing importers.
 */
import type { DelimiterId } from '../core/csv/byte-csv-parser';
import type { MarkdownBlockKind } from '../core/markdown-block-kinds';
import type { BorderLineStyle, BorderSide, BorderWidth, NumberFormat } from '../core/workbook/cell-style';
import type { BorderPreset } from '../core/workbook/border-presets';
import type { DisplayLanguageId } from '../core/workbook/display-language';
import type { CsvExportOptions } from '../core/interchange/csv-export';
import type { OpenAsKind } from '../core/interchange/open-kind';
import type { EncodingId } from '../core/csv/encoding';
import type { ValidationRule } from '../core/workbook/data-validation';
import type { DiffOptions, DiffResult } from '../core/diff-engine';
import type { SqlQueryResult } from '../core/sql-engine';
import type { ColumnFilter } from '../core/workbook/filter';
import type { SortKey } from '../core/workbook/sort';
import type { NcrCellReport, SaveOptions, UnrepresentableCell } from '../core/csv/serializer';
import type { ValidationSummary } from '../core/csv/validation';
import type { RsfHistorySnapshot } from '../core/workbook/rsf-codec';
import type { AddSheetKind } from '../core/workbook/grid-paper';
import type { Tab } from './state';
import type { LocaleId } from './i18n';
import type { ConditionalFormatDialogInput, ConditionalFormatDialogResult } from './conditional-format-port';
import type { PivotDialogInput } from './pivot-port';
import type { CleanUpChoice, CleanUpDialogInput } from './clean-up-port';
import type { RemoveDuplicatesChoice, RemoveDuplicatesDialogInput } from './remove-duplicates-port';
import type { CsvStepsDialogsPort } from './csv-steps-port';

export type * from './conditional-format-port';
export type * from './pivot-port';
export type * from './clean-up-port';
export type * from './remove-duplicates-port';
export type * from './csv-steps-port';
import type { SqlRunOutcome, SqlSource } from './commands/sql';
import type { DiffRunOutcome, DiffTabOption } from './commands/diff';
import type { FlashFillPreview } from './commands/fill';
import type { LocalSettings } from './settings';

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
 * Everything the two-tab compare dialog needs. `currentTabName` is always the
 * active tab (fixed for the dialog's lifetime); `tabs` lists every other open
 * tab, pickable as the baseline ("before") side — see `src/core/diff-engine.ts`
 * and `src/app/commands/diff.ts` for the engine and adapter.
 */
export interface DiffDialogInput {
  currentTabName: string;
  /** Column names for the active (current) tab, for the key/compare pickers. */
  currentColumns: string[];
  tabs: DiffTabOption[];
  /** Column names for a candidate baseline tab, by id. */
  columnsForTab: (tabId: string) => string[];
  runDiff: (baselineTabId: string, options: DiffOptions) => DiffRunOutcome;
  /** Export the shown diff rows as a CSV file. Returns false if the user cancels the save. */
  exportCsv: (result: DiffResult) => Promise<boolean>;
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
  | 'fill'
  | 'command'
  | 'validation'
  | 'conditionalFormat'
  | 'comment'
  | 'move';

/**
 * Resolution of the Sheet ▸ File Version History… dialog (see
 * `UiPort.chooseVersionHistory`): either the enabled/cap settings were
 * confirmed, or a specific snapshot's Restore action was chosen.
 */
/** What the edited-cells list was closed with: save the file, or go to one of the cells. */
export type CsvChangesChoice =
  { kind: 'save' } | { kind: 'record' } | { kind: 'goTo'; row: number; col: number };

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

/** One row of the File > Open Recent… list (see `chooseRecentFile`). */
export interface RecentFileChoice {
  id: string;
  name: string;
  /** Epoch milliseconds of the last open or save. */
  openedAt: number;
  /** A file on this device, or one in Google Drive (listed apart). */
  where: 'device' | 'drive';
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

/**
 * Everything the data-validation dialog needs to edit the selected range's
 * rule — mirrors `SortDialogInput`.
 */
export interface DataValidationDialogInput {
  /** Human-readable A1 range the rule would apply to, e.g. "A1:A20". */
  rangeLabel: string;
  /** The rule already covering this exact range (or these whole columns), or null when creating one. */
  existing: ValidationRule | null;
  /** Whether the existing rule makes its cells required. */
  required?: boolean;
  /**
   * The whole-column choice: the selected columns' label (e.g. "B:C"),
   * whether the rule starts as a column rule, and whether it skips a header row.
   */
  columns?: { label: string; checked: boolean; headerRow: boolean };
}

/**
 * What the data-validation dialog resolved to (null = cancelled, nothing
 * changes). `columns` is set when the rule covers the selected columns to the
 * last row (a column rule), starting below the header row when `headerRow`.
 */
export type DataValidationDialogResult =
  | { action: 'apply'; rule: ValidationRule; required?: boolean; columns?: { headerRow: boolean } }
  | { action: 'clear' };

/** Everything the cell-comment dialog needs to edit the active cell's comment. */
export interface CellCommentDialogInput {
  /** Human-readable A1 label of the target cell, e.g. "B3". */
  cellLabel: string;
  /** The comment already on this cell, or null when adding a new one. */
  existing: string | null;
}

/** What the cell-comment dialog resolved to (null = cancelled, nothing changes). */
export type CellCommentDialogResult = { action: 'apply'; text: string } | { action: 'clear' };

/** What the Text/Background Color dialog resolved to (null = cancelled, nothing changes). */
export type ColorDialogResult = { action: 'apply'; color: string } | { action: 'clear' };

/**
 * What the Borders dialog resolved to (null = cancelled, nothing changes):
 * either every side's next state for each selected cell (`'apply'`), or a
 * preset drawn across the selected range (`'preset'`: its outline, the
 * lines inside it, one edge, every line, or none).
 */
export type BordersDialogResult =
  | {
      action: 'apply';
      sides: Partial<Record<BorderSide, string | null>>;
      /** Line style/width applied to every side being set (checked) by this apply. */
      lineStyle: BorderLineStyle;
      width: BorderWidth;
    }
  | {
      action: 'preset';
      preset: BorderPreset;
      color: string;
      lineStyle: BorderLineStyle;
      width: BorderWidth;
    };

/**
 * What the Font dialog resolved to (null = cancelled, nothing changes): the
 * selection's font family and size in points, each null to go back to the
 * sheet's own.
 */
export interface FontDialogResult {
  fontFamily: string | null;
  fontSize: number | null;
}

/** What the Number Format dialog resolved to (null = cancelled, nothing changes). */
export type NumberFormatDialogResult = { action: 'apply'; format: NumberFormat } | { action: 'clear' };

/** What the Number Format dialog's date preview draws: the cell's date, and the workbook's weekday language. */
export interface NumberFormatDatePreview {
  /** The top-left selected cell's date serial (its number, or the date its text names), or null. */
  sample: number | null;
  /** The workbook's language for weekday names (`TEXT()`'s, File > This File > Date and Weekday Language…). */
  language: DisplayLanguageId;
}

/** Non-blocking notices, simple message/confirm dialogs, and the busy indicator — the feedback every flow uses. */
export interface NotifyPort {
  confirm(title: string, message: string, okLabel: string, cancelLabel: string): Promise<boolean>;
  /**
   * Ask in the protection banner, not a dialog, to start editing the protected `tab` (design system
   * D-57). False on Esc, any other key or press, or another document; the caller turns protection off.
   */
  requestEditing(tab: Tab): Promise<boolean>;
  showMessage(title: string, message: string): Promise<void>;
  /** Show what a conversion between file formats changed or left out, until it is closed. */
  showLossReport(report: LossReport): Promise<void>;
  /**
   * Show a notice. With `undoable`, the change it reports (that tab's latest) can be undone from the
   * notice itself until something else changes.
   */
  notify(text: string, kind: 'info' | 'warn' | 'error', undoable?: Tab): void;
  /**
   * Show or hide the busy/loading indicator. `label` is already-localized
   * text describing the current operation; `null` hides the indicator.
   * `progress` is a real completion percentage (0-100) when the caller has
   * one to report — it shows a determinate progress bar in place of the
   * indeterminate spinner. Omit it when no honest percentage exists.
   */
  setBusy(label: string | null, progress?: number | null): void;
}

/** Opening, saving, converting, exporting and reopening files. */
export interface FileDialogsPort {
  confirmValidation(name: string, summary: ValidationSummary): Promise<boolean>;
  confirmUnsaved(names: string[]): Promise<'save' | 'discard' | 'cancel'>;
  /**
   * The file `name` was changed on disk (another browser tab or app) after
   * this tab opened or last saved it. Overwrite it anyway, save to a
   * different file instead, or cancel the save.
   */
  confirmChangedOnDisk(name: string): Promise<'overwrite' | 'saveAs' | 'cancel'>;
  chooseSaveOptions(tab: Tab, downloadNote: string | null): Promise<SaveOptions | null>;
  /**
   * The edited cells of a CSV file, each with its value before and after,
   * and what a save keeps (encoding, line endings, the other cells' bytes).
   * Resolves with Save, Save and Make Change Record, a cell to go to, or null when closed. With
   * `exportList`, the list offers to write itself to a CSV file, staying
   * open: it resolves with the line to show after it, or null when cancelled.
   */
  reviewCsvChanges(tab: Tab, exportList?: () => Promise<string | null>): Promise<CsvChangesChoice | null>;
  /** Save and Make Change Record…: ask for the note, the values and the heading row of `name`'s record, or null. */
  askChangeRecord(name: string): Promise<import('../core/csv/change-record').ChangeRecordOptions | null>;
  /** The saved file's record is ready: `write` saves it as `record`, called in a click; resolves when closed. */
  offerChangeRecord(name: string, record: string, write: () => Promise<string | null>): Promise<void>;
  /** The Check Import result the panel shows for `tab`'s file as it is now, or null. */
  importCheckSummary(tab: Tab): import('../core/csv/change-record').ChangeRecordCheck | null;
  /**
   * Ask for the filename to create in Google Drive, preselected with
   * `suggested`. Resolves with the chosen name, or null when cancelled.
   */
  promptDriveName(suggested: string): Promise<string | null>;
  /**
   * Ask for the password of an encrypted `.rsf` file named `name`. `retry` says
   * the last password was refused. Resolves to the password as typed (not
   * trimmed), or null when cancelled.
   */
  promptRsfPassword(name: string, retry: boolean): Promise<string | null>;
  /**
   * Ask for a new password, to encrypt the `.rsf` file named `name`. The
   * password is typed twice and checked before it is accepted. Resolves to the
   * password as typed (not trimmed), or null when cancelled.
   */
  promptNewRsfPassword(name: string): Promise<string | null>;
  confirmUnrepresentable(encodingLabel: string, cells: UnrepresentableCell[]): Promise<boolean>;
  notifyNcr(reports: NcrCellReport[]): Promise<void>;
  confirmUndecodableEdit(cells: Array<{ row: number; col: number }>): Promise<boolean>;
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
  chooseRecentFile(entries: RecentFileChoice[]): Promise<string | 'clear' | null>;
  /** Explain and confirm the explicit CSV -> RSF conversion. */
  confirmConvert(reason: ConvertReason, name: string): Promise<boolean>;
  /** Explain that a spreadsheet document is saved as .rsf (per-tab, once). */
  explainRsfSave(name: string): Promise<boolean>;
  /**
   * The CSV export options dialog: explains the lossy conversion and lets the
   * user choose encoding, delimiter, quoting, line endings, and BOM
   * behavior. `currentDelimiter` is the source document's own delimiter,
   * shown as the "keep" choice's effective value. Resolving with options
   * *is* the explicit confirmation; null cancels the export.
   */
  chooseExportCsv(name: string, currentDelimiter: DelimiterId): Promise<CsvExportOptions | null>;
  /**
   * Choose which worksheet a multi-worksheet workbook exports to CSV. CSV holds
   * exactly one worksheet, so the choice is always explicit — the export never
   * silently takes the active worksheet. Resolves with the worksheet id, or
   * null when cancelled.
   */
  chooseExportSheet(sheets: Array<{ id: string; name: string }>, currentId: string): Promise<string | null>;
  /**
   * Explain and confirm the lossy XLSX export: calculated values only, no
   * formulas or formatting. Unlike CSV, every worksheet is included, so there
   * is no worksheet picker. Resolving true is the explicit confirmation to
   * proceed; false cancels and leaves the document untouched.
   */
  confirmExportXlsx(name: string): Promise<boolean>;
  /**
   * Explain and confirm the lossy JSON export: calculated values only, one
   * worksheet (see `chooseExportSheet`). Resolving true is the explicit
   * confirmation to proceed; false cancels and leaves the document untouched.
   */
  confirmExportJson(name: string): Promise<boolean>;
  /**
   * Warn that saving now will drop the oldest recorded version-history
   * snapshot because this file's retained-snapshot cap (`max`) has been
   * reached (Sheet ▸ File Version History…), shown before the save happens.
   * Carries a "don't show again" checkbox (default off) whose choice is
   * persisted locally (`app/settings.ts`'s `setSuppressHistoryCapWarning`),
   * never written into the file. Resolves true to proceed with the save,
   * false to cancel it.
   */
  confirmHistoryCapExceeded(name: string, max: number): Promise<boolean>;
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
  /**
   * Format > Row Height…: ask for a row height in px (at 100% zoom),
   * seeded with `current`. Resolves with the height, `'auto'` for the
   * automatic height, or null when cancelled.
   */
  promptRowHeight(current: number): Promise<number | 'auto' | null>;
}

/** Rules attached to a range: filter, sort, data validation, conditional formatting and cell comments. */
export interface RangeDialogsPort extends CsvStepsDialogsPort {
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
  /**
   * The accessible conditional-formatting dialog for the selected range: a
   * rule kind (a value comparison, duplicate highlighting, or a two-color
   * scale) and its parameters. Resolves with the chosen action, or null when
   * cancelled (nothing changes).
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
  /** Remove Duplicate Rows: the columns to compare, with a live count. Null when cancelled. */
  chooseRemoveDuplicates(input: RemoveDuplicatesDialogInput): Promise<RemoveDuplicatesChoice | null>;
}

/** Cell formatting pickers. */
export interface FormatDialogsPort {
  /**
   * Text Color: a color picker preselected from `current` (null when the
   * selection has none, or is mixed). Resolves with the chosen color,
   * `'clear'` to remove it, or null when closed (nothing changes).
   */
  chooseTextColor(current: string | null): Promise<ColorDialogResult | null>;
  /** Background Color — see {@link chooseTextColor}. */
  chooseBackgroundColor(current: string | null): Promise<ColorDialogResult | null>;
  /**
   * The Borders dialog: a preset to draw across the selection (outline,
   * inside lines, one edge, all, none) with a color, line style and width
   * preselected from `current`. Each choice is applied through `onApply` at
   * once; resolves null when closed.
   */
  chooseBorders(
    current: Partial<Record<BorderSide, string>>,
    currentLineStyle: BorderLineStyle | null,
    currentWidth: BorderWidth | null,
    onApply?: ApplyHandler<BordersDialogResult>,
  ): Promise<BordersDialogResult | null>;
  /**
   * The Number Format dialog: kind (number/percent/currency/date), decimal
   * places, thousands separator, (for currency) a symbol and (for a date) a
   * date code, preselected from `current` (null when the selection has
   * none, or is mixed). A preview shows `sample` (the top-left selected
   * cell's number, null when it holds none) in the chosen format, or for a
   * date `dates.sample`, in `dates.language`. Resolves with the chosen
   * format, `'clear'` to remove it, or null when closed (nothing changes).
   */
  chooseNumberFormat(
    current: NumberFormat | null,
    sample?: number | null,
    dates?: NumberFormatDatePreview,
  ): Promise<NumberFormatDialogResult | null>;
  /**
   * The Font dialog: a font family and a size, preselected from `current`
   * (the top-left selected cell's). Resolves with the choice, or null when
   * closed (nothing changes).
   */
  chooseFont(current: FontDialogResult): Promise<FontDialogResult | null>;
  /** Format > Markdown > Paragraph Type…: a small list under the button, `current` marked. Null: closed. */
  chooseMarkdownBlockKind(current: MarkdownBlockKind | null): Promise<MarkdownBlockKind | null>;
  /**
   * Insert > Link…: the address for the selected text, `current` filled in
   * when it is a link already. An empty string takes the link off; null: closed.
   */
  chooseMarkdownLink(current: string): Promise<string | null>;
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
    kindOptions?: { initialKind: AddSheetKind; suggestName: (kind: AddSheetKind) => string },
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
  kind: AddSheetKind;
  fromCsv?: true;
}

/** Panels and settings dialogs the command catalog opens directly. */
interface PanelsPort {
  openFindBar(replaceMode: boolean): void;
  findNext(direction: 1 | -1): void;
  /** Open a Help side panel: About (the default), Keyboard Shortcuts, Getting Started, or Terms and How It Works. */
  showAbout(section?: 'about' | 'shortcuts' | 'gettingStarted' | 'terms'): void;
  /** Open the offline formula & function help panel. */
  showFormulaHelp(): void;
  /** Open the local, read-only SQL query panel (see `src/core/sql-engine.ts`). */
  showSqlQuery(input: SqlQueryDialogInput): Promise<void>;
  /** Open the local, read-only two-tab compare panel (see `src/core/diff-engine.ts`). */
  showDiff(input: DiffDialogInput): Promise<void>;
  /** Open the local pivot table panel: summarize the active table into a new sheet (see `src/core/pivot.ts`). */
  showPivot(input: PivotDialogInput): Promise<void>;
  /** Edit local settings; returns the chosen values, or null when cancelled. */
  chooseSettings(current: LocalSettings): Promise<LocalSettings | null>;
  /**
   * The workbook Timezone… dialog: pick an IANA zone from every zone the
   * runtime knows, with `current` preselected. Resolves with the chosen zone
   * name, or null when cancelled (nothing changes).
   */
  chooseTimezone(current: string): Promise<string | null>;
  /**
   * The workbook Display language… dialog: pick `en` or `ja`, with `current`
   * preselected. Resolves with the chosen language, or null when cancelled
   * (nothing changes).
   */
  chooseDisplayLanguage(current: LocaleId): Promise<LocaleId | null>;
  /**
   * The Sheet ▸ File Version History… dialog: whether this file records a
   * snapshot on every successful save, the per-file retained-snapshot cap
   * override (`maxOverride`: `undefined` = default, `null` = unlimited, or an
   * explicit number), and the recorded snapshots themselves (oldest first) so
   * one can be restored. Resolves `{ kind: 'save', ... }` when the enabled
   * checkbox / cap setting is confirmed, `{ kind: 'restore', index }` when a
   * snapshot's Restore action is chosen, or null when cancelled (nothing
   * changes). Never deletes anything — clearing is `sheet.clearVersionHistory`.
   */
  chooseVersionHistory(
    current: boolean,
    maxOverride: number | null | undefined,
    history: readonly RsfHistorySnapshot[],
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
    WorksheetDialogsPort,
    PanelsPort,
    GridViewPort {}
