// SPDX-License-Identifier: MIT
/**
 * Hidden rows, columns and worksheets as the rest of the app meets them: what
 * is not shown, where the selection goes instead, and the undo steps that
 * hide and show. The rows and columns themselves are
 * `src/core/workbook/hidden-lines.ts`.
 *
 * Rows a filter hides (`AppState.hiddenRows`) are left out of what is done to
 * a selection; rows and columns a person hid are only not drawn, so copying,
 * clearing or formatting a range over them reaches them too.
 */
import { isWorkbook, type EditorDocument } from '../../core/editor-document';
import {
  hiddenLines,
  spansWithin,
  tidySpans,
  withShown,
  type HiddenSpan,
  type HiddenSpans,
} from '../../core/workbook/hidden-lines';
import type { HistoryEntry, Operation } from '../../core/workbook/history';
import type { Worksheet } from '../../core/workbook/worksheet';
import type { AppState } from './index';
import { shownCell } from './merged-cells';
import type { Selection, Tab } from './types';

export type LineAxis = 'row' | 'col';

type Shows = Pick<Tab, 'doc'>;

const NONE: HiddenSpans = [];

/** Whether a worksheet's rows and columns can be hidden: a sheet of cells that is no grid paper. */
const holdsHidden = (sheet: Worksheet): boolean => sheet.kind === 'grid' && sheet.paper === undefined;

/** The worksheet a tab shows if its rows and columns can be hidden, else null. */
export const sheetWithLines = ({ doc }: Shows): Worksheet | null =>
  isWorkbook(doc) && holdsHidden(doc.activeSheet) ? doc.activeSheet : null;

/** The rows, or the columns, a person hid on a worksheet. */
export const hiddenLinesOn = (sheet: Worksheet, axis: LineAxis): HiddenSpans =>
  holdsHidden(sheet) ? sheet[axis === 'row' ? 'hiddenRows' : 'hiddenCols'] : NONE;

/** The rows, or the columns, a person hid on the worksheet a tab shows. */
export const hiddenSpansOf = ({ doc }: Shows, axis: LineAxis): HiddenSpans =>
  isWorkbook(doc) ? hiddenLinesOn(doc.activeSheet, axis) : NONE;

/** The columns not shown, or null for none. The same ones answer with the same set. */
export function unseenCols(tab: Shows): ReadonlySet<number> | null {
  const spans = hiddenSpansOf(tab, 'col');
  return spans.length > 0 ? hiddenLines(spans) : null;
}

const unions = new WeakMap<HiddenSpans, { filtered: ReadonlySet<number>; all: ReadonlySet<number> }>();

/** The rows not shown, by the filter or by hand, or null for none. The same ones answer with the same set. */
export function unseenRows(state: Pick<AppState, 'hiddenRows'>, tab: Tab): ReadonlySet<number> | null {
  const filtered = state.hiddenRows(tab);
  const spans = hiddenSpansOf(tab, 'row');
  if (spans.length === 0) {
    return filtered;
  }
  if (!filtered || filtered.size === 0) {
    return hiddenLines(spans);
  }
  let union = unions.get(spans);
  if (union?.filtered !== filtered) {
    union = { filtered, all: new Set([...filtered, ...hiddenLines(spans)]) };
    unions.set(spans, union);
  }
  return union.all;
}

/** `line`, or the shown one next after it, or else before it; `line` itself when none is shown. */
function shownLine(line: number, count: number, hidden: ReadonlySet<number> | null): number {
  if (!hidden?.has(line)) {
    return line;
  }
  let next = line;
  while (next < count && hidden.has(next)) next += 1;
  if (next < count) {
    return next;
  }
  next = line;
  while (next >= 0 && hidden.has(next)) next -= 1;
  return next >= 0 ? next : line;
}

/** The cell at `at`, or the nearest one that is not in a row or column a person hid. */
export function nearestShownCell(tab: Shows, at: Selection): Selection {
  const rows = hiddenSpansOf(tab, 'row');
  return {
    row: shownLine(at.row, tab.doc.rowCount, rows.length > 0 ? hiddenLines(rows) : null),
    col: shownLine(at.col, tab.doc.columnCount, unseenCols(tab)),
  };
}

/** The cell a worksheet starts with: its first one that is shown, or null when it has none. */
export const firstCell = (doc: EditorDocument): Selection | null =>
  doc.rowCount > 0 ? shownCell({ doc }, nearestShownCell({ doc }, { row: 0, col: 0 })) : null;

/** After `entry` was applied: a selection starting in a row or column it hid goes to one that is shown. */
export function leaveHidden(tab: Tab, entry: HistoryEntry): void {
  const sheetId = isWorkbook(tab.doc) ? tab.doc.activeSheetId : undefined;
  const hides = entry.ops.some((op) => op.type === 'hiddenLines' && op.sheetId === sheetId);
  if (!hides || !tab.selection) {
    return;
  }
  // Merged cells that are only partly hidden are still shown, by their first cell.
  const { row, col } = shownCell(tab, nearestShownCell(tab, tab.selection));
  if (row !== tab.selection.row || col !== tab.selection.col) {
    tab.selection = { row, col };
    tab.anchor = null;
    tab.selectionKind = 'cell';
  }
}

/** Swap the hidden rows or columns of the active worksheet as one undo step. */
function swapSpans(
  state: AppState,
  tab: Tab,
  label: string,
  swaps: { axis: LineAxis; after: HiddenSpans }[],
): boolean {
  const sheet = sheetWithLines(tab);
  if (!sheet) {
    return false;
  }
  const ops = swaps.map(({ axis, after }): Operation => ({
    type: 'hiddenLines',
    axis,
    before: hiddenSpansOf(tab, axis),
    after,
    sheetId: sheet.id,
  }));
  return state.pushEntry(tab, { label, sheetId: sheet.id, ops });
}

