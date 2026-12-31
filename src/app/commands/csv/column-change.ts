// SPDX-License-Identifier: MIT
/**
 * Changing the columns of an open CSV file without converting it
 * (knowledge/domains/csv-preservation-guarantee.md): what is checked and
 * asked first, and the change as one undoable step. The bytes are written by
 * `src/core/csv/column-change.ts`; Undo keeps the file as it was before each
 * change, until the next save.
 */
import { changeColumns, tableWidth } from '../../../core/csv/column-change';
import type { LosslessDocument } from '../../../core/csv/lossless-document';
import { memoryHeld } from '../../../core/csv/memory-use';
import { isCsv } from '../../../core/editor-document';
import { columnLabel } from '../../../core/formula';
import { runInSlices, stoppable, type PacedWork } from '../../../core/paced-work';
import {
  filteredRowsOf,
  setFilteredRows,
  shiftFilter,
  validateFilter,
  type SheetFilter,
} from '../../../core/workbook/filter';
import { entryAddedSince, logColumnChange } from '../../csv-step-log';
import { t } from '../../i18n';
import { inGiB } from '../../open-failure';
import type { GridActionsPort } from '../../ports/grid-actions-port';
import type { CsvTableDialogsPort, NotifyPort, TableColumn } from '../../ports/ui-port';
import type { AppState, Tab } from '../../state';
import { deleteColWidths, insertColWidths } from '../../state/col-widths';
import { readShown } from '../long-read';
import { betweenSaves } from '../one-save';
import { headingsOf, LARGE_OP_CELLS, offerEditAccess, showProgress, withBusyIfLarge } from '../shared';
import { viewNotices } from '../structure-notices';
import { isMuchMemory } from './large-open';
import { unsafeEncodingOf } from './row-deletion';

export interface ColumnsDeps {
  readonly state: AppState;
  readonly ui: NotifyPort & CsvTableDialogsPort;
  readonly grid: () => GridActionsPort | null;
}

/** A change to the columns of a CSV file, as one step. */
interface ColumnsStep {
  /** The column where they are added, or the first one that is deleted. */
  at: number;
  /** The history label, a locale key. */
  label: string;
  /** The document with the change made to it, or null when it cannot be made. */
  make: (doc: LosslessDocument) => PacedWork<LosslessDocument | null>;
}

/** The columns of the table in `doc`, each with what the first row of the table has in it. */
export function tableColumnsOf(doc: LosslessDocument): TableColumn[] {
  const headings = headingsOf(doc, doc.leadingNoteRows);
  return headings.slice(0, tableWidth(doc)).map((heading, col) => ({ letter: columnLabel(col), heading }));
}

/**
 * Whether the columns of `tab`'s CSV file can be changed as it is, after
 * asking to start editing a protected one. `convert` when the user can only
 * change them in a spreadsheet and `canConvert`; null when nothing is to be
 * done. Where the columns are not certain, in rows with malformed quotes or
 * another number of values, the user is shown those rows.
 */
export async function mayChangeColumns(
  { state, ui, grid }: ColumnsDeps,
  tab: Tab,
  canConvert: boolean,
): Promise<'change' | 'convert' | null> {
  const { doc } = tab;
  if (!isCsv(doc)) {
    return null;
  }
  const encoding = unsafeEncodingOf(doc);
  if (encoding !== null) {
    if (canConvert) {
      return 'convert';
    }
    ui.notify(t('notify.csvColumnsNotChanged.encoding', { encoding }), 'warn');
    return null;
  }
  const problems = doc.diagnostics.filter(({ row }) => row > doc.leadingNoteRows);
  if (problems.length > 0) {
    const answer = await ui.showUnsoundRows({ problems, canConvert });
    if (answer !== null && answer !== 'convert' && state.activeTab === tab) {
      grid()?.goToCell(answer.row, 0);
    }
    return answer === 'convert' ? 'convert' : null;
  }
  return (await offerEditAccess(ui, state, tab)) ? 'change' : null;
}

/** Adds `count` empty columns to the table of `tab`'s CSV file at `at`, or at its right end when `at` is beyond it. */
export function insertCsvColumns(deps: ColumnsDeps, tab: Tab, at: number, count: number): Promise<boolean> {
  // Notes above the table can be wider than the table itself.
  const place = isCsv(tab.doc) ? Math.min(at, tableWidth(tab.doc)) : at;
  return changeCsvColumns(deps, tab, {
    at: place,
    label: 'history.insertCols',
    make: (doc) => changeColumns(doc, { kind: 'add', at: place, count }),
  });
}

