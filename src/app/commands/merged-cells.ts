// SPDX-License-Identifier: MIT
/** Format > Merge Cells and Unmerge Cells: showing several cells of an RSF worksheet as one, and back. */
import { isWorkbook } from '../../core/editor-document';
import type { CellRange } from '../../core/clipboard';
import { cellLabel } from '../../core/formula';
import { cellStylesEqual } from '../../core/workbook/cell/style';
import type { CellChange, Operation } from '../../core/workbook/history';
import { withMerge, withoutMerges, MAX_MERGED_RANGES } from '../../core/workbook/merged-cells';
import { printAreaToText } from '../../core/workbook/print-area';
import { planRangeMove } from '../../core/workbook/range-move';
import type { RsfDocument } from '../../core/rsf/document';
import { sortDataTop } from '../../core/workbook/sort';
import { t } from '../i18n';
import type { AppState, Selection, Tab } from '../state';
import { isOneCell, mergesOf } from '../state/merged-cells';
import { nameRewrites } from '../state/name-rewrites';
import type { NotifyPort } from '../ports/ui-port';
import { offerEditAccess } from './shared';

const number = (n: number): string => n.toLocaleString('en-US');

/** Why the selection cannot be merged, or null when it can: it is what a person sees as one cell. */
export function mergeBlocked(state: AppState, tab: Tab): string | null {
  const range = state.selectedRange(tab);
  return range && isOneCell(tab, range) ? t('menu.format.mergeCellsTooltip') : null;
}

/** Why there is nothing to unmerge, or null when the selection has merged cells. */
export function unmergeBlocked(state: AppState, tab: Tab): string | null {
  const range = state.selectedRange(tab);
  return range && mergesOf(tab).touching(range).length === 0 ? t('menu.format.unmergeCellsTooltip') : null;
}

/** Say why rows the selection takes in cannot be merged or unmerged now: they are sorted, or some are not shown. */
function refusesRows(state: AppState, ui: NotifyPort, tab: Tab, range: CellRange): boolean {
  const sort = tab.doc.sort;
  if (sort && range.bottom >= sortDataTop(sort) && range.top <= sort.bottom) {
    ui.notify(t('notify.sortedRangeReadOnly'), 'warn');
    return true;
  }
  for (const row of state.hiddenRows(tab) ?? []) {
    if (row >= range.top && row <= range.bottom) {
      ui.notify(t('notify.mergeFiltered'), 'warn');
      return true;
    }
  }
  return false;
}

/** The first cell of `range` with a value, in reading order, and how many more have one. */
function valuesIn(doc: RsfDocument, range: CellRange): { first: Selection | null; more: number } {
  let first: Selection | null = null;
  let more = 0;
  for (let row = range.top; row <= range.bottom; row++) {
    for (let col = range.left; col <= range.right; col++) {
      if (doc.getValue(row, col) === '') {
        continue;
      }
      if (first) {
        more += 1;
      } else {
        first = { row, col };
      }
    }
  }
  return { first, more };
}

/**
 * Show the selected cells as one, as a single undo step. The first value in
 * reading order is what the merged cell shows; it moves to the top-left cell,
 * with its formatting and the references to it, when it is not there yet. The
 * other values would be hidden, so they are deleted, after asking.
 */
export async function mergeCells(state: AppState, ui: NotifyPort, tab: Tab): Promise<boolean> {
  if (!(await offerEditAccess(ui, state, tab))) {
    return false;
  }
  const doc = tab.doc;
  const selected = state.selectedRange(tab);
  if (!isWorkbook(doc) || !selected || isOneCell(tab, selected)) {
    return false;
  }
  const range = mergesOf(tab).expand(selected);
  if (refusesRows(state, ui, tab, range)) {
    return false;
  }
  const sheet = doc.activeSheet;
  const merges = withMerge(sheet.merges, range);
  if (merges.length > MAX_MERGED_RANGES) {
    ui.notify(t('notify.tooManyMerged', { max: number(MAX_MERGED_RANGES) }), 'warn');
    return false;
  }
  const { first, more } = valuesIn(doc, range);
  if (first && more > 0) {
    const cell = cellLabel(first.row, first.col);
    const ok = await ui.confirm(
      t('dialog.mergeCells.title'),
      t('dialog.mergeCells.message', { range: printAreaToText(range), cell, n: number(more) }),
      t('dialog.mergeCells.ok'),
      t('dialog.mergeCells.cancel'),
    );
    if (!ok || tab.doc !== doc || doc.activeSheet !== sheet) {
      return false;
    }
  }
  const sheetId = sheet.id;
  const ops: Operation[] = [{ type: 'merges', before: sheet.merges, after: merges, sheetId }];
  if (first) {
    ops.push(...keepOnly(doc, range, first));
  }
  const applied = state.pushEntry(tab, { label: 'history.mergeCells', sheetId, ops });
  if (applied) {
    state.setSelection(tab, { row: range.top, col: range.left }, { row: range.bottom, col: range.right });
  }
  return applied;
}

/** The operations that leave `kept`'s value alone in `range`, in its top-left cell. */
function keepOnly(doc: RsfDocument, range: CellRange, kept: Selection): Operation[] {
  const sheet = doc.activeSheet;
  const sheetId = sheet.id;
  const { top, left } = range;
  const stays = kept.row === top && kept.col === left;
  const one = { top: kept.row, left: kept.col, bottom: kept.row, right: kept.col };
  const plan = stays ? null : planRangeMove(sheet, one, top - kept.row, left - kept.col, doc.sheets);
  const inRange = ({ row, col }: Selection): boolean =>
    row >= top && row <= range.bottom && col >= left && col <= range.right;
  const changes: CellChange[] = (plan?.changes ?? []).filter(
    (change) => !inRange(change) || (change.row === top && change.col === left),
  );
  for (let row = top; row <= range.bottom; row++) {
    for (let col = left; col <= range.right; col++) {
      const before = doc.getValue(row, col);
      if (before !== '' && (row !== top || col !== left)) {
        changes.push({ row, col, before, after: '' });
      }
    }
  }
  const ops: Operation[] = [{ type: 'cells', changes, sheetId }];
  for (const [otherId, others] of plan?.otherSheetChanges ?? []) {
    ops.push({ type: 'cells', changes: others, sheetId: otherId });
  }
  ops.push(...(plan ? nameRewrites(doc, plan.rewriteName) : []));
  const before = doc.getStyle(top, left);
  const after = doc.getStyle(kept.row, kept.col);
  if (!stays && !cellStylesEqual(before, after)) {
    ops.push({ type: 'styles', changes: [{ row: top, col: left, before, after }], sheetId });
  }
  return ops;
}

/** Show every cell of the merged cells the selection reaches into again, as one undo step. */
export async function unmergeCells(state: AppState, ui: NotifyPort, tab: Tab): Promise<boolean> {
  if (!(await offerEditAccess(ui, state, tab))) {
    return false;
  }
  const doc = tab.doc;
  const range = state.selectedRange(tab);
  if (!isWorkbook(doc) || !range || refusesRows(state, ui, tab, range)) {
    return false;
  }
  const sheet = doc.activeSheet;
  const applied = state.pushEntry(tab, {
    label: 'history.unmergeCells',
    sheetId: sheet.id,
    ops: [
      { type: 'merges', before: sheet.merges, after: withoutMerges(sheet.merges, range), sheetId: sheet.id },
    ],
  });
  if (applied && tab.selectionKind === 'cell') {
    state.setSelection(tab, { row: range.top, col: range.left }, { row: range.bottom, col: range.right });
  }
  return applied;
}
