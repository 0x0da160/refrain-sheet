// SPDX-License-Identifier: MIT
import { vi } from 'vitest';
import type { UiPort } from '../../src/app/commands';

/**
 * A complete `UiPort` test double: every method is a `vi.fn` spy, and every
 * dialog answers the way a user who dismisses it would — `null` for a
 * choice, `false` for "go ahead anyway" on a lossy action — except the
 * confirmations a test needs to get past to reach what it checks, which
 * answer yes. Pass `overrides` for the answers a test depends on.
 *
 * One shared double, so adding a `UiPort` method means adding it here, not
 * to every test file that drives `Commands`.
 */
export function stubUi(overrides: Partial<UiPort> = {}): UiPort {
  return {
    confirmValidation: vi.fn(async () => true),
    confirmUnsaved: vi.fn(async () => 'discard' as const),
    confirmLargeOpen: vi.fn(async () => 'open' as const),
    confirmChangedOnDisk: vi.fn(async () => 'overwrite' as const),
    confirmChangedOnDrive: vi.fn(async () => 'overwrite' as const),
    chooseAfterFailedSave: vi.fn(async () => 'keep' as const),
    chooseSaveOptions: vi.fn(async () => null),
    reviewCsvChanges: vi.fn(async () => null),
    askChangeRecord: vi.fn(async () => null),
    offerChangeRecord: vi.fn(async () => undefined),
    importCheckSummary: vi.fn(() => null),
    promptDriveName: vi.fn(async () => null),
    promptFilePassword: vi.fn(async () => null),
    promptNewRsfPassword: vi.fn(async () => null),
    confirmUnrepresentable: vi.fn(async () => false),
    notifyNcr: vi.fn(async () => undefined),
    confirmUndecodableEdit: vi.fn(async () => true),
    confirmJsonlTypeChange: vi.fn(async () => true),
    chooseReopen: vi.fn(async () => null),
    chooseFileType: vi.fn(async () => null),
    confirmConvert: vi.fn(async () => true),
    explainRsfSave: vi.fn(async () => true),
    chooseExportCsv: vi.fn(async () => null),
    chooseExportTsv: vi.fn(async () => null),
    chooseExportXlsx: vi.fn(async () => ({ values: false })),
    chooseXlsxSave: vi.fn(async () => null),
    confirmExportJson: vi.fn(async () => true),
    confirmExportJsonl: vi.fn(async () => true),
    chooseInsertShift: vi.fn(async () => null),
    confirmFlashFill: vi.fn(async () => false),
    chooseFilter: vi.fn(async () => null),
    chooseColumnMenu: vi.fn(async () => null),
    chooseSort: vi.fn(async () => null),
    chooseDataValidation: vi.fn(async () => null),
    chooseSparklines: vi.fn(async () => null),
    showDefinedNames: vi.fn(async () => {}),
    chooseConditionalFormat: vi.fn(async () => null),
    chooseCellComment: vi.fn(async () => null),
    chooseLink: vi.fn(async () => null),
    chooseTable: vi.fn(async () => null),
    chooseCleanUp: vi.fn(async () => null),
    chooseIndentation: vi.fn(async () => null),
    chooseNumbers: vi.fn(async () => null),
    chooseRemoveDuplicates: vi.fn(async () => null),
    showUnsoundRows: vi.fn(async () => null),
    chooseCsvStepsToSave: vi.fn(async () => null),
    chooseCsvStepsToRun: vi.fn(async () => null),
    showCsvStepsResult: vi.fn(async () => false),
    chooseCsvStepsForFiles: vi.fn(async () => null),
    showCsvStepsBatchResult: vi.fn(async () => undefined),
    confirmImportFix: vi.fn(async () => false),
    promptSheetName: vi.fn(async () => null),
    chooseSheetTabColor: vi.fn(async () => null),
    promptFolderName: vi.fn(async () => null),
    chooseFolder: vi.fn(async () => null),
    chooseHiddenSheets: vi.fn(async () => null),
    confirmDeleteSheet: vi.fn(async () => true),
    chooseExportSheet: vi.fn(async () => null),
    confirmReplaceAllWorkbook: vi.fn(async () => true),
    confirmRangeMoveOverwrite: vi.fn(async () => true),
    promptMoveTarget: vi.fn(async () => null),
    promptGoToCell: vi.fn(async () => null),
    promptGoToLine: vi.fn(async () => null),
    promptRowHeight: vi.fn(async () => null),
    confirm: vi.fn(async () => true),
    requestEditing: vi.fn(async () => true),
    showMessage: vi.fn(async () => undefined),
    showLossReport: vi.fn(async () => undefined),
    notify: vi.fn(),
    offer: vi.fn(),
    openFindBar: vi.fn(),
    findNext: vi.fn(),
    showAbout: vi.fn(),
    showFormulaHelp: vi.fn(),
    showSqlQuery: vi.fn(async () => undefined),
    chooseFilesToCompare: vi.fn(async () => null),
    showPivot: vi.fn(async () => undefined),
    chooseSettings: vi.fn(async () => null),
    chooseTimezone: vi.fn(async () => null),
    chooseDisplayLanguage: vi.fn(async () => null),
    chooseVersionHistory: vi.fn(async () => null),
    confirmHistoryCapExceeded: vi.fn(async () => true),
    chooseTextColor: vi.fn(async () => null),
    chooseBackgroundColor: vi.fn(async () => null),
    chooseBorders: vi.fn(async () => null),
    chooseNumberFormat: vi.fn(async () => null),
    chooseFont: vi.fn(async () => null),
    chooseTextLayout: vi.fn(async () => null),
    chooseMarkdownBlockKind: vi.fn(async () => null),
    chooseMarkdownLineSpacing: vi.fn(async () => null),
    chooseMarkdownTextWidth: vi.fn(async () => null),
    chooseMarkdownTableView: vi.fn(async () => null),
    chooseMarkdownCopy: vi.fn(async () => null),
    chooseMarkdownLink: vi.fn(async () => null),
    chooseMarkdownTableEdit: vi.fn(async () => null),
    chooseRecentFile: vi.fn(async () => null),
    setBusy: vi.fn(),
    ...overrides,
  };
}

/**
 * The CSV export a test settles on when it only needs an export to go
 * through: UTF-8 without a BOM, LF line endings, the file's own delimiter,
 * minimal quoting. Answer `chooseExportCsv` with it.
 */
export const PLAIN_CSV_EXPORT = {
  encoding: 'utf-8' as const,
  bom: false,
  lineEnding: 'lf' as const,
  delimiter: 'keep' as const,
  quoteStyle: 'minimal' as const,
};
