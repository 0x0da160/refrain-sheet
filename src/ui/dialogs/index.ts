// SPDX-License-Identifier: MIT
import type { CommandId } from '../../app/commands';
import type { Tab } from '../../app/state';
import type {
  ApplyHandler,
  BordersDialogResult,
  CellCommentDialogInput,
  CellCommentDialogResult,
  CleanUpChoice,
  CleanUpDialogInput,
  ColumnMenuInput,
  ColumnMenuResult,
  ColorDialogResult,
  ConditionalFormatDialogInput,
  ConditionalFormatDialogResult,
  ConvertReason,
  CsvStepsBatchChoice,
  CsvStepsBatchDialogInput,
  CsvStepsBatchResultInput,
  CsvStepsResultInput,
  CsvStepsRunChoice,
  CsvStepsRunDialogInput,
  CsvStepsSaveChoice,
  CsvStepsSaveDialogInput,
  DataValidationDialogInput,
  DataValidationDialogResult,
  FilterDialogInput,
  FilterDialogResult,
  FlashFillPreview,
  FontDialogResult,
  ImportFixDialogInput,
  NumberFormatDatePreview,
  NumberFormatDialogResult,
  PivotDialogInput,
  RangeMoveConfirmInput,
  RecentFileChoice,
  RemoveDuplicatesChoice,
  RemoveDuplicatesDialogInput,
  UnsoundRowsInput,
  SortDialogInput,
  SortDialogResult,
  SqlQueryDialogInput,
  VersionHistoryChoice,
  WorkbookReplaceConfirmInput,
} from '../../app/commands';
import type {
  AddColumnsDialogInput,
  FileJoinDialogInput,
  FileSplitDialogInput,
  AfterFailedSave,
  FailedSave,
  FormatWithoutSettings,
  LargeOpen,
  PanelFile,
  PasswordRefusal,
  SparklinesDialogInput,
  SparklinesDialogResult,
  SplitColumnDialogInput,
} from '../../app/ports/ui-port';
import type { IndentationChoice, IndentationDialogInput, NumberPlaces } from '../../app/ports/source-port';
import { CircleHelp, Undo2 } from 'lucide';
import { t, type LocaleId } from '../../app/i18n';
import { joinNames } from '../../app/list-text';
import type { DelimiterId } from '../../core/csv/byte-csv-parser';
import type { LookupOptions } from '../../core/csv/column-lookup';
import type { SplitOptions } from '../../core/csv/split-column';
import type { FileSplit } from '../../core/csv/split-file';
import type {
  BorderDash,
  BorderLineStyle,
  BorderSide,
  BorderWidth,
  NumberFormat,
} from '../../core/workbook/cell/style';
import type { CsvExportOptions } from '../../core/interchange/csv-export';
import type { EncodingId } from '../../core/csv/encoding';
import type { OpenAsKind } from '../../core/interchange/open-kind';
import type { RsfHistorySnapshot } from '../../core/rsf/history';
import type { NcrCellReport, SaveOptions, UnrepresentableCell } from '../../core/csv/serializer';
import type { ValidationSummary } from '../../core/csv/validation';
import type { NewSheetKind } from '../../core/workbook/grid-paper';
import type { CaretPosition } from '../../core/text-editing';
import type {
  CsvChangesChoice,
  FolderPickerInput,
  HelpSection,
  LossReport,
  SheetNameResult,
  XlsxExportChoice,
  XlsxSaveQuestion,
} from '../../app/ports/ui-port';
import { openColumnMenu } from '../column-menu';
import { chooseFolder, promptFolderName } from './sheet-folders';
import { chooseHiddenSheets } from './hidden-sheets';
import { callout } from '../callout';
import { textButton } from '../components/button';
import { el } from '../dom';
import { formattedParagraph, tFormatted, tFormattedParagraph } from '../formatted-text';
import { AppSettingsDialogs } from './app-settings';
import { FileIoDialogs } from './file-io';
import { chooseSaveOptions } from './save-options';
import type { RecordSubject } from '../../app/ports/change-record-port';
import type { ChangeRecordOptions } from '../../core/csv/change-record';
import { reviewCsvChanges, type ImportCheckStatus } from './csv/changes';
import { askChangeRecord, offerChangeRecord } from './change-record';
import { chooseCleanUp } from './clean-up';
import { chooseIndentation } from './indentation';
import { chooseNumbers } from './insert-numbers';
import { chooseRemoveDuplicates } from './remove-duplicates';
import { chooseAddColumns } from './csv/add-columns';
import { confirmFileJoin } from './csv/join-files';
import { chooseSplitColumn } from './csv/split-column';
import { chooseFileSplit } from './csv/split-file';
import { problemTable, showUnsoundRows } from './csv/unsound-rows';
import { chooseCsvStepsToRun, chooseCsvStepsToSave, showCsvStepsResult } from './csv/steps';
import { chooseCsvStepsForFiles, showCsvStepsBatchResult } from './csv/steps-batch';
import { confirmImportFix } from './import-fix';
import { showLossReport } from './loss-report';
import { chooseXlsxSave } from './xlsx-save';
import { confirmLargeOpen } from './large-open';
import { chooseAfterFailedSave } from './save-failed';
import { chooseConditionalFormat } from './conditional-format';
import { chooseSparklines } from './sparklines';
import { FormatDialogs } from './format';
import { chooseNumberFormat } from './number-format';
import { chooseFont } from './font';
import { FilterDialog } from './filter';
import {
  showAboutPanel,
  showFormulaHelpPanel,
  showGettingStartedPanel,
  showJsonTableHelpPanel,
  showShortcutsPanel,
  showTermsPanel,
} from './help-panels';
import { showReleaseNotesPanel } from './release-notes';
import { RangeRuleDialogs } from './range-rule';
import { SheetOpsDialogs } from './sheet-ops';
import { SqlQueryDialogs } from './sql';
import { chooseVersionHistoryPanel } from './version-history-panel';
import { PivotDialogs } from './pivot';
import { atStart, dialogButton, openDialog } from './shared';
import type { LocalSettings } from '../../app/settings';

