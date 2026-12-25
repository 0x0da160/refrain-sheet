// SPDX-License-Identifier: MIT
/**
 * How the active sheet's pages are made when it is printed. A grid sheet of a
 * workbook keeps its own page setup in the file, changed through an undoable
 * history entry; without one, and in a CSV table, which has nowhere to keep
 * it, the settings File > Print… last used in this browser stand.
 */
import { isWorkbook } from '../../core/editor-document';
import { type PageSetup, pageSetupsEqual } from '../../core/workbook/page-setup';
import type { AppState } from './index';
import type { Tab } from './types';

/** The active sheet's own page setup, or null when it has none. */
export const pageSetupOf = ({ doc }: Tab): PageSetup | null =>
  isWorkbook(doc) ? doc.activeSheet.pageSetup : null;

/** Whether the active sheet can keep a page setup: a grid worksheet. */
export const canHoldPageSetup = ({ doc }: Tab): boolean => isWorkbook(doc) && doc.activeSheet.kind === 'grid';

/** Give the active sheet a page setup. Returns false when that changes nothing or is refused. */
export function setPageSetup(state: AppState, tab: Tab, setup: PageSetup): boolean {
  const { doc } = tab;
  if (!isWorkbook(doc) || !canHoldPageSetup(tab) || pageSetupsEqual(doc.activeSheet.pageSetup, setup)) {
    return false;
  }
  const sheetId = doc.activeSheetId;
  return state.pushEntry(tab, {
    label: 'history.setPageSetup',
    sheetId,
    ops: [{ type: 'pageSetup', before: doc.activeSheet.pageSetup, after: setup, sheetId }],
  });
}
