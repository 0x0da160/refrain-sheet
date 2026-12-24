// SPDX-License-Identifier: MIT
/**
 * Data > Clean Up Values > Remove Notes Above Table, also offered by the
 * notes banner: deletes the rows of notes at the top of a CSV file (lines
 * starting with `#`, as a Google Analytics 4 report download has; found by
 * `src/core/csv/leading-notes.ts`) in one undoable step. The deletion is the
 * one Delete Rows makes, so every row that stays keeps its bytes and a save
 * writes the original bytes from the table's first row on. Nothing is
 * deleted unless the person asks. The deletion is noted as a step that
 * Save as Steps can keep (`../csv-step-log.ts`), so next month's report
 * loses its notes in the same run as the other steps.
 */
import { isCsv } from '../../core/editor-document';
import { entryAddedSince, logStep } from '../csv-step-log';
import { t } from '../i18n';
import type { AppState, Tab } from '../state';
import type { NotifyPort } from '../ports/ui-port';
import { refusesCsvRowDeletion } from './csv/row-deletion';
import { warnProtectedAndOfferUnlock } from './shared';

/** Whether `tab` is a CSV file with notes above its table. */
export function hasLeadingNotes(tab: Tab): boolean {
  return isCsv(tab.doc) && tab.doc.leadingNoteRows > 0;
}

/** Delete the notes above `tab`'s table. Resolves true when rows were deleted. */
export async function removeLeadingNotes(state: AppState, ui: NotifyPort, tab: Tab): Promise<boolean> {
  const doc = tab.doc;
  if (!isCsv(doc)) {
    return false;
  }
  const count = doc.leadingNoteRows;
  if (count === 0) {
    return false;
  }
  const rows = Array.from({ length: count }, (_, row) => row);
  if (refusesCsvRowDeletion(ui, doc, rows)) {
    return false;
  }
  // A protected file asks to start editing first.
  if (tab.readOnly && !(await warnProtectedAndOfferUnlock(ui, state, tab, 'book'))) {
    return false;
  }
  if (tab.doc !== doc || doc.leadingNoteRows !== count) {
    return false; // the file changed while the person was deciding
  }
  const filtered = doc.filter !== null;
  const sorted = doc.sort !== null;
  const latest = tab.history.latest;
  if (!state.deleteRowBlocks(tab, [{ index: 0, count }])) {
    return false;
  }
  const entry = entryAddedSince(tab, latest);
  if (entry) {
    // The rows are the notes whatever a filter shows, so the step is saved as done.
    logStep(tab, entry, { step: { tool: 'removeLeadingNotes' }, headerRow: true, unsavable: null });
  }
  ui.notify(t('notify.leadingNotesRemoved', { n: count }), 'info', tab);
  if (filtered && tab.doc.filter === null) {
    ui.notify(t('notify.filterClearedByStructure'), 'info');
  }
  if (sorted && tab.doc.sort === null) {
    ui.notify(t('notify.sortClearedByStructure'), 'info');
  }
  return true;
}