export class Dialogs {
  /** Runs a command from a button in a help text. The app sets it once its commands exist. */
  run: (id: CommandId) => void = () => {};
  private readonly appSettings = new AppSettingsDialogs();
  private readonly fileIo = new FileIoDialogs();
  private readonly sheetOps = new SheetOpsDialogs();
  private readonly filterDialog = new FilterDialog();
  private readonly ruleDialogs = new RangeRuleDialogs();
  private readonly format = new FormatDialogs();
  private readonly sqlQuery = new SqlQueryDialogs();
  private readonly pivot = new PivotDialogs();

  confirmValidation(name: string, summary: ValidationSummary): Promise<boolean> {
    return openDialog(
      t('dialog.validation.title'),
      false,
      (body, buttons, close) => {
        body.append(
          tFormattedParagraph('dialog.validation.intro', { name }),
          ...problemTable(summary.diagnostics),
        );
        buttons.append(
          dialogButton(t('dialog.validation.cancel'), false, false, () => close(false)),
          dialogButton(t('dialog.validation.openAnyway'), true, true, () => close(true)),
        );
      },
      'lg',
    );
  }

  confirmUnsaved(names: string[]): Promise<'save' | 'discard' | 'cancel'> {
    return openDialog<'save' | 'discard' | 'cancel'>(
      t('dialog.unsaved.title'),
      'cancel',
      (body, buttons, close) => {
        body.append(
          names.length === 1
            ? tFormattedParagraph('dialog.unsaved.messageOne', { name: names[0] })
            : tFormattedParagraph('dialog.unsaved.messageMany', { n: names.length, names: joinNames(names) }),
        );
        buttons.append(
          atStart(
            dialogButton(
              names.length === 1 ? t('dialog.unsaved.discard') : t('dialog.unsaved.discardAll'),
              false,
              false,
              () => close('discard'),
            ),
          ),
          dialogButton(t('dialog.unsaved.cancel'), false, false, () => close('cancel')),
          dialogButton(t('dialog.unsaved.save'), true, true, () => close('save')),
        );
      },
      // Three buttons do not fit one row of a small dialog (D-50).
      'md',
    );
  }

  confirmChangedOnDisk(name: string): Promise<'overwrite' | 'saveAs' | 'cancel'> {
    return this.confirmChanged(name, 'changedOnDisk');
  }

  confirmChangedOnDrive(name: string): Promise<'overwrite' | 'saveAs' | 'cancel'> {
    return this.confirmChanged(name, 'changedOnDrive');
  }

