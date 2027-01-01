// SPDX-License-Identifier: MIT
/**
 * Where the signs that something is in a file lead: those in the status bar,
 * and the rows of File > Check Before Sending… (`check-findings.ts`).
 * Each opens a list or goes to a cell. Nothing here changes the file.
 */
import type { Commands } from '../../app/commands';
import { importLossReport } from '../../app/commands/xlsx-report';
import { t } from '../../app/i18n';
import type { AppState } from '../../app/state';
import { nearestShownCell } from '../../app/state/hidden-lines';
import { nextUndecodable } from '../../core/csv/undecodable';
import { isCsv } from '../../core/editor-document';
import type { CheckLinks } from '../check-findings';
import type { CommentsPanel } from '../comments-panel';
import type { Dialogs } from '../dialogs';
import { showStructureProblems } from '../dialogs/csv/unsound-rows';
import { uncoverSheet } from '../dialogs/side-panel';
import type { Grid } from '../grid';
import type { ImportCheckPanel } from '../import-check-panel';
import type { Toasts } from '../toasts';
import type { ValidationCheckPanel } from '../validation-check-panel';

interface LinksDeps {
  state: AppState;
  commands: Commands;
  dialogs: Dialogs;
  toasts: Toasts;
  grid: Grid;
  commentsPanel: CommentsPanel;
  validationCheckPanel: ValidationCheckPanel;
  importCheckPanel: ImportCheckPanel;
}

export function createCheckLinks(deps: LinksDeps): CheckLinks {
  const { state, commands, dialogs, toasts, grid } = deps;
  return {
    canRun: (id) => commands.isEnabled(id),
    run: (id) => void commands.run(id),
    importStatus: () => (state.activeTab ? deps.importCheckPanel.statusFor(state.activeTab) : null),
    showProblems: () => {
      const tab = state.activeTab;
      if (!tab || !isCsv(tab.doc) || tab.doc.diagnostics.length === 0) return;
      const { diagnostics } = tab.doc;
      void showStructureProblems(tab.name, diagnostics).then((row) => {
        if (row !== null && state.activeTab === tab && row < tab.doc.rowCount) {
          uncoverSheet();
          grid.reveal(row, 0);
          grid.focusGridSilently();
        }
      });
    },
    nextUnreadable: () => {
      const tab = state.activeTab;
      if (!tab || !isCsv(tab.doc)) return;
      const { row, col } = tab.selection ?? { row: 0, col: -1 };
      const next = nextUndecodable(tab.doc, row, col);
      if (!next) {
        toasts.notify(t('status.undecodable.none'), 'info');
        return;
      }
      uncoverSheet();
      grid.reveal(next.row, next.col);
    },
    showBrokenCells: () => deps.validationCheckPanel.open('workbook'),
    showComments: () => deps.commentsPanel.open('workbook'),
    showNotCarried: () => {
      const tab = state.activeTab;
      if (tab?.xlsx) void dialogs.showLossReport(importLossReport(tab.name, tab.xlsx.notCarried, true));
    },
    goToHidden: (sheet) => {
      const tab = state.activeTab;
      if (!tab) return;
      state.setActiveSheet(tab, sheet.id);
      const [rows] = sheet.hiddenRows;
      const first = { row: rows?.from ?? 0, col: rows ? 0 : (sheet.hiddenCols[0]?.from ?? 0) };
      const at = nearestShownCell(tab, first);
      uncoverSheet();
      grid.reveal(at.row, at.col);
    },
  };
}
