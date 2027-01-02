// SPDX-License-Identifier: MIT
/**
 * The browser implementation of the command layer's `UiPort`: dialogs,
 * toasts, the busy overlay, the find bar, and the protection banner. The command layer never
 * imports the UI; it only ever sees this object.
 */
import type { NoticeStep } from '../../app/commands/cell-hints';
import type { UiPort } from '../../app/commands';
import type { AfterFailedSave, CsvTableDialogsPort, FailedSave } from '../../app/ports/ui-port';
import type { Tab } from '../../app/state';
import { closeColumnMenu } from '../column-menu';
import { closeAllContextMenus } from '../context-menu';
import type { Dialogs } from '../dialogs';
import { showDefinedNames } from '../dialogs/defined-names';
import { chooseFilesToCompare } from '../dialogs/compare-files';
import { choosePackedFiles } from '../dialogs/file-list';
import { chooseTextLayout } from '../dialogs/text-layout';
import type { FindBar } from '../find/bar';
import type { Grid } from '../grid';
import type { ImportCheckPanel } from '../import-check-panel';
import type { LoadingOverlay } from '../loading-overlay';
import type { ProtectionBanner } from '../banners/protection';
import { chooseTable } from '../table-popover';
import type { ToastAction, Toasts } from '../toasts';
import { chooseLink } from '../link-popover';
import {
  chooseMarkdownBlockKind,
  chooseMarkdownCopy,
  chooseMarkdownLineSpacing,
  chooseMarkdownLink,
  chooseMarkdownTableEdit,
  chooseMarkdownTableView,
  chooseMarkdownTextWidth,
} from '../markdown/popovers';

export interface UiPortParts {
  dialogs: Dialogs;
  toasts: Toasts;
  /** The toast button that undoes `tab`'s latest change. */
  undoAction: (tab: Tab, instead?: NoticeStep) => ToastAction;
  loadingOverlay: LoadingOverlay;
  /**
   * Late-bound: the find bar itself needs the command layer (for Replace
   * All), which needs this port, so it is created afterwards.
   */
  findBar: () => FindBar;
  /** Late-bound for the same reason: the grid is built with the surfaces, after this port. */
  grid: () => Grid;
  /** Late-bound like the grid: the banner above the table that asks to start editing. */
  protectionBanner: () => ProtectionBanner;
  /** Late-bound like the grid: Check Import, whose result a change record notes. */
  importCheckPanel: () => ImportCheckPanel;
}

/** What to do about a save that failed. A note that an earlier one went well would contradict the question. */
function askAfterFailedSave(dialogs: Dialogs, toasts: Toasts, failed: FailedSave): Promise<AfterFailedSave> {
  toasts.dismissInfo();
  return dialogs.chooseAfterFailedSave(failed);
}

/** A notice with a button. Pressing it takes the button away, so the keyboard goes on in the sheet. */
function offerStep(toasts: Toasts, grid: Grid, text: string, step: Parameters<UiPort['offer']>[1]): void {
  const run = (): void => {
    step.run();
    grid.focusGridSilently();
  };
  toasts.notify(text, 'info', { label: step.label, applies: step.applies, run });
}

/** Show the busy indicator with `label`, or hide it. Its Cancel button is gone once pressed, so the keyboard goes on in the sheet. */
function showBusy(
  overlay: LoadingOverlay,
  grid: () => Grid,
  ...[label, progress, onCancel]: Parameters<UiPort['setBusy']>
): void {
  // An operation is starting: a context menu built against the pre-operation
  // state must not survive into it.
  if (label !== null) {
    closeAllContextMenus();
    closeColumnMenu();
  }
  const cancel =
    onCancel &&
    (() => {
      onCancel();
      grid().focusGridSilently();
    });
  overlay.set(label, progress, cancel);
}

/** The dialogs of the commands that change the table of a CSV file, or make files of one. */
const csvTableDialogs = (dialogs: Dialogs): CsvTableDialogsPort => ({
  showUnsoundRows: (input) => dialogs.showUnsoundRows(input),
  chooseSplitColumn: (input) => dialogs.chooseSplitColumn(input),
  chooseAddColumns: (input) => dialogs.chooseAddColumns(input),
  chooseFileSplit: (input) => dialogs.chooseFileSplit(input),
  confirmFileJoin: (input) => dialogs.confirmFileJoin(input),
});

