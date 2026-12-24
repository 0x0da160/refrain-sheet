// SPDX-License-Identifier: MIT
/**
 * Remove Duplicate Rows… on a CSV file
 * (knowledge/domains/csv-preservation-guarantee.md): the rows that repeat an
 * earlier row in the chosen columns are deleted in one undoable step, the first of each kept. Which rows match
 * is decided in `src/core/csv/row-dedupe.ts`; the deletion is the same one
 * Delete Rows makes, so every row that stays keeps its bytes. With a filter
 * on, only the rows it shows are compared and deleted, and the count the
 * dialog shows is taken before anything is deleted.
 */
import { DuplicateRowFinder, type DuplicateRows } from '../../core/csv/row-dedupe';
import { stepColumnsOf } from '../../core/csv/steps';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { isCsv } from '../../core/editor-document';
import { columnLabel } from '../../core/formula';
import { forEachIndexSliced } from '../../core/scheduler';
import { entryAddedSince, logStep } from '../csv-step-log';
import { t } from '../i18n';
import type { AppState, Tab } from '../state';
import type {
  NotifyPort,
  RangeDialogsPort,
  RemoveDuplicatesChoice,
  RemoveDuplicatesPreview,
} from '../ports/ui-port';
import { refusesCsvRowDeletion } from './csv/row-deletion';
import { headingsOf, LARGE_OP_CELLS, pct, warnProtectedAndOfferUnlock, withBusyIfLarge } from './shared';

const number = (n: number): string => n.toLocaleString('en-US');

/** The runs of consecutive rows in `rows` (ascending), as `{ index, count }` blocks. */
function blocksOf(rows: readonly number[]): Array<{ index: number; count: number }> {
  const blocks: Array<{ index: number; count: number }> = [];
  for (const row of rows) {
    const last = blocks[blocks.length - 1];
    if (last && last.index + last.count === row) {
      last.count += 1;
    } else {
      blocks.push({ index: row, count: 1 });
    }
  }
  return blocks;
}

export class RemoveDuplicatesCommands {
  /** Bumped by every count, so a count the user has already changed the options of stops early. */
  private generation = 0;

  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & RangeDialogsPort,
  ) {}

  /** Open the dialog for `tab`'s CSV file and delete what the user confirms. Resolves true when rows were deleted. */
  async open(tab: Tab): Promise<boolean> {
    const doc = tab.doc;
    if (!isCsv(doc) || (!tab.neverSaved && refusesCsvRowDeletion(this.ui, doc, []))) {
      return false;
    }
    // A protected file asks to start editing before the dialog, not after it.
    if (tab.readOnly && !(await warnProtectedAndOfferUnlock(this.ui, this.state, tab, 'book'))) {
      return false;
    }
    const revision = doc.revisionCounter;
    const unchanged = (): boolean => tab.doc === doc && doc.revisionCounter === revision;
    const hidden = this.state.hiddenRows(tab);
    const columns = Array.from({ length: doc.columnCount }, (_, col) => ({
      letter: columnLabel(col),
      heading: doc.rowCount > 1 && col < doc.fieldCount(0) ? doc.getValue(0, col) : '',
    }));
    const choice = await this.ui.chooseRemoveDuplicates({
      columns,
      offerHeaderRow: doc.rowCount > 1,
      hiddenRows: hidden?.size ?? 0,
      preview: (options) => this.count(doc, hidden, options, unchanged),
    });
    this.generation += 1; // a count still running for the closed dialog stops
    if (!choice || !unchanged()) {
      return false;
    }
    const large = doc.rowCount * choice.columns.length > LARGE_OP_CELLS;
    const label = t('loading.removeDuplicates');
    const found = await withBusyIfLarge(large, this.ui, label, () =>
      this.scan(
        doc,
        hidden,
        choice,
        () => !unchanged(),
        large
          ? (done, total) => {
              this.ui.setBusy(`${label} (${pct(done, total)}%)`, pct(done, total));
            }
          : undefined,
      ),
    );
    if (!found || !unchanged()) {
      return false;
    }
    if (found.duplicates.length === 0) {
      this.ui.notify(t('notify.noDuplicateRows'), 'info');
      return false;
    }
    if (!tab.neverSaved && refusesCsvRowDeletion(this.ui, doc, found.duplicates)) {
      return false;
    }
    const sorted = doc.sort !== null;
    const filtered = doc.filter !== null;
    const headings = choice.headerRow ? headingsOf(doc) : null;
    const latest = tab.history.latest;
    if (!this.state.deleteRowBlocks(tab, blocksOf(found.duplicates))) {
      return false;
    }
    const entry = entryAddedSince(tab, latest);
    if (entry) {
      logStep(tab, entry, {
        step: { tool: 'removeDuplicateRows', columns: stepColumnsOf(choice.columns, headings) },
        headerRow: choice.headerRow,
        unsavable: hidden !== null && hidden.size > 0 ? 'filtered' : null,
      });
    }
    this.ui.notify(t('notify.duplicateRowsRemoved', { n: number(found.duplicates.length) }), 'info', tab);
    if (filtered && tab.doc.filter === null) {
      this.ui.notify(t('notify.filterClearedByStructure'), 'info');
    }
    if (sorted && tab.doc.sort === null) {
      this.ui.notify(t('notify.sortClearedByStructure'), 'info');
    }
    return true;
  }

  /** Look for duplicates as `choice` says, in time slices; null when stopped. */
  private async scan(
    doc: LosslessDocument,
    hidden: ReadonlySet<number> | null,
    choice: RemoveDuplicatesChoice,
    stop: () => boolean,
    onProgress?: (done: number, total: number) => void,
  ): Promise<DuplicateRows | null> {
    const finder = new DuplicateRowFinder(doc, choice.columns);
    const top = choice.headerRow && doc.rowCount > 1 ? 1 : 0;
    const done = await forEachIndexSliced(
      doc.rowCount - top,
      (i) => {
        const row = top + i;
        if (!hidden?.has(row)) {
          finder.add(row);
        }
      },
      { shouldStop: stop, onProgress },
    );
    return done && !stop() ? finder.result : null;
  }

  /** What `choice` would delete, deleting nothing; null when a newer count or a closed dialog replaced it. */
  private async count(
    doc: LosslessDocument,
    hidden: ReadonlySet<number> | null,
    choice: RemoveDuplicatesChoice,
    unchanged: () => boolean,
  ): Promise<RemoveDuplicatesPreview | null> {
    const generation = ++this.generation;
    if (choice.columns.length === 0) {
      return { rows: 0, duplicates: 0, blank: 0, undecodable: 0 };
    }
    const found = await this.scan(doc, hidden, choice, () => generation !== this.generation || !unchanged());
    if (!found) {
      return null;
    }
    return {
      rows: found.compared + found.blank + found.undecodable,
      duplicates: found.duplicates.length,
      blank: found.blank,
      undecodable: found.undecodable,
    };
  }
}