  private confirmChanged(
    name: string,
    where: 'changedOnDisk' | 'changedOnDrive',
  ): Promise<'overwrite' | 'saveAs' | 'cancel'> {
    return openDialog<'overwrite' | 'saveAs' | 'cancel'>(
      t(`dialog.${where}.title`),
      'cancel',
      (body, buttons, close) => {
        body.append(tFormattedParagraph(`dialog.${where}.message`, { name }));
        buttons.append(
          atStart(dialogButton(t('dialog.changedOnDisk.overwrite'), false, false, () => close('overwrite'))),
          dialogButton(t('dialog.changedOnDisk.cancel'), false, true, () => close('cancel')),
          dialogButton(t(`dialog.${where}.saveAs`), true, false, () => close('saveAs')),
        );
      },
      // Three buttons do not fit one row of a small dialog (D-50).
      'md',
    );
  }

  /** See `large-open.ts`. */
  confirmLargeOpen(file: LargeOpen): Promise<'open' | 'saveAndOpen' | 'cancel'> {
    return confirmLargeOpen(file);
  }

  /** See `save-failed.ts`. */
  chooseAfterFailedSave(failed: FailedSave): Promise<AfterFailedSave> {
    return chooseAfterFailedSave(failed);
  }

  promptDriveName(suggested: string): Promise<string | null> {
    return this.fileIo.promptDriveName(suggested);
  }

  promptFilePassword(name: string, refused: PasswordRefusal | null): Promise<string | null> {
    return this.fileIo.promptFilePassword(name, refused);
  }

  promptNewRsfPassword(name: string): Promise<string | null> {
    return this.fileIo.promptNewRsfPassword(name);
  }

  chooseSaveOptions(tab: Tab, downloadNote: string | null): Promise<SaveOptions | null> {
    return chooseSaveOptions(tab, downloadNote);
  }

  reviewCsvChanges(
    tab: Tab,
    exportList?: () => Promise<string | null>,
    check: ImportCheckStatus | null = null,
  ): Promise<CsvChangesChoice | null> {
    return reviewCsvChanges(tab, exportList, check);
  }

  /** What goes in a change record (`change-record.ts`). */
  askChangeRecord(subject: RecordSubject): Promise<ChangeRecordOptions | null> {
    return askChangeRecord(subject);
  }

  /** A change record (`change-record.ts`), ready to save. */
  offerChangeRecord(...args: Parameters<typeof offerChangeRecord>): Promise<void> {
    return offerChangeRecord(...args);
  }

  confirmUnrepresentable(
    encodingLabel: string,
    cells: UnrepresentableCell[] | { chars: string[] },
  ): Promise<boolean> {
    return this.fileIo.confirmUnrepresentable(encodingLabel, cells);
  }

  notifyNcr(reports: NcrCellReport[]): Promise<void> {
    return this.fileIo.notifyNcr(reports);
  }

  confirmUndecodableEdit(cells: Array<{ row: number; col: number }>): Promise<boolean> {
    return this.fileIo.confirmUndecodableEdit(cells);
  }

  /** See `FileIoDialogs.confirmJsonlTypeChange`. */
  confirmJsonlTypeChange(cells: Array<{ row: number; col: number }>): Promise<boolean> {
    return this.fileIo.confirmJsonlTypeChange(cells);
  }

  chooseReopen(tab: Tab): Promise<{ encoding: EncodingId; delimiter: DelimiterId } | null> {
    return this.fileIo.chooseReopen(tab);
  }

  chooseFileType(name: string, purpose: 'open' | 'reopen'): Promise<OpenAsKind | null> {
    return this.fileIo.chooseFileType(name, purpose);
  }

  /** Explain and confirm the explicit CSV -> RSF spreadsheet conversion. See `FileIoDialogs.confirmConvert`. */
  confirmConvert(reason: ConvertReason, name: string, losesPassword?: boolean): Promise<boolean> {
    return this.fileIo.confirmConvert(reason, name, losesPassword);
  }

  /** Explain that spreadsheet documents are saved in the .rsf format. See `FileIoDialogs.explainRsfSave`. */
  explainRsfSave(name: string): Promise<boolean> {
    return this.fileIo.explainRsfSave(name);
  }