export function createUiPort({
  dialogs,
  toasts,
  undoAction,
  loadingOverlay,
  findBar,
  grid,
  protectionBanner,
  importCheckPanel,
}: UiPortParts): UiPort {
  return {
    requestEditing: (tab) => protectionBanner().request(tab),
    scrollObjectIntoView: (tab, row, col, height) => grid().scrollObjectIntoView(tab, row, col, height),
    pinnedRowCount: (tab) => grid().pinnedRowCount(tab),
    confirmValidation: (name, summary) => dialogs.confirmValidation(name, summary),
    confirmUnsaved: (names) => dialogs.confirmUnsaved(names),
    confirmLargeOpen: (file) => dialogs.confirmLargeOpen(file),
    confirmChangedOnDisk: (name) => dialogs.confirmChangedOnDisk(name),
    confirmChangedOnDrive: (name) => dialogs.confirmChangedOnDrive(name),
    chooseAfterFailedSave: (failed) => askAfterFailedSave(dialogs, toasts, failed),
    chooseSaveOptions: (tab, note) => dialogs.chooseSaveOptions(tab, note),
    reviewCsvChanges: (tab, exportList) =>
      dialogs.reviewCsvChanges(tab, exportList, importCheckPanel().statusFor(tab)),
    askChangeRecord: (subject) => dialogs.askChangeRecord(subject),
    offerChangeRecord: (name, record, after, write) => dialogs.offerChangeRecord(name, record, after, write),
    importCheckSummary: (tab) => importCheckPanel().summaryFor(tab),
    promptDriveName: (suggested) => dialogs.promptDriveName(suggested),
    promptFilePassword: (name, refused) => dialogs.promptFilePassword(name, refused),
    promptNewRsfPassword: (name) => dialogs.promptNewRsfPassword(name),
    confirmUnrepresentable: (encoding, cells) => dialogs.confirmUnrepresentable(encoding, cells),
    notifyNcr: (reports) => dialogs.notifyNcr(reports),
    confirmUndecodableEdit: (cells) => dialogs.confirmUndecodableEdit(cells),
    confirmJsonlTypeChange: (cells) => dialogs.confirmJsonlTypeChange(cells),
    chooseReopen: (tab) => dialogs.chooseReopen(tab),
    chooseFileType: (name, purpose) => dialogs.chooseFileType(name, purpose),
    chooseRecentFile: (entries) => dialogs.chooseRecentFile(entries),
    choosePackedFiles,
    confirmConvert: (reason, name, losesPassword) => dialogs.confirmConvert(reason, name, losesPassword),
    explainRsfSave: (name) => dialogs.explainRsfSave(name),
    chooseExportCsv: (name, currentDelimiter) => dialogs.chooseExportCsv(name, currentDelimiter),
    chooseExportTsv: (name) => dialogs.chooseExportTsv(name),
    chooseExportXlsx: (name, workbook) => dialogs.chooseExportXlsx(name, workbook),
    chooseXlsxSave: (question) => dialogs.chooseXlsxSave(question),
    confirmExportJson: (name) => dialogs.confirmExportJson(name),
    confirmExportJsonl: (name) => dialogs.confirmExportJsonl(name),
    chooseInsertShift: (rows, cols) => dialogs.chooseInsertShift(rows, cols),
    confirmFlashFill: (preview) => dialogs.confirmFlashFill(preview),
    chooseFilter: (input, onApply) => dialogs.chooseFilter(input, onApply),
    chooseColumnMenu: (input) => dialogs.chooseColumnMenu(input),
    chooseSort: (input, onApply) => dialogs.chooseSort(input, onApply),
    chooseDataValidation: (input, onApply) => dialogs.chooseDataValidation(input, onApply),
    chooseConditionalFormat: (input, onApply) => dialogs.chooseConditionalFormat(input, onApply),
    chooseSparklines: (input, onApply) => dialogs.chooseSparklines(input, onApply),
    showDefinedNames: (input) => showDefinedNames(input),
    chooseCellComment: (input) => dialogs.chooseCellComment(input),
    chooseLink: (input) => chooseLink(input),
    chooseTable: (input) => chooseTable(input),
    chooseCleanUp: (input) => dialogs.chooseCleanUp(input),
    chooseIndentation: (input) => dialogs.chooseIndentation(input),
    chooseNumbers: (places) => dialogs.chooseNumbers(places),
    chooseRemoveDuplicates: (input) => dialogs.chooseRemoveDuplicates(input),
    ...csvTableDialogs(dialogs),
    chooseCsvStepsToSave: (input) => dialogs.chooseCsvStepsToSave(input),
    chooseCsvStepsToRun: (input) => dialogs.chooseCsvStepsToRun(input),
    showCsvStepsResult: (input) => dialogs.showCsvStepsResult(input),
    chooseCsvStepsForFiles: (input) => dialogs.chooseCsvStepsForFiles(input),
    showCsvStepsBatchResult: (input) => dialogs.showCsvStepsBatchResult(input),
    confirmImportFix: (input) => dialogs.confirmImportFix(input),
    chooseSheetTabColor: (current) => dialogs.chooseSheetTabColor(current),
    promptFolderName: (mode, current, validate) => dialogs.promptFolderName(mode, current, validate),
    chooseFolder: (input) => dialogs.chooseFolder(input),
    chooseHiddenSheets: (sheets, current) => dialogs.chooseHiddenSheets(sheets, current),
    promptSheetName: (mode, current, validate, kindOptions) =>
      dialogs.promptSheetName(mode, current, validate, kindOptions),
    confirmDeleteSheet: (name, references, charts) => dialogs.confirmDeleteSheet(name, references, charts),
    chooseExportSheet: (sheets, currentId) => dialogs.chooseExportSheet(sheets, currentId),
    confirm: (title, message, ok, cancel) => dialogs.confirm(title, message, ok, cancel),
    showLossReport: (report) => dialogs.showLossReport(report),
    showMessage: (title, message, help) => dialogs.showMessage(title, message, help),
    notify: (text, kind, undoable, instead) =>
      toasts.notify(text, kind, undoable ? undoAction(undoable, instead) : null),
    offer: (text, step) => offerStep(toasts, grid(), text, step),
    openFindBar: (replaceMode) => (replaceMode ? findBar().open(true) : findBar().find()),
    findNext: (direction) => findBar().next(direction),
    confirmReplaceAllWorkbook: (input) => dialogs.confirmReplaceAllWorkbook(input),
    confirmRangeMoveOverwrite: (input) => dialogs.confirmRangeMoveOverwrite(input),
    promptMoveTarget: (source, suggestion, validate) =>
      dialogs.promptMoveTarget(source, suggestion, validate),
    promptGoToCell: (suggestion, validate) => dialogs.promptGoToCell(suggestion, validate),
    promptGoToLine: (caret, validate) => dialogs.promptGoToLine(caret, validate),
    promptRowHeight: (current) => dialogs.promptRowHeight(current),
    showAbout: (section) => void dialogs.showAbout(section),
    showFormulaHelp: () => void dialogs.showFormulaHelp(),
    showSqlQuery: (input) => dialogs.showSqlQuery(input),
    chooseFilesToCompare: (input) => chooseFilesToCompare(input),
    showPivot: (input) => dialogs.showPivot(input),
    chooseSettings: (current, lostIn) => dialogs.chooseSettings(current, lostIn),
    chooseTimezone: (current, lostIn) => dialogs.chooseTimezone(current, lostIn),
    chooseDisplayLanguage: (current, lostIn) => dialogs.chooseDisplayLanguage(current, lostIn),
    chooseVersionHistory: (current, maxOverride, history, file) =>
      dialogs.chooseVersionHistory(current, maxOverride, history, file),
    confirmHistoryCapExceeded: (name, max, dropped) => dialogs.confirmHistoryCapExceeded(name, max, dropped),
    chooseTextColor: (current) => dialogs.chooseTextColor(current),
    chooseBackgroundColor: (current) => dialogs.chooseBackgroundColor(current),
    chooseBorders: (current, currentLineStyle, currentWidth, onApply) =>
      dialogs.chooseBorders(current, currentLineStyle, currentWidth, onApply),
    chooseNumberFormat: (current, sample, dates) => dialogs.chooseNumberFormat(current, sample, dates),
    chooseFont: (current) => dialogs.chooseFont(current),
    chooseTextLayout: (current, hasEllipsis) => chooseTextLayout(current, hasEllipsis),
    chooseMarkdownBlockKind: (current) => chooseMarkdownBlockKind(current),
    chooseMarkdownLineSpacing: (current) => chooseMarkdownLineSpacing(current),
    chooseMarkdownTextWidth: (current) => chooseMarkdownTextWidth(current),
    chooseMarkdownTableView: (current, canEnlarge) => chooseMarkdownTableView(current, canEnlarge),
    chooseMarkdownCopy: (picked) => chooseMarkdownCopy(picked),
    chooseMarkdownLink: (current) => chooseMarkdownLink(current),
    chooseMarkdownTableEdit: (place) => chooseMarkdownTableEdit(place),
    setBusy: (...busy) => showBusy(loadingOverlay, grid, ...busy),
  };
}
