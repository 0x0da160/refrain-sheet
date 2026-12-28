// SPDX-License-Identifier: MIT
/**
 * Hiding rows, columns and sheets, and showing them again: View > Hidden Rows
 * & Columns, the marks on the row numbers and column letters, and Sheet > Hide
 * Sheet and Show Hidden Sheets (knowledge/ui/hidden-rows-columns-and-sheets.md).
 */
import { isWorkbook, workbookOf } from '../../core/editor-document';
import { countHidden, type HiddenSpans } from '../../core/workbook/hidden-lines';
import type { RsfDocument } from '../../core/rsf/document';
import { t } from '../i18n';
import type { AppState, Tab } from '../state';
import {
  hiddenAround,
  hiddenSpansOf,
  hideLines,
  hidesAll,
  setSheetsHidden,
  shownAmong,
  sheetWithLines,
  showAllLines,
  showLines,
  type LineAxis,
} from '../state/hidden-lines';
import type { NotifyPort, WorksheetDialogsPort } from '../ports/ui-port';
import { offerEditAccess } from './shared';

/** The first and last selected row, or column. */
export function selectedLines(
  state: AppState,
  tab: Tab,
  axis: LineAxis,
): { from: number; to: number } | null {
  const range = state.selectedRange(tab);
  if (!range) {
    return null;
  }
  return axis === 'row' ? { from: range.top, to: range.bottom } : { from: range.left, to: range.right };
}

/** Why this tab has no rows and columns to hide, or to group (`what`), or null when it has. */
export function noLines(tab: Tab, what: 'hidden' | 'groups' = 'hidden'): string | null {
  if (sheetWithLines(tab)) {
    return null;
  }
  return t(isWorkbook(tab.doc) ? `menu.${what}.noCellsTooltip` : `menu.${what}.csvOnlyTooltip`);
}

/** Why the selected rows, or columns, cannot be hidden, or null when they can. */
export function hideBlocked(state: AppState, tab: Tab, axis: LineAxis): string | null {
  const reason = noLines(tab);
  const lines = selectedLines(state, tab, axis);
  if (reason !== null || !lines) {
    return reason ?? t(`menu.hidden.selectTooltip.${axis}`);
  }
  const last = (axis === 'row' ? tab.doc.rowCount : tab.doc.columnCount) - 1;
  return lines.from <= 0 && lines.to >= last ? t(`notify.hidesAll.${axis}`) : null;
}

/** Why there are no rows, or columns, to show again at the selection, or null when there are. */
export function showBlocked(state: AppState, tab: Tab, axis: LineAxis): string | null {
  const reason = noLines(tab);
  const lines = selectedLines(state, tab, axis);
  if (reason !== null) {
    return reason;
  }
  return lines && hiddenAround(state, tab, axis, lines.from, lines.to).length > 0
    ? null
    : t(`menu.hidden.noneTooltip.${axis}`);
}

/** Why there is nothing to show again on the whole sheet, or null when there is. */
export function showAllBlocked(tab: Tab): string | null {
  const none = hiddenSpansOf(tab, 'row').length === 0 && hiddenSpansOf(tab, 'col').length === 0;
  return noLines(tab) ?? (none ? t('menu.hidden.noneTooltip') : null);
}

/** Hide the selected rows or columns. The selection goes to the next one that is shown. */
export async function hideSelected(
  state: AppState,
  ui: NotifyPort,
  tab: Tab,
  axis: LineAxis,
): Promise<boolean> {
  if (!(await offerEditAccess(ui, state, tab))) {
    return false;
  }
  const at = selectedLines(state, tab, axis);
  if (!at || !sheetWithLines(tab)) {
    return false;
  }
  const lines = shownAmong(state, tab, axis, at.from, at.to);
  if (hidesAll(state, tab, axis, lines)) {
    ui.notify(t(`notify.hidesAll.${axis}`), 'warn');
    return false;
  }
  return hideLines(state, tab, axis, lines);
}

/** Show the hidden rows or columns in the selection and right next to it. */
export async function showSelected(
  state: AppState,
  ui: NotifyPort,
  tab: Tab,
  axis: LineAxis,
): Promise<boolean> {
  const at = selectedLines(state, tab, axis);
  return at !== null && showHiddenLines(state, ui, tab, axis, hiddenAround(state, tab, axis, at.from, at.to));
}

/** Show `lines` again: what the mark on a row number or column letter does when it is pressed. */
export async function showHiddenLines(
  state: AppState,
  ui: NotifyPort,
  tab: Tab,
  axis: LineAxis,
  lines: HiddenSpans,
): Promise<boolean> {
  return (await offerEditAccess(ui, state, tab)) && showLines(state, tab, axis, lines);
}

/** Show every row and column of the sheet again. */
export async function showEveryLine(state: AppState, ui: NotifyPort, tab: Tab): Promise<boolean> {
  return (await offerEditAccess(ui, state, tab)) && showAllLines(state, tab);
}

/** `question`, asked before rows or columns are deleted, with a line about the hidden ones among them. */
export function mentionHidden(
  question: string,
  tab: Tab,
  axis: LineAxis,
  blocks: readonly { index: number; count: number }[],
): string {
  const spans = hiddenSpansOf(tab, axis);
  const n = blocks.reduce((sum, { index, count }) => sum + countHidden(spans, index, index + count - 1), 0);
  return n === 0 ? question : `${question}\n${t(`dialog.delete.hidden.${axis}`, { n })}`;
}

/** Why the active sheet cannot be hidden, or null when it can: a file always shows one. */
export function hideSheetBlocked(doc: RsfDocument): string | null {
  return doc.activeSheet.hidden || !doc.staysShown([doc.activeSheetId])
    ? t('menu.sheet.hideSheetTooltip')
    : null;
}

/** Leave the active sheet out of the strip. The one next to it is shown instead. */
export function hideActiveSheet(state: AppState, ui: NotifyPort, tab: Tab): void {
  const sheet = workbookOf(tab.doc)?.activeSheet;
  if (sheet && setSheetsHidden(state, tab, [sheet.id], true)) {
    ui.notify(t('notify.sheetHidden', { name: sheet.name }), 'info', tab);
  }
}

/** Ask which hidden sheets to show again. */
export async function showHiddenSheets(
  state: AppState,
  ui: Pick<WorksheetDialogsPort, 'chooseHiddenSheets'>,
  tab: Tab,
): Promise<void> {
  const doc = workbookOf(tab.doc);
  if (!doc) {
    return;
  }
  const hidden = doc.sheets.filter((sheet) => sheet.hidden).map(({ id, name }) => ({ id, name }));
  const chosen = await ui.chooseHiddenSheets(hidden, doc.activeSheet.hidden ? doc.activeSheetId : null);
  if (chosen && chosen.length > 0 && tab.doc === doc) {
    setSheetsHidden(state, tab, chosen, false);
  }
}