  chooseExportCsv(name: string, currentDelimiter: DelimiterId): Promise<CsvExportOptions | null> {
    return this.fileIo.chooseExportCsv(name, currentDelimiter);
  }

  /** See `FileIoDialogs.chooseExportTsv`. */
  chooseExportTsv(name: string): Promise<CsvExportOptions | null> {
    return this.fileIo.chooseExportTsv(name);
  }

  /** Explain the XLSX export and ask how to write it. See `FileIoDialogs.chooseExportXlsx`. */
  chooseExportXlsx(name: string, workbook: boolean): Promise<XlsxExportChoice | null> {
    return this.fileIo.chooseExportXlsx(name, workbook);
  }

  /** See `chooseXlsxSave` (`xlsx-save.ts`): what a save into an `.xlsx` file would leave out. */
  chooseXlsxSave(question: XlsxSaveQuestion): Promise<'xlsx' | 'rsf' | null> {
    return chooseXlsxSave(question);
  }

  /** Explain and confirm the lossy JSON export. See `FileIoDialogs.confirmExportJson`. */
  confirmExportJson(name: string): Promise<boolean> {
    return this.fileIo.confirmExportJson(name);
  }

  /** The same for a JSONL export. See `FileIoDialogs.confirmExportJsonl`. */
  confirmExportJsonl(name: string): Promise<boolean> {
    return this.fileIo.confirmExportJsonl(name);
  }

  /**
   * The Flash Fill preview: the inferred operation, the affected range, the
   * change/overwrite counts, and a bounded before/after sample table. The
   * native <dialog> provides the focus trap and Escape-to-cancel; applying
   * requires pressing the explicit Apply button. All content is text-only.
   */
  confirmFlashFill(preview: FlashFillPreview): Promise<boolean> {
    return openDialog(
      t('dialog.flashFill.title'),
      false,
      (body, buttons, close) => {
        body.append(el('p', { text: t('dialog.flashFill.op', { desc: preview.description }) }));
        body.append(
          el('p', {
            text: t('dialog.flashFill.summary', { range: preview.range, n: preview.changeCount }),
          }),
        );
        if (preview.overwriteCount > 0) {
          body.append(
            callout(
              'warning',
              tFormatted('dialog.flashFill.overwriteWarning', { n: preview.overwriteCount }),
            ),
          );
        }
        const table = el('table', { className: 'data-table' });
        table.append(
          el('thead', {}, [
            el('tr', {}, [
              el('th', { text: t('dialog.flashFill.col.cell') }),
              el('th', { text: t('dialog.flashFill.col.before') }),
              el('th', { text: t('dialog.flashFill.col.after') }),
            ]),
          ]),
        );
        const tbody = el('tbody');
        for (const row of preview.sample) {
          tbody.append(
            el('tr', {}, [
              el('td', { text: row.cell }),
              el('td', { text: row.before }),
              el('td', { text: row.after }),
            ]),
          );
        }
        table.append(tbody);
        body.append(table);
        if (preview.changeCount > preview.sample.length) {
          body.append(
            el('p', {
              className: 'dialog-note',
              text: t('dialog.flashFill.sampleNote', { n: preview.changeCount - preview.sample.length }),
            }),
          );
        }
        body.append(callout('tip', tFormatted('dialog.flashFill.note'), Undo2));
        buttons.append(
          dialogButton(t('dialog.flashFill.cancel'), false, true, () => close(false)),
          dialogButton(t('dialog.flashFill.apply'), true, false, () => close(true)),
        );
      },
      'lg',
    );
  }

  chooseFilter(
    input: FilterDialogInput,
    onApply?: ApplyHandler<FilterDialogResult>,
  ): Promise<FilterDialogResult | null> {
    return this.filterDialog.chooseFilter(input, onApply);
  }

  /** The header-row column menu popover — see `src/ui/column-menu.ts`. */
  chooseColumnMenu(input: ColumnMenuInput): Promise<ColumnMenuResult | null> {
    return openColumnMenu(input);
  }

  chooseSort(
    input: SortDialogInput,
    onApply?: ApplyHandler<SortDialogResult>,
  ): Promise<SortDialogResult | null> {
    return this.ruleDialogs.chooseSort(input, onApply);
  }

