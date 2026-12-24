// SPDX-License-Identifier: MIT
/**
 * Check Import's Fix Cells: the cells of a CSV file that fail one rule of a
 * check sheet, fixed with Clean Up Values tools (`src/core/csv/import-fix.ts`
 * plans which cells and how). The dialog shows the tools as steps, how many
 * cells they fix and examples; nothing changes until the user confirms.
 * The fix is one undoable edit through `bulkEdit`, as a Clean Up Values tool
 * makes it, so a save rewrites only the fixed fields. Each tool is noted as
 * a step that Save as Steps can keep, unless on the whole column it would
 * change cells the fix left alone.
 */
import type { CsvCheckSheet } from '../../core/csv/check';
import { stepColumnsOf, type CsvStep } from '../../core/csv/steps';
import type { ImportCheckRuleKind } from '../../core/csv/import-check';
import { fixTools, ImportFixScan, type ImportFixPlan } from '../../core/csv/import-fix';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { isCsv } from '../../core/editor-document';
import { cellLabel } from '../../core/formula';
import { forEachIndexSliced } from '../../core/scheduler';
import type { CellChange } from '../../core/workbook/history';
import { entryAddedSince, logStep } from '../csv-step-log';
import { t } from '../i18n';
import type { AppState, Tab } from '../state';
import type { CsvStepsDialogsPort, NotifyPort } from '../ports/ui-port';
import { headingsOf, LARGE_OP_CELLS, pct, warnProtectedAndOfferUnlock, withBusyIfLarge } from './shared';

/** One failing rule of the Check Import panel, to fix. */
export interface ImportFixRequest {
  sheet: CsvCheckSheet;
  /** The column rule's position in the check sheet. */
  columnRule: number;
  kind: ImportCheckRuleKind;
  /** The file's column the rule was checked on. */
  col: number;
  /** The rule, as the panel names it. */
  rule: string;
}

const number = (n: number): string => n.toLocaleString('en-US');

/**
 * Fix the cells of `tab` that fail the requested rule, after the user
 * confirms. Resolves true when cells changed.
 */
export async function fixImportCells(
  state: AppState,
  ui: NotifyPort & CsvStepsDialogsPort,
  tab: Tab,
  request: ImportFixRequest,
): Promise<boolean> {
  const doc = tab.doc;
  const rule = request.sheet.columns[request.columnRule];
  if (!isCsv(doc) || !rule || fixTools(rule, request.kind) === null) {
    return false;
  }
  // A protected file asks to start editing before the work, not after it.
  if (tab.readOnly && !(await warnProtectedAndOfferUnlock(ui, state, tab, 'book'))) {
    return false;
  }
  const revision = doc.revisionCounter;
  const unchanged = (): boolean => tab.doc === doc && doc.revisionCounter === revision;
  const plan = await planFix(ui, doc, request, unchanged);
  if (!plan || !unchanged()) {
    return false;
  }
  if (plan.changes.length === 0) {
    ui.notify(t('notify.fixCellsNothing', { n: number(plan.failing) }), 'info');
    return false;
  }
  const { headerRow } = request.sheet;
  const columns = stepColumnsOf([request.col], headerRow ? headingsOf(doc) : null);
  const steps: CsvStep[] = plan.tools.map((tool) => ({ ...tool, columns }));
  const confirmed = await ui.confirmImportFix({
    rule: request.rule,
    steps,
    headerRow,
    fixed: plan.changes.length,
    failing: plan.failing,
    sample: plan.sample.map((change) => ({
      cell: cellLabel(change.row, change.col),
      before: change.before,
      after: change.after,
    })),
  });
  if (!confirmed || !unchanged()) {
    return false;
  }
  // A CSV change names the original value as null, so undoing it restores the original bytes.
  const changes: CellChange[] = plan.changes.map(({ row, col, before, after }) => ({
    row,
    col,
    before: doc.isEdited(row, col) ? before : null,
    after: after === doc.getOriginalValue(row, col) ? null : after,
  }));
  const latest = tab.history.latest;
  if (!state.bulkEdit(tab, changes, 'history.fixImportCells')) {
    return false;
  }
  const entry = entryAddedSince(tab, latest);
  if (entry) {
    for (const step of steps) {
      logStep(tab, entry, { step, headerRow, unsavable: plan.wholeColumn ? null : 'fixedCells' });
    }
  }
  ui.notify(t('notify.cellsFixed', { n: number(changes.length) }), 'info', tab);
  return true;
}

/** The plan, read in slices behind the busy indicator for a long file; null when the file changed meanwhile. */
async function planFix(
  ui: NotifyPort,
  doc: LosslessDocument,
  request: ImportFixRequest,
  unchanged: () => boolean,
): Promise<ImportFixPlan | null> {
  const large = doc.rowCount > LARGE_OP_CELLS;
  const label = t('loading.fixCells');
  return withBusyIfLarge(large, ui, label, async () => {
    const scan = new ImportFixScan(doc, request.sheet, request.columnRule, request.kind, request.col);
    const done = await forEachIndexSliced(doc.rowCount, (row) => scan.scanRow(row), {
      shouldStop: () => !unchanged(),
      onProgress: large ? (n, total) => ui.setBusy(`${label} (${pct(n, total)}%)`, pct(n, total)) : undefined,
    });
    return done ? scan.plan() : null;
  });
}