/** Deletes `count` columns from `at` out of `tab`'s CSV file. */
export function deleteCsvColumns(deps: ColumnsDeps, tab: Tab, at: number, count: number): Promise<boolean> {
  return changeCsvColumns(deps, tab, {
    at,
    label: 'history.deleteCols',
    make: (doc) => changeColumns(doc, { kind: 'delete', at, count: Math.min(count, tableWidth(doc) - at) }),
  });
}

/**
 * Makes the change `step` to `tab`'s CSV file, asked for with
 * {@link mayChangeColumns}, and tells what became of the filter and the sort.
 * What is typed while a large file is worked on is part of the result.
 * Resolves false, and says so, when the change could not be made.
 */
export async function changeCsvColumns(
  { state, ui }: ColumnsDeps,
  tab: Tab,
  step: ColumnsStep,
): Promise<boolean> {
  if (!isCsv(tab.doc) || !(await mayKeepAnother(ui, tab, tab.doc))) {
    return false;
  }
  const large = tab.doc.rowCount * Math.max(1, tab.doc.columnCount) > LARGE_OP_CELLS;
  const label = t('loading.changeColumns');
  const onProgress = large ? (done: number): void => showProgress(ui, label, done, 1) : undefined;
  const changed = await betweenSaves(ui, tab, () =>
    withBusyIfLarge(large, ui, label, async () => {
      const after = await readShown(state, tab, (doc, isChanged) =>
        isCsv(doc) ? runInSlices(stoppable(step.make(doc), isChanged), onProgress) : null,
      );
      // Nothing is awaited from here on: what the tab holds is what was read.
      return after !== null && replaceTable({ state, ui }, tab, after, step);
    }),
  );
  if (!changed) {
    ui.notify(t('notify.csvColumnsNotChanged'), 'warn');
  }
  return changed;
}

/** Puts `after` in `tab`, as the document it holds with columns added or deleted at `at`. */
function replaceTable(
  { state, ui }: { state: AppState; ui: NotifyPort },
  tab: Tab,
  after: LosslessDocument,
  { at, label }: ColumnsStep,
): boolean {
  const before = tab.doc;
  if (!isCsv(before)) {
    return false;
  }
  const tellViewChanges = viewNotices(ui, tab);
  const added = tableWidth(after) - tableWidth(before);
  const widths = tab.colWidths;
  const colWidths = {
    before: widths.slice(),
    after: added > 0 ? insertColWidths(widths, at, added) : deleteColWidths(widths, at, -added),
  };
  after.filter = before.filter && movedFilter(before.filter, at, added, after);
  // Undo brings the filter back but, as in a workbook, not the sort.
  before.sort = null;
  const { latest } = tab.history;
  if (!state.pushEntry(tab, { label, ops: [{ type: 'csvStructure', before, after, colWidths }] })) {
    return false;
  }
  const entry = entryAddedSince(tab, latest);
  if (entry) {
    logColumnChange(tab, entry);
  }
  tellViewChanges();
  return true;
}

/** `filter` for the table `after`, in which `added` columns more (or fewer) begin at `at`; null when none of it is left. */
function movedFilter(
  filter: SheetFilter,
  at: number,
  added: number,
  after: LosslessDocument,
): SheetFilter | null {
  const moved = shiftFilter(filter, 'col', added > 0 ? 'insert' : 'delete', at, Math.abs(added));
  const valid = moved && validateFilter(moved.filter, after.rowCount, after.columnCount);
  const hidden = filteredRowsOf(filter);
  if (valid && hidden && !moved.dropped) {
    setFilteredRows(valid, hidden);
  }
  return valid;
}

/** The CSV documents `tab` keeps: the one it holds, and the ones Undo puts back. */
function* keptDocuments(tab: Tab): Generator<LosslessDocument> {
  if (isCsv(tab.doc)) {
    yield tab.doc;
  }
  for (const op of tab.history.entries.flatMap(({ ops }) => ops)) {
    if (op.type === 'csvStructure') {
      yield op.before;
      yield op.after;
    }
  }
}

/**
 * Whether to make one more document out of `doc` in `tab`, whose size is
 * about the same. Asked only when that takes much of the memory of the
 * device: when there is not enough, the browser ends the whole page.
 */
async function mayKeepAnother(ui: NotifyPort, tab: Tab, doc: LosslessDocument): Promise<boolean> {
  const memory = memoryHeld(keptDocuments(tab)) + memoryHeld([doc]);
  return (
    !isMuchMemory(memory) ||
    ui.confirm(
      t('dialog.largeColumns.title'),
      t('dialog.largeColumns.message', { memory: inGiB(memory) }),
      t('dialog.largeColumns.ok'),
      t('dialog.largeColumns.cancel'),
    )
  );
}
