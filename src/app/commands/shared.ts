// SPDX-License-Identifier: MIT
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { isCsv, isWorkbook } from '../../core/editor-document';
import type { RsfDocument } from '../../core/rsf/document';
import type { CellChange, Operation } from '../../core/workbook/history';
import { pickFiles, type OpenedFile } from '../file-access';
import { openFailedText } from '../open-failure';
import { getMaxFileSize } from '../settings';
import type { AppState, Tab } from '../state';
import type { NotifyPort } from '../ports/ui-port';
import { joinList, withNote } from '../list-text';

/** The file extension of a CSV document. */
export const CSV_EXTENSION = '.csv';
/** The file extension of a tab-separated table, which opens as a CSV document too. */
export const TSV_EXTENSION = '.tsv';
/** The file extension a new JSON Lines table gets. */
export const JSONL_EXTENSION = '.jsonl';
export const XLSX_EXTENSION = '.xlsx';
import { t } from '../i18n';

/** The files the user picks to open. One that cannot be read is told, and the others are opened. */
export function pickToOpen(dom: Document, ui: NotifyPort, accept?: string): Promise<OpenedFile[]> {
  const tell = (name: string, err: unknown): void => ui.notify(openFailedText(name, err), 'error');
  return pickFiles(dom, getMaxFileSize(), accept, tell);
}

/**
 * Whether `tab`'s active sheet is a grid — the only kind column widths mean
 * anything for. True for every plain CSV document (which has no other
 * kind), and for an RSF worksheet whose own `kind` is `'grid'`; false for a
 * Markdown/JSON (and future YAML/plain-text) worksheet, which is a single
 * whole-document cell with no columns to fit. Used to gate column auto-fit
 * (`Commands.isEnabled('sheet.autoFitCols')`, `autoFitOnOpen`, the grid's
 * own context menu and double-click-to-fit).
 */
export function isGridSurface(tab: Tab): boolean {
  return isCsv(tab.doc) || tab.doc.activeSheet.kind === 'grid';
}

/**
 * A blocked mutation's scope: `'book'` for `Tab.readOnly` (the whole
 * document is protected), `'sheet'` for one RSF worksheet's `locked` flag.
 */
export type ProtectedScope = 'book' | 'sheet';

/**
 * Tells the person that `tab` is protected (`scope: 'book'`) or that its
 * worksheet is locked (`scope: 'sheet'`), and offers the way in. Resolves
 * true when they took it, so the caller can go on with the edit that was
 * blocked instead of making them repeat it (`AppState.warnBlocked` passes a
 * retry for that; `ensureRsf` continues).
 *
 * A protected file is a safety default every opened file starts with, so it
 * never interrupts with a modal: the protection banner above the table asks
 * to start editing (`NotifyPort.requestEditing`, design system D-57). A
 * locked worksheet was locked on purpose, so it asks in a dialog offering to
 * unlock it. `sheetId` names the locked worksheet for `scope: 'sheet'`
 * (default: the active one), so the sheet that refused the edit is the one
 * unlocked.
 *
 * Two callers: `AppState`'s own `refuseReadOnlyWrite`/`refuseLockedSheetWrite`
 * guards (wired through `AppState.warnBlocked`, since `AppState` holds no
 * `UiPort` of its own — this is what covers *every* blocked entry point,
 * including the text worksheets' editors) and the commands that
 * guard a protected file themselves (`FileIoCommands.ensureRsf`,
 * `reopenAs`), which already have direct `UiPort`/`AppState` access.
 */
export async function warnProtectedAndOfferUnlock(
  ui: NotifyPort,
  state: AppState,
  tab: Tab,
  scope: ProtectedScope,
  sheetId?: string,
): Promise<boolean> {
  if (scope === 'book') {
    if (!(await ui.requestEditing(tab))) {
      return false;
    }
    state.setReadOnly(tab, false);
    return true;
  }
  const doc = tab.doc;
  if (!isWorkbook(doc)) {
    return false;
  }
  const lockedId = sheetId ?? doc.activeSheetId;
  const sheetName = doc.sheetById(lockedId)?.name ?? doc.activeSheet.name;
  const unlock = await ui.confirm(
    t('dialog.warnProtected.sheetTitle'),
    t('dialog.warnProtected.sheetMessage', { name: sheetName }),
    t('dialog.warnProtected.unlock'),
    t('dialog.warnProtected.cancel'),
  );
  if (!unlock) {
    return false;
  }
  state.setSheetLocked(tab, lockedId, false);
  return true;
}