  chooseDataValidation(
    input: DataValidationDialogInput,
    onApply?: ApplyHandler<DataValidationDialogResult>,
  ): Promise<DataValidationDialogResult | null> {
    return this.ruleDialogs.chooseDataValidation(input, onApply);
  }

  chooseCellComment(input: CellCommentDialogInput): Promise<CellCommentDialogResult | null> {
    return this.ruleDialogs.chooseCellComment(input);
  }

  /** A Data > Clean Up Values dialog — see `chooseCleanUp` (`./clean-up.ts`). */
  chooseCleanUp(input: CleanUpDialogInput): Promise<CleanUpChoice | null> {
    return chooseCleanUp(input);
  }

  /** Edit > Lines > Indentation… — see `chooseIndentation` (`./indentation.ts`). */
  chooseIndentation(input: IndentationDialogInput): Promise<IndentationChoice | null> {
    return chooseIndentation(input);
  }

  /** Edit > Lines > Insert Numbers… — see `chooseNumbers` (`./insert-numbers.ts`). */
  chooseNumbers(places: NumberPlaces): Promise<string[] | null> {
    return chooseNumbers(places);
  }

  /** Why the columns of a CSV file cannot be changed (`./csv/unsound-rows.ts`). */
  showUnsoundRows(input: UnsoundRowsInput): Promise<{ row: number } | 'convert' | null> {
    return showUnsoundRows(input);
  }

  /** Split Column… (`./csv/split-column.ts`). */
  chooseSplitColumn(input: SplitColumnDialogInput): Promise<SplitOptions | null> {
    return chooseSplitColumn(input);
  }

  /** Add Columns from Another CSV… (`./csv/add-columns.ts`). */
  chooseAddColumns(input: AddColumnsDialogInput): Promise<LookupOptions | null> {
    return chooseAddColumns(input);
  }

  /** Split CSV File… (`./csv/split-file.ts`). */
  chooseFileSplit(input: FileSplitDialogInput): Promise<FileSplit | null> {
    return chooseFileSplit(input);
  }

  /** Join CSV Files… (`./csv/join-files.ts`). */
  confirmFileJoin(input: FileJoinDialogInput): Promise<{ headerRow: boolean } | null> {
    return confirmFileJoin(input);
  }

  /** Remove Duplicate Rows — see `chooseRemoveDuplicates` (`./remove-duplicates.ts`). */
  chooseRemoveDuplicates(input: RemoveDuplicatesDialogInput): Promise<RemoveDuplicatesChoice | null> {
    return chooseRemoveDuplicates(input);
  }

  /** Save as Steps — see `chooseCsvStepsToSave` (`./csv/steps.ts`). */
  chooseCsvStepsToSave(input: CsvStepsSaveDialogInput): Promise<CsvStepsSaveChoice | null> {
    return chooseCsvStepsToSave(input);
  }

  /** Run Steps — see `chooseCsvStepsToRun` (`./csv/steps.ts`). */
  chooseCsvStepsToRun(input: CsvStepsRunDialogInput): Promise<CsvStepsRunChoice | null> {
    return chooseCsvStepsToRun(input);
  }

  /** What a run of saved steps did — see `showCsvStepsResult` (`./csv/steps.ts`). */
  showCsvStepsResult(input: CsvStepsResultInput): Promise<boolean> {
    return showCsvStepsResult(input);
  }

  /** Run Steps on Several Files — see `chooseCsvStepsForFiles` (`./csv/steps-batch.ts`). */
  chooseCsvStepsForFiles(input: CsvStepsBatchDialogInput): Promise<CsvStepsBatchChoice | null> {
    return chooseCsvStepsForFiles(input);
  }

  /** What a run on several files did — see `showCsvStepsBatchResult` (`./csv/steps-batch.ts`). */
  showCsvStepsBatchResult(input: CsvStepsBatchResultInput): Promise<void> {
    return showCsvStepsBatchResult(input);
  }

  /** Check Import's Fix Cells — see `confirmImportFix` (`./import-fix.ts`). */
  confirmImportFix(input: ImportFixDialogInput): Promise<boolean> {
    return confirmImportFix(input);
  }

  chooseInsertShift(rows: number, cols: number): Promise<'right' | 'down' | null> {
    return this.sheetOps.chooseInsertShift(rows, cols);
  }

