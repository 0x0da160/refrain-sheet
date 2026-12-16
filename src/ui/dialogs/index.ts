// SPDX-License-Identifier: MIT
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
  DiffDialogInput,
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
  SortDialogInput,
  SortDialogResult,
  SqlQueryDialogInput,
  VersionHistoryChoice,
  WorkbookReplaceConfirmInput,
} from '../../app/commands';
import { CircleAlert, Info, TriangleAlert, Undo2, X, type IconNode } from 'lucide';
import { t, type LocaleId } from '../../app/i18n';
import type { DelimiterId } from '../../core/csv/byte-csv-parser';
import type { BorderLineStyle, BorderSide, BorderWidth, NumberFormat } from '../../core/workbook/cell-style';
import type { CsvExportOptions } from '../../core/interchange/csv-export';
import type { EncodingId } from '../../core/csv/encoding';
import type { OpenAsKind } from '../../core/interchange/open-kind';
import type { RsfHistorySnapshot } from '../../core/workbook/rsf-codec';
import type { NcrCellReport, SaveOptions, UnrepresentableCell } from '../../core/csv/serializer';
import type { ValidationSummary } from '../../core/csv/validation';
import type { AddSheetKind } from '../../core/workbook/grid-paper';
import type { CsvChangesChoice, FolderPickerInput, SheetNameResult } from '../../app/ui-port';
import { openColumnMenu } from '../column-menu';
import { chooseFolder, promptFolderName } from './sheet-folders';
import { callout } from '../callout';
import { el } from '../dom';
import { createIcon } from '../icon';
import { formattedParagraph, formattedText, tFormatted, tFormattedParagraph } from '../formatted-text';
import { AppSettingsDialogs } from './app-settings';
import { FileIoDialogs } from './file-io';
import type { ChangeRecordOptions } from '../../core/csv/change-record';
import { reviewCsvChanges } from './csv-changes';
import { askChangeRecord, offerChangeRecord } from './change-record';
import { chooseCleanUp } from './clean-up';
import { chooseRemoveDuplicates } from './remove-duplicates';
import { chooseCsvStepsToRun, chooseCsvStepsToSave, showCsvStepsResult } from './csv-steps';
import { chooseCsvStepsForFiles, showCsvStepsBatchResult } from './csv-steps-batch';
import { confirmImportFix } from './import-fix';
import { FormatDialogs } from './format';
import { chooseFont } from './font';
import { FilterDialog } from './filter-dialog';
import {
  showAboutPanel,
  showFormulaHelpPanel,
  showGettingStartedPanel,
  showShortcutsPanel,
  showTermsPanel,
} from './help-panels';
import { RangeRuleDialogs } from './range-rule-dialogs';
import { SheetOpsDialogs } from './sheet-ops';
import { SqlQueryDialogs } from './sql';
import { chooseVersionHistoryPanel } from './version-history-panel';
import { DiffDialogs } from './diff';
import { PivotDialogs } from './pivot';
import { atStart, dialogButton, openDialog } from './shared';
import type { LocalSettings } from '../../app/settings';

export class Dialogs {
  private readonly appSettings = new AppSettingsDialogs();
  private readonly fileIo = new FileIoDialogs();
  private readonly sheetOps = new SheetOpsDialogs();
  private readonly filterDialog = new FilterDialog();
  private readonly ruleDialogs = new RangeRuleDialogs();
  private readonly format = new FormatDialogs();
  private readonly sqlQuery = new SqlQueryDialogs();
  private readonly diff = new DiffDialogs();
  private readonly pivot = new PivotDialogs();

