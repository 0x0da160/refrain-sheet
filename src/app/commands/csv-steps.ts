// SPDX-License-Identifier: MIT
/**
 * Running saved steps on an open CSV file (docs/proposals/csv-steps.md).
 * The steps are planned first, without touching the document
 * (`src/core/csv/steps-plan.ts`), and then applied as one history entry:
 * the cell changes, then the row deletion. One Undo undoes the whole run, a
 * step the file refuses leaves the file as it was, and a save rewrites only
 * the changed fields and drops only the deleted rows, as when the tools run
 * one by one.
 *
 * A run is refused while a filter or a sort is on: the tools leave the rows
 * a filter hides alone, so the same steps would not do the same thing as
 * last time. Choosing the columns and showing the result are the caller's.
 */
import { planCsvSteps } from '../../core/csv/steps-plan';
import type { CsvSteps, ResolvedCsvStep } from '../../core/csv-steps';
import { isCsv } from '../../core/editor-document';
import type { Operation } from '../../core/workbook/history';
import { logStep } from '../csv-step-log';
import { t } from '../i18n';
import type { AppState, Tab } from '../state';
import type { NotifyPort } from '../ui-port';
import { refusesCsvRowDeletion } from './csv-row-deletion';
import { LARGE_OP_CELLS, pct, warnProtectedAndOfferUnlock, withBusyIfLarge } from './shared';

/** What a run did, or why it did nothing. */
export type CsvStepsRunOutcome =
  /** Applied as one history entry; per step, the cells changed or the rows deleted. */
  | { ok: true; counts: number[] }
  | {
      ok: false;
      /**
       * `not-csv`: the tab is not a CSV file. `filtered`, `sorted`: a filter or
       * a sort is on. `unsaved`: rows cannot be deleted from a file never
       * saved this way. `protected`: the user kept the file protected.
       * `refused`: the file cannot delete the rows `step` would (the notice
       * says why). `nothing`: no step changes anything. `stopped`: the file
       * changed while the steps were planned. `not-applied`: a write guard
       * turned the result down.
       */
      reason:
        | 'not-csv'
        | 'filtered'
        | 'sorted'
        | 'unsaved'
        | 'protected'
        | 'refused'
        | 'nothing'
        | 'stopped'
        | 'not-applied';
      step?: number;
    };

export class CsvStepsCommands {
  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort,
  ) {}

  /**
   * Run `steps` on `tab`'s CSV file, their columns at the positions
   * `resolved` gives (`resolveCsvSteps`, one per step, in order).
   */
  async run(tab: Tab, steps: CsvSteps, resolved: readonly ResolvedCsvStep[]): Promise<CsvStepsRunOutcome> {
    if (resolved.length !== steps.steps.length) {
      throw new Error('every step needs its columns');
    }
    const doc = tab.doc;
    if (!isCsv(doc)) {
      return { ok: false, reason: 'not-csv' };
    }
    if (doc.filter !== null) {
      return { ok: false, reason: 'filtered' };
    }
    if (doc.sort !== null) {
      return { ok: false, reason: 'sorted' };
    }
    const firstDeletion = resolved.findIndex((step) => step.kind === 'removeDuplicateRows');
    if (firstDeletion >= 0) {
      // A file never saved rebuilds itself to delete rows, which one entry cannot hold with the edits.
      if (tab.neverSaved) {
        return { ok: false, reason: 'unsaved', step: firstDeletion };
      }
      if (refusesCsvRowDeletion(this.ui, doc, [])) {
        return { ok: false, reason: 'refused', step: firstDeletion };
      }
    }
    // A protected file asks to start editing before the work, not after it.
    if (tab.readOnly && !(await warnProtectedAndOfferUnlock(this.ui, this.state, tab, 'book'))) {
      return { ok: false, reason: 'protected' };
    }
    const revision = doc.revisionCounter;
    const unchanged = (): boolean => tab.doc === doc && doc.revisionCounter === revision;
    const columns = resolved.reduce((sum, step) => sum + step.columns.length, 0);
    const large = doc.rowCount * columns > LARGE_OP_CELLS;
    const label = t('loading.cleanUp');
    const planned = await withBusyIfLarge(large, this.ui, label, () =>
      planCsvSteps(doc, resolved, {
        headerRow: steps.headerRow,
        shouldStop: () => !unchanged(),
        onProgress: large
          ? (done, total) => this.ui.setBusy(`${label} (${pct(done, total)}%)`, pct(done, total))
          : undefined,
      }),
    );
    if (!planned || !unchanged()) {
      return { ok: false, reason: 'stopped' };
    }
    if ('refused' in planned) {
      refusesCsvRowDeletion(this.ui, doc, planned.refused.rows);
      return { ok: false, reason: 'refused', step: planned.refused.step };
    }
    const { changes, deletion, counts } = planned.plan;
    const ops: Operation[] = [];
    if (changes.length > 0) {
      ops.push({ type: 'cells', changes });
    }
    if (deletion) {
      ops.push({ type: 'csvRows', action: 'delete', records: deletion.records });
    }
    if (ops.length === 0) {
      return { ok: false, reason: 'nothing' };
    }
    const entry = { label: 'history.runSteps', ops };
    if (!this.state.pushEntry(tab, entry)) {
      return { ok: false, reason: 'not-applied' };
    }
    for (const step of steps.steps) {
      logStep(tab, entry, { step, headerRow: steps.headerRow, unsavable: null });
    }
    return { ok: true, counts };
  }
}