  chooseSheetTabColor(current: string | null): Promise<ColorDialogResult | null> {
    return this.sheetOps.chooseSheetTabColor(current);
  }

  /** See `promptFolderName` in `./sheet-folders.ts`. */
  promptFolderName(
    mode: 'create' | 'rename',
    current: string,
    validate: (name: string) => string | null,
  ): Promise<string | null> {
    return promptFolderName(mode, current, validate);
  }

  /** See `chooseFolder` in `./sheet-folders.ts`. */
  chooseFolder(input: FolderPickerInput): Promise<{ folderId: string | null } | null> {
    return chooseFolder(input);
  }

  /** See `chooseHiddenSheets` in `./hidden-sheets.ts`. */
  chooseHiddenSheets(
    sheets: readonly { id: string; name: string }[],
    current: string | null,
  ): Promise<string[] | null> {
    return chooseHiddenSheets(sheets, current);
  }

  promptSheetName(
    mode: 'add' | 'rename' | 'duplicate',
    current: string,
    validate: (name: string) => string | null,
    kindOptions?: { initialKind: NewSheetKind; suggestName: (kind: NewSheetKind) => string },
  ): Promise<SheetNameResult | null> {
    return this.sheetOps.promptSheetName(mode, current, validate, kindOptions);
  }

  confirmDeleteSheet(name: string, referenceCount: number, chartCount: number): Promise<boolean> {
    return this.sheetOps.confirmDeleteSheet(name, referenceCount, chartCount);
  }

  confirmRangeMoveOverwrite(input: RangeMoveConfirmInput): Promise<boolean> {
    return this.sheetOps.confirmRangeMoveOverwrite(input);
  }

  promptMoveTarget(
    source: string,
    suggestion: string,
    validate: (text: string) => string | null,
  ): Promise<string | null> {
    return this.sheetOps.promptMoveTarget(source, suggestion, validate);
  }

  /** See `SheetOpsDialogs.promptRowHeight`. */
  promptRowHeight(current: number): Promise<number | 'auto' | null> {
    return this.sheetOps.promptRowHeight(current);
  }

  promptGoToCell(suggestion: string, validate: (text: string) => string | null): Promise<string | null> {
    return this.sheetOps.promptGoToCell(suggestion, validate);
  }

  /** See `SheetOpsDialogs.promptGoToLine`. */
  promptGoToLine(
    caret: Pick<CaretPosition, 'line' | 'lines'>,
    validate: (text: string) => string | null,
  ): Promise<string | null> {
    return this.sheetOps.promptGoToLine(caret, validate);
  }

  confirmReplaceAllWorkbook(input: WorkbookReplaceConfirmInput): Promise<boolean> {
    return this.sheetOps.confirmReplaceAllWorkbook(input);
  }

  chooseTextColor(current: string | null): Promise<ColorDialogResult | null> {
    return this.format.chooseTextColor(current);
  }

  chooseBackgroundColor(current: string | null): Promise<ColorDialogResult | null> {
    return this.format.chooseBackgroundColor(current);
  }

  chooseBorders(
    current: Partial<Record<BorderSide, string>>,
    currentLineStyle: BorderLineStyle | BorderDash | null,
    currentWidth: BorderWidth | null,
    onApply?: ApplyHandler<BordersDialogResult>,
  ): Promise<BordersDialogResult | null> {
    return this.format.chooseBorders(current, currentLineStyle, currentWidth, onApply);
  }

  chooseNumberFormat(
    current: NumberFormat | null,
    sample?: number | null,
    dates?: NumberFormatDatePreview,
  ): Promise<NumberFormatDialogResult | null> {
    return chooseNumberFormat(current, sample, dates);
  }

  chooseFont(current: FontDialogResult): Promise<FontDialogResult | null> {
    return chooseFont(current);
  }

  chooseConditionalFormat(
    input: ConditionalFormatDialogInput,
    onApply?: ApplyHandler<ConditionalFormatDialogResult>,
  ): Promise<ConditionalFormatDialogResult | null> {
    return chooseConditionalFormat(input, onApply);
  }

  chooseSparklines(
    input: SparklinesDialogInput,
    onApply?: ApplyHandler<SparklinesDialogResult>,
  ): Promise<SparklinesDialogResult | null> {
    return chooseSparklines(input, onApply);
  }