/** How many rows, or columns, the active worksheet has. */
const lineCount = (tab: Shows, axis: LineAxis): number =>
  axis === 'row' ? tab.doc.rowCount : tab.doc.columnCount;

/** The rows or columns `from` to `to` without the rows a filter hides, which nothing is done to. */
export function shownAmong(state: AppState, tab: Tab, axis: LineAxis, from: number, to: number): HiddenSpans {
  const filtered = axis === 'row' ? state.hiddenRows(tab) : null;
  if (!filtered) {
    return [{ from, to }];
  }
  const lines: HiddenSpan[] = [];
  for (let line = from; line <= to; line++) {
    if (!filtered.has(line)) {
      lines.push({ from: line, to: line });
    }
  }
  return tidySpans(lines);
}

/**
 * The rows or columns a person hid that would be right before `line`, or
 * right after it (`step` 1), as the sheet is drawn: up to the next one that
 * is shown, whose place says where they are missing. `next` is that one, or
 * null at the sheet's edge.
 */
export function hiddenBeside(
  state: AppState,
  tab: Tab,
  axis: LineAxis,
  line: number,
  step: 1 | -1,
): { lines: HiddenSpans; next: number | null } {
  const byRow = axis === 'row';
  const unseen = byRow ? unseenRows(state, tab) : unseenCols(tab);
  const lineAt = (place: number): number => (byRow ? state.docRow(tab, place) : place);
  const count = lineCount(tab, axis);
  const start = byRow ? state.sortSlot(tab, line) : line;
  let end = start + step;
  while (end >= 0 && end < count && unseen?.has(lineAt(end))) end += step;
  const next = end >= 0 && end < count ? lineAt(end) : null;
  const spans = hiddenSpansOf(tab, axis);
  const [first, last] = step === 1 ? [start + 1, end - 1] : [end + 1, start - 1];
  if (spans.length === 0 || last < first) {
    return { lines: NONE, next };
  }
  if (!byRow || !tab.doc.sort) {
    return { lines: spansWithin(spans, first, last), next };
  }
  // A sort draws its rows elsewhere, so the ones missing here need not follow one another.
  const hidden = hiddenLines(spans);
  const rows: HiddenSpan[] = [];
  for (let place = first; place <= last; place++) {
    const row = lineAt(place);
    if (hidden.has(row)) {
      rows.push({ from: row, to: row });
    }
  }
  return { lines: tidySpans(rows), next };
}

/** The rows or columns a person hid among `from` to `to` and right next to them. */
export function hiddenAround(
  state: AppState,
  tab: Tab,
  axis: LineAxis,
  from: number,
  to: number,
): HiddenSpans {
  const spans = hiddenSpansOf(tab, axis);
  if (spans.length === 0) {
    return spans;
  }
  return tidySpans([
    ...spansWithin(spans, from, to),
    ...hiddenBeside(state, tab, axis, from, -1).lines,
    ...hiddenBeside(state, tab, axis, to, 1).lines,
  ]);
}

/** Whether hiding `lines` too would leave no row, or no column, of the sheet to see. */
export function hidesAll(state: AppState, tab: Tab, axis: LineAxis, lines: HiddenSpans): boolean {
  const hidden = hiddenLines(tidySpans([...hiddenSpansOf(tab, axis), ...lines]));
  const filtered = axis === 'row' ? state.hiddenRows(tab) : null;
  const count = lineCount(tab, axis);
  for (let line = 0; line < count; line++) {
    if (!hidden.has(line) && !filtered?.has(line)) {
      return false;
    }
  }
  return true;
}

/** Hide rows or columns, as one undo step. */
export const hideLines = (state: AppState, tab: Tab, axis: LineAxis, lines: HiddenSpans): boolean =>
  swapSpans(state, tab, axis === 'row' ? 'history.hideRows' : 'history.hideCols', [
    { axis, after: tidySpans([...hiddenSpansOf(tab, axis), ...lines]) },
  ]);

/** Show rows or columns again, as one undo step. */
export const showLines = (state: AppState, tab: Tab, axis: LineAxis, lines: HiddenSpans): boolean =>
  swapSpans(state, tab, axis === 'row' ? 'history.showRows' : 'history.showCols', [
    {
      axis,
      after: lines.reduce((spans, { from, to }) => withShown(spans, from, to), hiddenSpansOf(tab, axis)),
    },
  ]);

/** Show every hidden row and column of the active worksheet again, as one undo step. */
export const showAllLines = (state: AppState, tab: Tab): boolean =>
  swapSpans(state, tab, 'history.showLines', [
    { axis: 'row', after: tidySpans([]) },
    { axis: 'col', after: tidySpans([]) },
  ]);

/** Hide worksheets from the strip, or show them again, as one undo step. The first one shown becomes active. */
export function setSheetsHidden(state: AppState, tab: Tab, ids: readonly string[], hidden: boolean): boolean {
  const doc = tab.doc;
  if (!isWorkbook(doc)) {
    return false;
  }
  const changed = doc.sheets.filter((sheet) => ids.includes(sheet.id) && sheet.hidden !== hidden);
  const left = doc.shownSheets.filter((sheet) => !changed.includes(sheet));
  if (changed.length === 0 || (hidden && left.length === 0)) {
    return false;
  }
  const ops = changed.reverse().map(({ id }): Operation => ({
    type: 'sheets',
    op: { action: 'visibility', sheetId: id, before: !hidden, after: hidden },
  }));
  const applied = state.pushEntry(tab, { label: hidden ? 'history.hideSheet' : 'history.showSheets', ops });
  if (applied) {
    state.emit('sheets');
  }
  return applied;
}