/**
 * Whether `tab` is a protected file, so that `command` is not done now. All of
 * it is done once the person starts editing: the write guards would do only
 * the write again, and not what follows from it, such as a table that takes
 * in what is typed below it.
 */
export function waitsForEditing(state: AppState, tab: Tab, command: () => void): boolean {
  if (tab.readOnly) {
    state.warnBlocked?.(tab, 'book', command);
  }
  return tab.readOnly;
}

/**
 * Asks for what an edit to `tab`'s active sheet needs before the dialog or
 * the confirmation that leads to it: to start editing a protected file, then
 * to unlock the worksheet when it is locked. Resolves true when the edit can
 * go ahead. Asking first, rather than letting the write guards ask after the
 * person has confirmed, means the confirmed edit is applied there and then,
 * with its notices (and, on a CSV file, its saved-steps log entry), instead
 * of being replayed later by the guard's retry.
 */
export async function offerEditAccess(ui: NotifyPort, state: AppState, tab: Tab): Promise<boolean> {
  if (tab.readOnly && !(await warnProtectedAndOfferUnlock(ui, state, tab, 'book'))) {
    return false;
  }
  const doc = tab.doc;
  if (isWorkbook(doc) && doc.activeSheet.locked) {
    return warnProtectedAndOfferUnlock(ui, state, tab, 'sheet');
  }
  return true;
}

/**
 * Whether every row of a CSV that `range` touches already has the cells it
 * covers. Only then can they be written without converting the file: a CSV
 * takes new values into the fields it has, never new fields or rows.
 */
export function fitsInCsv(
  doc: LosslessDocument,
  range: { top: number; bottom: number; right: number },
): boolean {
  if (range.bottom >= doc.rowCount) {
    return false;
  }
  for (let row = range.top; row <= range.bottom; row++) {
    if (range.right >= doc.fieldCount(row)) {
      return false;
    }
  }
  return true;
}

/**
 * The change that makes a CSV cell read `value`. Null stands for what the
 * file itself holds there, on both sides, so writing the original value back
 * removes the edit and the cell saves byte for byte.
 */
export function csvCellChange(doc: LosslessDocument, row: number, col: number, value: string): CellChange {
  return {
    row,
    col,
    before: doc.isEdited(row, col) ? doc.getValue(row, col) : null,
    after: value === doc.getOriginalValue(row, col) ? null : value,
  };
}

/**
 * Cell-count threshold above which an operation counts as "large": its
 * read/prepare phase runs in cooperative time slices behind the progress
 * indicator (with a percentage), and the atomic apply is wrapped in the busy
 * state. Below the threshold operations complete imperceptibly fast and run
 * synchronously.
 */
export const LARGE_OP_CELLS = 20_000;

/**
 * Byte threshold above which opening a file counts as "large" for busy-overlay
 * purposes. Unlike other gated operations, a file's cell count is unknown
 * until it has been parsed, so its byte size stands in as the upfront signal.
 * Sized from `knowledge/operations/performance-measurements.md`'s own CSV benchmark (~200,000 cells /
 * ~11 MB, roughly 9 bytes/cell) to track {@link LARGE_OP_CELLS} at a
 * comparable scale.
 */
export const LARGE_OPEN_BYTES = 200_000;

/** What a tab takes from `file` when it shows that file itself, not a new document made from it. */
export function fromFile({
  bytes,
  handle,
  stamp,
  drive,
}: OpenedFile): Pick<Tab, 'diskStamp' | 'fileSize' | 'drive'> {
  return { diskStamp: handle ? (stamp ?? null) : null, fileSize: bytes.length, drive: drive ?? null };
}

/**
 * Whole-number progress percentage for loading labels. Uses floor so 100% is
 * never shown while work remains — a label only reads 100% after the
 * operation has actually completed.
 */