  chooseRecentFile(
    entries: RecentFileChoice[],
    forget: (id: string) => Promise<void>,
  ): Promise<string | 'clear' | null> {
    return this.fileIo.chooseRecentFile(entries, forget);
  }

  /** Choose which worksheet a multi-worksheet workbook exports to CSV. */
  chooseExportSheet(sheets: Array<{ id: string; name: string }>, currentId: string): Promise<string | null> {
    return this.fileIo.chooseExportSheet(sheets, currentId);
  }

  chooseSettings(
    current: LocalSettings,
    lostIn: FormatWithoutSettings | null = null,
  ): Promise<LocalSettings | null> {
    return this.appSettings.chooseSettings(current, lostIn);
  }

  chooseTimezone(current: string, lostIn: FormatWithoutSettings | null): Promise<string | null> {
    return this.appSettings.chooseTimezone(current, lostIn);
  }

  chooseDisplayLanguage(current: LocaleId, lostIn: FormatWithoutSettings | null): Promise<LocaleId | null> {
    return this.appSettings.chooseDisplayLanguage(current, lostIn);
  }

  /** See `chooseVersionHistoryPanel` (`version-history-panel.ts`). */
  chooseVersionHistory(
    current: boolean,
    maxOverride: number | null | undefined,
    history: readonly RsfHistorySnapshot[],
    file: PanelFile,
  ): Promise<VersionHistoryChoice | null> {
    return chooseVersionHistoryPanel(current, maxOverride, history, file);
  }

  confirmHistoryCapExceeded(name: string, max: number, dropped: number): Promise<boolean> {
    return this.fileIo.confirmHistoryCapExceeded(name, max, dropped);
  }

  /**
   * All current callers confirm a destructive or hard-to-reverse action
   * (row/column delete, opening a non-CSV file), so Cancel is autofocused —
   * matching `confirmDeleteSheet` and friends — so data is never lost to a
   * reflexive Enter press.
   */
  confirm(title: string, message: string, okLabel: string, cancelLabel: string): Promise<boolean> {
    return openDialog(
      title,
      false,
      (body, buttons, close) => {
        body.append(...message.split('\n').map((line) => formattedParagraph(line)));
        buttons.append(
          dialogButton(cancelLabel, false, true, () => close(false)),
          dialogButton(okLabel, true, false, () => close(true)),
        );
      },
      'sm',
    );
  }

  /** With `help`, a button at the footer's start closes the message and opens that Help panel. */
  async showMessage(title: string, message: string, help?: HelpSection): Promise<void> {
    const openHelp = await openDialog<boolean>(
      title,
      false,
      (body, buttons, close) => {
        body.append(...message.split('\n').map((line) => formattedParagraph(line)));
        if (help) {
          buttons.append(
            atStart(
              textButton({ label: t('dialog.viewHelp'), icon: CircleHelp, onClick: () => close(true) }),
            ),
          );
        }
        buttons.append(dialogButton(t('dialog.ok'), true, true, () => close(false)));
      },
      'sm',
    );
    if (help && openHelp) {
      void this.showAbout(help);
    }
  }

  /** What a conversion between file formats changed or left out. See `loss-report.ts`. */
  showLossReport(report: LossReport): Promise<void> {
    return showLossReport(report);
  }

  /** A Help panel other than Formula and Function Help: each its own side panel (`help-panels.ts`). */
  showAbout(section: HelpSection = 'about'): Promise<void> {
    const panels: Record<HelpSection, () => Promise<void>> = {
      about: () => showAboutPanel(this.run),
      releaseNotes: showReleaseNotesPanel,
      shortcuts: showShortcutsPanel,
      gettingStarted: () => showGettingStartedPanel(this.run),
      terms: showTermsPanel,
      jsonTable: showJsonTableHelpPanel,
    };
    return panels[section]();
  }

  /** See `showFormulaHelpPanel` (`help-panels.ts`). */
  showFormulaHelp(): Promise<void> {
    return showFormulaHelpPanel();
  }

  showSqlQuery(input: SqlQueryDialogInput): Promise<void> {
    return this.sqlQuery.showSqlQuery(input);
  }

  showPivot(input: PivotDialogInput): Promise<void> {
    return this.pivot.showPivot(input);
  }
}