  confirmValidation(name: string, summary: ValidationSummary): Promise<boolean> {
    return openDialog(
      t('dialog.validation.title'),
      false,
      (body, buttons, close) => {
        body.append(tFormattedParagraph('dialog.validation.intro', { name }));
        const table = el('table', { className: 'diag-table' });
        const head = el('tr', {}, [
          el('th', { text: t('dialog.validation.row') }),
          el('th', { text: t('dialog.validation.col') }),
          el('th', { text: t('dialog.validation.problem') }),
          el('th', { text: t('dialog.validation.description') }),
        ]);
        table.append(el('thead', {}, [head]));
        const tbody = el('tbody');
        for (const diag of summary.shown) {
          tbody.append(
            el('tr', {}, [
              el('td', { text: String(diag.row) }),
              el('td', { text: String(diag.column) }),
              el('td', { text: t(`diag.${diag.type}`) }),
              el('td', {
                text: t(`diagDesc.${diag.type}`, {
                  expected: diag.expected ?? 0,
                  actual: diag.actual ?? 0,
                  reference: diag.reference ?? 1,
                }),
              }),
            ]),
          );
        }
        table.append(tbody);
        body.append(table);
        if (summary.truncated > 0) {
          body.append(
            el('p', {
              className: 'dialog-note',
              text: t('dialog.validation.truncated', { n: summary.truncated }),
            }),
          );
        }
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
            : tFormattedParagraph('dialog.unsaved.messageMany', { n: names.length, names: names.join(', ') }),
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
    return openDialog<'overwrite' | 'saveAs' | 'cancel'>(
      t('dialog.changedOnDisk.title'),
      'cancel',
      (body, buttons, close) => {
        body.append(tFormattedParagraph('dialog.changedOnDisk.message', { name }));
        buttons.append(
          atStart(dialogButton(t('dialog.changedOnDisk.overwrite'), false, false, () => close('overwrite'))),
          dialogButton(t('dialog.changedOnDisk.cancel'), false, true, () => close('cancel')),
          dialogButton(t('dialog.changedOnDisk.saveAs'), true, false, () => close('saveAs')),
        );
      },
      // Three buttons do not fit one row of a small dialog (D-50).
      'md',
    );
  }

  /** See `FileIoDialogs.promptDriveName` for the full behavior contract. */
  promptDriveName(suggested: string): Promise<string | null> {
    return this.fileIo.promptDriveName(suggested);
  }

  /** See `FileIoDialogs.promptRsfPassword` for the full behavior contract. */
  promptRsfPassword(name: string, retry: boolean): Promise<string | null> {
    return this.fileIo.promptRsfPassword(name, retry);
  }

  /** See `FileIoDialogs.promptNewRsfPassword` for the full behavior contract. */
  promptNewRsfPassword(name: string): Promise<string | null> {
    return this.fileIo.promptNewRsfPassword(name);
  }

  /** See `FileIoDialogs.chooseSaveOptions` for the full behavior contract. */
  chooseSaveOptions(tab: Tab, downloadNote: string | null): Promise<SaveOptions | null> {
    return this.fileIo.chooseSaveOptions(tab, downloadNote);
  }

  /** See `reviewCsvChanges` (`csv-changes.ts`) for the full behavior contract. */
  reviewCsvChanges(tab: Tab, exportList?: () => Promise<string | null>): Promise<CsvChangesChoice | null> {
    return reviewCsvChanges(tab, exportList);
  }

  /** Save and Make Change Record… (`change-record.ts`): what goes in the record. */
  askChangeRecord(name: string): Promise<ChangeRecordOptions | null> {
    return askChangeRecord(name);
  }

  /** Save and Make Change Record… (`change-record.ts`): the saved file's record, ready to save. */
  offerChangeRecord(name: string, record: string, write: () => Promise<string | null>): Promise<void> {
    return offerChangeRecord(name, record, write);
  }

  /** See `FileIoDialogs.confirmUnrepresentable` for the full behavior contract. */
  confirmUnrepresentable(encodingLabel: string, cells: UnrepresentableCell[]): Promise<boolean> {
    return this.fileIo.confirmUnrepresentable(encodingLabel, cells);
  }

  /** See `FileIoDialogs.notifyNcr` for the full behavior contract. */
  notifyNcr(reports: NcrCellReport[]): Promise<void> {
    return this.fileIo.notifyNcr(reports);
  }

  /** See `FileIoDialogs.confirmUndecodableEdit` for the full behavior contract. */
  confirmUndecodableEdit(cells: Array<{ row: number; col: number }>): Promise<boolean> {
    return this.fileIo.confirmUndecodableEdit(cells);
  }

  /** See `FileIoDialogs.chooseReopen` for the full behavior contract. */
  chooseReopen(tab: Tab): Promise<{ encoding: EncodingId; delimiter: DelimiterId } | null> {
    return this.fileIo.chooseReopen(tab);
  }

  /** See `FileIoDialogs.chooseFileType` for the full behavior contract. */
  chooseFileType(name: string, purpose: 'open' | 'reopen'): Promise<OpenAsKind | null> {
    return this.fileIo.chooseFileType(name, purpose);
  }

  /** Explain and confirm the explicit CSV -> RSF spreadsheet conversion. See `FileIoDialogs.confirmConvert`. */
  confirmConvert(reason: ConvertReason, name: string): Promise<boolean> {
    return this.fileIo.confirmConvert(reason, name);
  }

  /** Explain that spreadsheet documents are saved in the .rsf format. See `FileIoDialogs.explainRsfSave`. */
  explainRsfSave(name: string): Promise<boolean> {
    return this.fileIo.explainRsfSave(name);
  }

  /** See `FileIoDialogs.chooseExportCsv` for the full behavior contract. */
  chooseExportCsv(name: string, currentDelimiter: DelimiterId): Promise<CsvExportOptions | null> {
    return this.fileIo.chooseExportCsv(name, currentDelimiter);
  }

  /** Explain and confirm the lossy XLSX export. See `FileIoDialogs.confirmExportXlsx`. */
  confirmExportXlsx(name: string): Promise<boolean> {
    return this.fileIo.confirmExportXlsx(name);
  }

  /** Explain and confirm the lossy JSON export. See `FileIoDialogs.confirmExportJson`. */
  confirmExportJson(name: string): Promise<boolean> {
    return this.fileIo.confirmExportJson(name);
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
        const table = el('table', { className: 'diag-table' });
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

  /** See `FilterDialog.chooseFilter` for the full behavior contract. */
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

  /** See `RangeRuleDialogs.chooseSort` for the full behavior contract. */
  chooseSort(
    input: SortDialogInput,
    onApply?: ApplyHandler<SortDialogResult>,
  ): Promise<SortDialogResult | null> {
    return this.ruleDialogs.chooseSort(input, onApply);
  }

  /** See `RangeRuleDialogs.chooseDataValidation` for the full behavior contract. */
  chooseDataValidation(
    input: DataValidationDialogInput,
    onApply?: ApplyHandler<DataValidationDialogResult>,
  ): Promise<DataValidationDialogResult | null> {
    return this.ruleDialogs.chooseDataValidation(input, onApply);
  }

  /** See `RangeRuleDialogs.chooseCellComment` for the full behavior contract. */
  chooseCellComment(input: CellCommentDialogInput): Promise<CellCommentDialogResult | null> {
    return this.ruleDialogs.chooseCellComment(input);
  }

  /** A Data > Clean Up Values dialog — see `chooseCleanUp` (`./clean-up.ts`). */
  chooseCleanUp(input: CleanUpDialogInput): Promise<CleanUpChoice | null> {
    return chooseCleanUp(input);
  }

  /** Remove Duplicate Rows — see `chooseRemoveDuplicates` (`./remove-duplicates.ts`). */
  chooseRemoveDuplicates(input: RemoveDuplicatesDialogInput): Promise<RemoveDuplicatesChoice | null> {
    return chooseRemoveDuplicates(input);
  }

  /** Save as Steps — see `chooseCsvStepsToSave` (`./csv-steps.ts`). */
  chooseCsvStepsToSave(input: CsvStepsSaveDialogInput): Promise<CsvStepsSaveChoice | null> {
    return chooseCsvStepsToSave(input);
  }

  /** Run Steps — see `chooseCsvStepsToRun` (`./csv-steps.ts`). */
  chooseCsvStepsToRun(input: CsvStepsRunDialogInput): Promise<CsvStepsRunChoice | null> {
    return chooseCsvStepsToRun(input);
  }

  /** What a run of saved steps did — see `showCsvStepsResult` (`./csv-steps.ts`). */
  showCsvStepsResult(input: CsvStepsResultInput): Promise<boolean> {
    return showCsvStepsResult(input);
  }

  /** Run Steps on Several Files — see `chooseCsvStepsForFiles` (`./csv-steps-batch.ts`). */
  chooseCsvStepsForFiles(input: CsvStepsBatchDialogInput): Promise<CsvStepsBatchChoice | null> {
    return chooseCsvStepsForFiles(input);
  }

  /** What a run on several files did — see `showCsvStepsBatchResult` (`./csv-steps-batch.ts`). */
  showCsvStepsBatchResult(input: CsvStepsBatchResultInput): Promise<void> {
    return showCsvStepsBatchResult(input);
  }

  /** Check Import's Fix Cells — see `confirmImportFix` (`./import-fix.ts`). */
  confirmImportFix(input: ImportFixDialogInput): Promise<boolean> {
    return confirmImportFix(input);
  }

  /** See `SheetOpsDialogs.chooseInsertShift` for the full behavior contract. */
  chooseInsertShift(rows: number, cols: number): Promise<'right' | 'down' | null> {
    return this.sheetOps.chooseInsertShift(rows, cols);
  }

  /** See `SheetOpsDialogs.chooseSheetTabColor` for the full behavior contract. */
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

  /** See `SheetOpsDialogs.promptSheetName` for the full behavior contract. */
  promptSheetName(
    mode: 'add' | 'rename' | 'duplicate',
    current: string,
    validate: (name: string) => string | null,
    kindOptions?: { initialKind: AddSheetKind; suggestName: (kind: AddSheetKind) => string },
  ): Promise<SheetNameResult | null> {
    return this.sheetOps.promptSheetName(mode, current, validate, kindOptions);
  }

  /** See `SheetOpsDialogs.confirmDeleteSheet` for the full behavior contract. */
  confirmDeleteSheet(name: string, referenceCount: number, chartCount: number): Promise<boolean> {
    return this.sheetOps.confirmDeleteSheet(name, referenceCount, chartCount);
  }

  /** See `SheetOpsDialogs.confirmRangeMoveOverwrite` for the full behavior contract. */
  confirmRangeMoveOverwrite(input: RangeMoveConfirmInput): Promise<boolean> {
    return this.sheetOps.confirmRangeMoveOverwrite(input);
  }

  /** See `SheetOpsDialogs.promptMoveTarget` for the full behavior contract. */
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

  /** See `SheetOpsDialogs.promptGoToCell` for the full behavior contract. */
  promptGoToCell(suggestion: string, validate: (text: string) => string | null): Promise<string | null> {
    return this.sheetOps.promptGoToCell(suggestion, validate);
  }

  /** See `SheetOpsDialogs.confirmReplaceAllWorkbook` for the full behavior contract. */
  confirmReplaceAllWorkbook(input: WorkbookReplaceConfirmInput): Promise<boolean> {
    return this.sheetOps.confirmReplaceAllWorkbook(input);
  }

  /** See `FormatDialogs.chooseTextColor` for the full behavior contract. */
  chooseTextColor(current: string | null): Promise<ColorDialogResult | null> {
    return this.format.chooseTextColor(current);
  }

  /** See `FormatDialogs.chooseBackgroundColor` for the full behavior contract. */
  chooseBackgroundColor(current: string | null): Promise<ColorDialogResult | null> {
    return this.format.chooseBackgroundColor(current);
  }

  /** See `FormatDialogs.chooseBorders` for the full behavior contract. */
  chooseBorders(
    current: Partial<Record<BorderSide, string>>,
    currentLineStyle: BorderLineStyle | null,
    currentWidth: BorderWidth | null,
    onApply?: ApplyHandler<BordersDialogResult>,
  ): Promise<BordersDialogResult | null> {
    return this.format.chooseBorders(current, currentLineStyle, currentWidth, onApply);
  }

  /** See `FormatDialogs.chooseNumberFormat` for the full behavior contract. */
  chooseNumberFormat(
    current: NumberFormat | null,
    sample?: number | null,
    dates?: NumberFormatDatePreview,
  ): Promise<NumberFormatDialogResult | null> {
    return this.format.chooseNumberFormat(current, sample, dates);
  }

  /** See `chooseFont` (`./font.ts`) for the full behavior contract. */
  chooseFont(current: FontDialogResult): Promise<FontDialogResult | null> {
    return chooseFont(current);
  }

  /** See `FormatDialogs.chooseConditionalFormat` for the full behavior contract. */
  chooseConditionalFormat(
    input: ConditionalFormatDialogInput,
    onApply?: ApplyHandler<ConditionalFormatDialogResult>,
  ): Promise<ConditionalFormatDialogResult | null> {
    return this.format.chooseConditionalFormat(input, onApply);
  }

  /** See `FileIoDialogs.chooseRecentFile` for the full behavior contract. */
  chooseRecentFile(entries: RecentFileChoice[]): Promise<string | 'clear' | null> {
    return this.fileIo.chooseRecentFile(entries);
  }

  /**
   * Choose which worksheet a multi-worksheet workbook exports to CSV. See
   * `FileIoDialogs.chooseExportSheet` for the full behavior contract.
   */
  chooseExportSheet(sheets: Array<{ id: string; name: string }>, currentId: string): Promise<string | null> {
    return this.fileIo.chooseExportSheet(sheets, currentId);
  }

  /** See `AppSettingsDialogs.chooseSettings` for the full behavior contract. */
  chooseSettings(current: LocalSettings): Promise<LocalSettings | null> {
    return this.appSettings.chooseSettings(current);
  }

  /** See `AppSettingsDialogs.chooseTimezone` for the full behavior contract. */
  chooseTimezone(current: string): Promise<string | null> {
    return this.appSettings.chooseTimezone(current);
  }

  /** See `AppSettingsDialogs.chooseDisplayLanguage` for the full behavior contract. */
  chooseDisplayLanguage(current: LocaleId): Promise<LocaleId | null> {
    return this.appSettings.chooseDisplayLanguage(current);
  }

  /** See `chooseVersionHistoryPanel` (`version-history-panel.ts`). */
  chooseVersionHistory(
    current: boolean,
    maxOverride: number | null | undefined,
    history: readonly RsfHistorySnapshot[],
  ): Promise<VersionHistoryChoice | null> {
    return chooseVersionHistoryPanel(current, maxOverride, history);
  }

  /** See `FileIoDialogs.confirmHistoryCapExceeded` for the full behavior contract. */
  confirmHistoryCapExceeded(name: string, max: number): Promise<boolean> {
    return this.fileIo.confirmHistoryCapExceeded(name, max);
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

  showMessage(title: string, message: string): Promise<void> {
    return openDialog<void>(
      title,
      undefined,
      (body, buttons, close) => {
        body.append(...message.split('\n').map((line) => formattedParagraph(line)));
        buttons.append(dialogButton(t('dialog.ok'), true, true, () => close(undefined)));
      },
      'sm',
    );
  }

  /** Help ▸ About, Keyboard Shortcuts, Getting Started, or Terms and How It Works: each its own side panel (`help-panels.ts`). */
  showAbout(section: 'about' | 'shortcuts' | 'gettingStarted' | 'terms' = 'about'): Promise<void> {
    const panels = {
      about: showAboutPanel,
      shortcuts: showShortcutsPanel,
      gettingStarted: showGettingStartedPanel,
      terms: showTermsPanel,
    };
    return panels[section]();
  }

  /** See `showFormulaHelpPanel` (`help-panels.ts`). */
  showFormulaHelp(): Promise<void> {
    return showFormulaHelpPanel();
  }

  /** See `SqlQueryDialogs.showSqlQuery` for the full behavior contract. */
  showSqlQuery(input: SqlQueryDialogInput): Promise<void> {
    return this.sqlQuery.showSqlQuery(input);
  }

  /** See `DiffDialogs.showDiff` for the full behavior contract. */
  showDiff(input: DiffDialogInput): Promise<void> {
    return this.diff.showDiff(input);
  }

  /** See `PivotDialogs.showPivot` for the full behavior contract. */
  showPivot(input: PivotDialogInput): Promise<void> {
    return this.pivot.showPivot(input);
  }
}

/** The shortest time an info or warning toast stays up after it (or its latest repeat) was shown. */
const TOAST_DURATION_MS = 7000;
/** The longest time a long info or warning toast stays up. */
const TOAST_MAX_DURATION_MS = 15000;
/** Reading time added per character, on top of a fixed lead time. */
const TOAST_MS_PER_CHAR = 100;
const TOAST_LEAD_MS = 2000;

/**
 * How long a toast stays up, or null when it stays until closed. An error
 * says what failed and what to do next, so it waits for the user to close
 * it; a 7-second timer would take it away before a long one is read. Other
 * toasts stay at least 7 seconds, longer for a longer message (about ten
 * characters a second), up to 15 seconds.
 */
export function toastDuration(text: string, kind: 'info' | 'warn' | 'error'): number | null {
  if (kind === 'error') {
    return null;
  }
  const reading = TOAST_LEAD_MS + [...text].length * TOAST_MS_PER_CHAR;
  return Math.min(TOAST_MAX_DURATION_MS, Math.max(TOAST_DURATION_MS, reading));
}

/** Each toast's kind, told by its icon as well as by its colours and its words (D-61). */
const TOAST_ICONS: Record<'info' | 'warn' | 'error', IconNode> = {
  info: Info,
  warn: TriangleAlert,
  error: CircleAlert,
};

/** Where a message's first sentence ends (after "。", or after ".", "?" or "!" and a space), or -1. */
function firstSentenceEnd(text: string): number {
  const match = /。|[.?!](?=\s)/.exec(text);
  return match ? match.index + match[0].length : -1;
}

/**
 * A toast's message: the first sentence, which says what happened (§3.1 of
 * `knowledge/ui/ui-writing-and-wording.md`), in bold when more follows, and
 * key combinations and menu locations drawn as such.
 */
function toastMessage(text: string): HTMLElement {
  const message = el('span', { className: 'toast-message' });
  const end = firstSentenceEnd(text);
  if (end > 0 && text.slice(end).trim() !== '') {
    const lead = el('strong', { className: 'toast-lead' });
    lead.append(formattedText(text.slice(0, end)));
    message.append(lead, formattedText(text.slice(end)));
  } else {
    message.append(formattedText(text));
  }
  return message;
}

interface ShownToast {
  element: HTMLElement;
  count: HTMLElement;
  repeats: number;
  timer: ReturnType<typeof setTimeout> | null;
  duration: number | null;
}

/**
 * Non-blocking toast notifications. The same message of the same kind shown
 * again while its toast is still up does not stack a second toast: the one
 * toast counts the repeats (×2, ×3, …) and its dismiss timer starts over
 * from the latest repeat.
 */
export class Toasts {
  readonly element: HTMLElement;
  private readonly shown = new Map<string, ShownToast>();

  constructor() {
    this.element = el('div', { className: 'toasts', attrs: { 'aria-live': 'polite' } });
  }

  notify(text: string, kind: 'info' | 'warn' | 'error'): void {
    const key = `${kind}\u0000${text}`;
    const existing = this.shown.get(key);
    if (existing) {
      existing.repeats += 1;
      existing.count.textContent = t('toast.count', { count: existing.repeats });
      existing.count.hidden = false;
      this.restartTimer(key, existing);
      return;
    }
    const toast = el('div', {
      className: kind === 'info' ? 'toast' : `toast ${kind}`,
      attrs: { role: kind === 'error' ? 'alert' : 'status' },
    });
    const icon = createIcon(TOAST_ICONS[kind], 'toast-icon', 16);
    const message = toastMessage(text);
    const count = el('span', { className: 'toast-count' });
    count.hidden = true;
    const closeBtn = el('button', {
      className: 'toast-close',
      attrs: { type: 'button', 'aria-label': t('toast.close') },
    });
    closeBtn.append(createIcon(X, 'toast-close-icon', 14));
    closeBtn.addEventListener('click', () => this.dismiss(key));
    toast.append(icon, message, count, closeBtn);
    this.element.append(toast);
    const shown: ShownToast = {
      element: toast,
      count,
      repeats: 1,
      timer: null,
      duration: toastDuration(text, kind),
    };
    this.shown.set(key, shown);
    this.restartTimer(key, shown);
  }

  /** Starts (or starts over) a toast's dismiss timer; an error toast has none. */
  private restartTimer(key: string, shown: ShownToast): void {
    if (shown.timer !== null) {
      clearTimeout(shown.timer);
    }
    shown.timer = shown.duration === null ? null : setTimeout(() => this.dismiss(key), shown.duration);
  }

  private dismiss(key: string): void {
    const shown = this.shown.get(key);
    if (!shown) {
      return;
    }
    if (shown.timer !== null) {
      clearTimeout(shown.timer);
    }
    shown.element.remove();
    this.shown.delete(key);
  }
}
