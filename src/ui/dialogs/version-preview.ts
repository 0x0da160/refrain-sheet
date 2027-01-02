// SPDX-License-Identifier: MIT
import { closeOnBackdrop } from '../dialog-backdrop';
import { X } from 'lucide';
import { AppState } from '../../app/state';
import { Commands, type UiPort } from '../../app/commands';
import { t } from '../../app/i18n';
import { decodeRsfHistorySnapshot } from '../../core/rsf/codec';
import type { RsfHistorySnapshot } from '../../core/rsf/history';
import { RsfDocument } from '../../core/rsf/document';
import { el } from '../dom';
import { Grid } from '../grid';
import { SheetBar } from '../sheet-bar';
import { diffVersions } from '../../core/workbook/version-diff';
import { versionChangesBar } from './version-changes';
import { closeModal, dialogButton, openDialog, showModal } from './shared';
import { iconButton } from '../components/button';

/**
 * A `UiPort` that never shows anything and always resolves as if the user
 * cancelled it — everything the read-only preview shell below could reach
 * either (a) opens a picker/confirmation dialog *before* attempting to
 * mutate anything, which this answers immediately with "cancelled, nothing
 * changed", or (b) mutates directly through `AppState`, which already
 * refuses a write on a `readOnly` tab (`refuseReadOnlyWrite`,
 * `refuseLockedSheetWrite`) before this port would ever be consulted. Purely
 * informational actions that never mutate (Copy, cell navigation, the
 * built-in SQL panel) are unaffected — they don't go through `UiPort`
 * at all.
 */
function noOpUiPort(): UiPort {
  return {
    confirmValidation: async () => false,
    confirmUnsaved: async () => 'cancel',
    confirmLargeOpen: async () => 'cancel',
    confirmChangedOnDisk: async () => 'overwrite',
    confirmChangedOnDrive: async () => 'overwrite',
    chooseAfterFailedSave: async () => 'keep',
    chooseSaveOptions: async () => null,
    chooseWrittenFormat: async () => null,
    reviewCsvChanges: async () => null,
    askChangeRecord: async () => null,
    offerChangeRecord: async () => undefined,
    importCheckSummary: () => null,
    promptDriveName: async () => null,
    promptFilePassword: async () => null,
    promptNewRsfPassword: async () => null,
    confirmUnrepresentable: async () => false,
    notifyNcr: async () => undefined,
    confirmUndecodableEdit: async () => false,
    confirmJsonlTypeChange: async () => false,
    chooseReopen: async () => null,
    chooseFileType: async () => null,
    chooseRecentFile: async () => null,
    choosePackedFiles: async () => null,
    confirmConvert: async () => false,
    explainRsfSave: async () => false,
    chooseExportCsv: async () => null,
    chooseExportTsv: async () => null,
    chooseInsertShift: async () => null,
    confirmFlashFill: async () => false,
    chooseFilter: async () => null,
    chooseColumnMenu: async () => null,
    chooseSort: async () => null,
    chooseDataValidation: async () => null,
    chooseConditionalFormat: async () => null,
    chooseSparklines: async () => null,
    showDefinedNames: async () => {},
    chooseCellComment: async () => null,
    chooseLink: async () => null,
    chooseTable: async () => null,
    chooseCleanUp: async () => null,
    chooseIndentation: async () => null,
    chooseNumbers: async () => null,
    chooseRemoveDuplicates: async () => null,
    showUnsoundRows: async () => null,
    chooseSplitColumn: async () => null,
    chooseAddColumns: async () => null,
    chooseFileSplit: async () => null,
    confirmFileJoin: async () => null,
    chooseCsvStepsToSave: async () => null,
    chooseCsvStepsToRun: async () => null,
    showCsvStepsResult: async () => false,
    chooseCsvStepsForFiles: async () => null,
    showCsvStepsBatchResult: async () => undefined,
    confirmImportFix: async () => false,
    promptSheetName: async () => null,
    chooseSheetTabColor: async () => null,
    promptFolderName: async () => null,
    chooseFolder: async () => null,
    chooseHiddenSheets: async () => null,
    confirmDeleteSheet: async () => false,
    chooseExportSheet: async () => null,
    chooseExportXlsx: async () => null,
    chooseXlsxSave: async () => null,
    confirmExportJson: async () => false,
    confirmExportJsonl: async () => false,
    confirm: async () => false,
    requestEditing: async () => false,
    showMessage: async () => undefined,
    showLossReport: async () => undefined,
    notify: () => {},
    offer: () => {},
    openFindBar: () => {},
    findNext: () => {},
    showAbout: () => {},
    showFormulaHelp: () => {},
    showSqlQuery: async () => undefined,
    chooseFilesToCompare: async () => null,
    showPivot: async () => undefined,
    confirmReplaceAllWorkbook: async () => false,
    confirmRangeMoveOverwrite: async () => false,
    promptMoveTarget: async () => null,
    promptGoToCell: async () => null,
    promptGoToLine: async () => null,
    promptRowHeight: async () => null,
    chooseSettings: async () => null,
    chooseTimezone: async () => null,
    chooseDisplayLanguage: async () => null,
    chooseVersionHistory: async () => null,
    confirmHistoryCapExceeded: async () => false,
    chooseTextColor: async () => null,
    chooseBackgroundColor: async () => null,
    chooseBorders: async () => null,
    chooseNumberFormat: async () => null,
    chooseFont: async () => null,
    chooseTextLayout: async () => null,
    chooseMarkdownBlockKind: async () => null,
    chooseMarkdownLineSpacing: async () => null,
    chooseTableFormat: async () => null,
    chooseMarkdownTextWidth: async () => null,
    chooseMarkdownTableView: async () => null,
    chooseMarkdownCopy: async () => null,
    chooseMarkdownLink: async () => null,
    chooseMarkdownTableEdit: async () => null,
    setBusy: () => {},
  };
}