export function pct(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0;
}

/** Show with `label` how much of the work is done, and `detail` after it. With `onCancel`, the user can stop it. */
export function showProgress(
  ui: NotifyPort,
  label: string,
  done: number,
  total: number,
  { detail, onCancel }: { detail?: string; onCancel?: () => void } = {},
): void {
  const percent = pct(done, total);
  const parts = [`${percent}%`, ...(detail === undefined ? [] : [detail])];
  ui.setBusy(withNote(label, joinList(parts)), percent, ...(onCancel ? [onCancel] : []));
}

/**
 * Yield to the browser so a just-shown busy indicator actually paints
 * before a synchronous, CPU-heavy step (parsing, serializing) blocks the
 * main thread. Two animation frames guarantee a paint has occurred; falls
 * back to a macrotask where rAF is unavailable (tests, workers).
 */
export function nextPaint(): Promise<void> {
  const raf = (globalThis as { requestAnimationFrame?: (cb: () => void) => void }).requestAnimationFrame;
  if (typeof raf === 'function') {
    return new Promise((resolve) => raf(() => raf(() => resolve())));
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Run a heavy operation behind the busy indicator. The label is shown, the
 * UI is given a chance to paint it, the work runs, and the indicator is
 * always cleared afterwards (even on error).
 */
export async function withBusy<T>(ui: NotifyPort, label: string, work: () => T | Promise<T>): Promise<T> {
  ui.setBusy(label);
  await nextPaint();
  try {
    return await work();
  } finally {
    ui.setBusy(null);
  }
}

/**
 * Run `work` behind the busy indicator only when `large` is true; otherwise
 * run it directly with no overlay. Small operations (below whichever
 * size threshold the caller already checked — {@link LARGE_OP_CELLS} or
 * {@link LARGE_OPEN_BYTES}) complete imperceptibly fast, so paying the
 * indicator's guaranteed show/paint/hide cost would only produce a flicker.
 */
export async function withBusyIfLarge<T>(
  large: boolean,
  ui: NotifyPort,
  label: string,
  work: () => T | Promise<T>,
): Promise<T> {
  return large ? withBusy(ui, label, work) : work();
}

/**
 * Runs a side panel whose Apply keeps it open: `open` receives the handler
 * the panel calls for every Apply/Clear the user presses, and each result is
 * applied immediately, one history entry per press. A result the promise
 * itself resolves with (a UI that closes on Apply) is applied the same way.
 * Resolves true when anything was applied before the panel closed.
 */
export async function applyWhileOpen<R>(
  open: (onApply: (result: R) => Promise<boolean>) => Promise<R | null>,
  apply: (result: R) => boolean | Promise<boolean>,
): Promise<boolean> {
  let applied = false;
  const run = async (result: R): Promise<boolean> => {
    const ok = await apply(result);
    applied ||= ok;
    return ok;
  };
  const result = await open(run);
  if (result) {
    await run(result);
  }
  return applied;
}

/**
 * Row 1 of a CSV file, or the row `row` (from 0), one value per column (''
 * past the row's last field): the headings when it holds them.
 */
export function headingsOf(doc: LosslessDocument, row = 0): string[] {
  const fields = row < doc.rowCount ? doc.fieldCount(row) : 0;
  return Array.from({ length: doc.columnCount }, (_, col) => (col < fields ? doc.getValue(row, col) : ''));
}

/** Row/column inserts that grow the grid to contain `dest`, in the same history entry. */
export function growOps(doc: RsfDocument, dest: { bottom: number; right: number }): Operation[] {
  const ops: Operation[] = [];
  const needRows = Math.max(0, dest.bottom + 1 - doc.rowCount);
  const needCols = Math.max(0, dest.right + 1 - doc.columnCount);
  if (needRows > 0) {
    ops.push({
      type: 'rows',
      action: 'insert',
      index: doc.rowCount,
      count: needRows,
      data: Array.from({ length: needRows }, () => []),
    });
  }
  if (needCols > 0) {
    ops.push({
      type: 'cols',
      action: 'insert',
      index: doc.columnCount,
      count: needCols,
      data: Array.from({ length: needCols }, () => []),
    });
  }
  return ops;
}
