// SPDX-License-Identifier: MIT
/**
 * What a tab goes on with once its file was written, or read another way.
 * Undo reaches past a save (knowledge/domains/undo-redo-and-history.md), but
 * not past a file read another way, which has nothing to do with the changes
 * made before.
 */
import type { LosslessDocument } from '../../core/csv/lossless-document';
import type { SavedTable } from '../../core/csv/saved-document';
import { isCsv, isWorkbook, sortFilterOwnerOf, type EditorDocument } from '../../core/editor-document';
import { validateFilter } from '../../core/workbook/filter';
import type { HistoryEntry } from '../../core/workbook/history';
import { validateSort } from '../../core/workbook/sort';
import type { AppState } from './index';
import type { Tab } from './types';

/** Show `doc` in the tab, without a history. */
export function replaceDocument(state: AppState, tab: Tab, doc: EditorDocument): void {
  tab.doc = doc;
  tab.savedEdits = null;
  tab.history.clear();
  state.clampSelection(tab);
  state.emit('doc');
}

/** What a table has in common with the one a save went on from it with (`isTableAfterSave`). */
const tables = new WeakMap<EditorDocument, object>();

/** Take `next` as the table `doc` still is, though another document: as what a save went on with, or with room for rows. */
export function goesOnAs(doc: EditorDocument, next: EditorDocument): void {
  const table = tables.get(doc) ?? {};
  tables.set(doc, table).set(next, table);
}

/** Whether `doc` is what one or more saves went on with from `before`, so that it shows the same rows. */
export function isTableAfterSave(doc: EditorDocument, before: EditorDocument): boolean {
  const table = tables.get(doc);
  return table !== undefined && table === tables.get(before);
}

/**
 * What `tab` holds now of `doc`, which work or an open panel began with: `doc` itself, or the table one or more
 * saves went on with from it. Null once the tab holds something else.
 */
export function currentTable({ doc: now }: Tab, doc: EditorDocument): EditorDocument | null {
  return now === doc || isTableAfterSave(now, doc) ? now : null;
}

/** Tells, when asked later, whether the user still has the table, or the worksheet, before them that `tab` shows now. */
export function shownFromNow(state: AppState, tab: Tab): () => boolean {
  const { doc } = tab;
  const owner = sortFilterOwnerOf(doc);
  return () =>
    state.activeTab === tab &&
    (tab.doc === doc ? sortFilterOwnerOf(doc) === owner : currentTable(tab, doc) !== null);
}

/**
 * Go on with the CSV-kind table `next`, which a save wrote; it shows the rows as they were, sorted and filtered.
 * When the tab was edited while the file was written, `done` holds the entries done when the save began.
 */
export function goOnAfterSave(
  state: AppState,
  tab: Tab,
  next: SavedTable,
  rewrote: Tab['savedEdits'],
  done?: readonly HistoryEntry[],
): void {
  if (isCsv(tab.doc)) {
    keepSortFilter(tab.doc, next.doc);
  }
  goesOnAs(tab.doc, next.doc);
  tab.doc = next.doc;
  tab.savedEdits = rewrote;
  if (next.goesOn) {
    tab.history.saved(done);
  } else {
    tab.history.clear();
  }
  state.clampSelection(tab);
  state.emit('doc');
}

/** The tab's workbook is what its file holds now. */
export function markWorkbookSaved(state: AppState, tab: Tab): void {
  if (isWorkbook(tab.doc)) {
    tab.doc.markSaved();
    tab.history.saved();
    state.emit('doc');
  }
}

/**
 * Carry a CSV table's sort and filter over to the document that replaces it
 * (the saved table, or the workbook it was converted to), when they still
 * fit its rows and columns.
 */
export function keepSortFilter(from: Pick<LosslessDocument, 'filter' | 'sort'>, to: EditorDocument): void {
  const filter = from.filter && validateFilter(from.filter, to.rowCount, to.columnCount) ? from.filter : null;
  const sort = from.sort && validateSort(from.sort, to.rowCount, to.columnCount) ? from.sort : null;
  if (isCsv(to)) {
    to.filter = filter;
    to.sort = sort;
  } else if (isWorkbook(to)) {
    to.setFilterStateOn(undefined, filter);
    to.activeSheet.sort = sort;
  }
}