/** A plain error dialog for a snapshot that fails to decode, or decodes to a workbook with no worksheets at all. */
function openDecodeFailedDialog(title: string): void {
  void openDialog<void>(
    title,
    undefined,
    (body, buttons, close) => {
      body.append(
        el('p', { className: 'dialog-note', text: t('dialog.versionHistoryPreview.decodeFailed') }),
      );
      buttons.append(dialogButton(t('dialog.close'), true, true, () => close(undefined)));
    },
    'sm',
  );
}

/**
 * File Version History's "Preview" action (#533), redesigned by
 * #536 into a full-screen, read-only book: the real virtualized `Grid` and
 * `SheetBar` against the snapshot's actual, evaluated content — every
 * worksheet, no row/column cap — instead of a bounded plain-HTML table of
 * raw (unevaluated) cell inputs.
 *
 * Built from a private, throwaway `AppState`/`Commands` pair, never the live
 * app's: one `Tab` whose document is `RsfDocument.fromWorkbookData` from
 * this snapshot's decoded bytes, marked `readOnly` from creation so every
 * edit path is refused centrally by `AppState` itself, with `noOpUiPort`
 * above suppressing what would otherwise be a "this book is protected"
 * prompt to start editing (see `warnProtectedAndOfferUnlock`) on every
 * attempt. `Restore` (in the version-history panel, which this opens over
 * rather than replaces) is completely unaffected — this
 * view never touches it.
 *
 * Above the grid, `versionChangesBar` highlights what changed since
 * `previous` (the version saved before this one): cells whose value or
 * formula changed, cells whose formatting alone changed, and sheets added,
 * removed or renamed.
 */
export function openVersionHistoryPreview(
  snapshot: RsfHistorySnapshot,
  when: string,
  previous: { snapshot: RsfHistorySnapshot; when: string } | null = null,
): void {
  const title = t('dialog.versionHistoryPreview.title', { when });
  const decoded = decodeRsfHistorySnapshot(snapshot);
  if (!decoded.ok || decoded.data.sheets.length === 0) {
    openDecodeFailedDialog(title);
    return;
  }
  // What changed since the version before; an undecodable one leaves nothing to compare.
  const before = previous ? decodeRsfHistorySnapshot(previous.snapshot) : null;
  const diff = before?.ok ? diffVersions(before.data, decoded.data) : null;

  const state = new AppState();
  const commands = new Commands(state, noOpUiPort(), document);
  const doc = RsfDocument.fromWorkbookData(decoded.data, title);
  state.addTab(doc.name, doc, null, true);

  const grid = new Grid(state, commands);
  const sheetBar = new SheetBar(state, commands);
  // Mirrors the live app's own vertical order (Commit 6): the worksheet
  // strip sits below the grid, not above it.
  const mainRow = el('div', { className: 'main-row' }, [grid.element]);
  const changes = versionChangesBar(state, grid, doc, diff, diff && previous ? previous.when : null);
  const body = el('div', { className: 'version-preview-body' }, [changes.element, mainRow, sheetBar.element]);

  const dialog = el('dialog', {
    className: 'version-preview-dialog',
    attrs: { 'aria-labelledby': 'version-preview-title' },
  });
  const titleEl = el('span', { text: title, attrs: { id: 'version-preview-title' } });
  const closeBtn = iconButton({ label: t('dialog.close'), icon: X, className: 'version-preview-close' });
  const heading = el('div', { className: 'dialog-title version-preview-title' }, [titleEl, closeBtn]);
  dialog.append(heading, body);

  const restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let closed = false;
  const unsubscribe = state.subscribe((event) => {
    switch (event) {
      case 'sheets':
      case 'doc':
        sheetBar.render();
        changes.render();
        grid.refresh();
        return;
      case 'selection':
        grid.refreshSelection();
        return;
      default:
        return;
    }
  });
  const finish = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    unsubscribe();
    grid.dispose();
    closeModal(dialog, restoreFocus);
  };
  closeBtn.addEventListener('click', finish);
  // Escape triggers 'cancel'; some environments never fire 'close', so
  // teardown runs from both (idempotent via the `closed` guard above) —
  // mirrors `openDialog` in `./shared.ts`.
  dialog.addEventListener('cancel', finish);
  dialog.addEventListener('close', finish);
  closeOnBackdrop(dialog, body, finish);

  document.body.append(dialog);
  showModal(dialog);
  grid.refresh();
  grid.element.focus();
}
