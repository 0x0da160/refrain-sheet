// SPDX-License-Identifier: MIT
/**
 * Reading a large file takes a while, in slices, and the tab can be used meanwhile: typed in, saved, and shown at
 * another sheet. What is made of the file then has to have all that was typed, and go where it was asked for.
 */
import { isWorkbook, type EditorDocument } from '../../core/editor-document';
import type { AppState, Tab } from '../state';
import { currentTable } from '../state/after-save';
import { unchangedFromNow } from './one-save';

/**
 * Reads what `tab` holds with `read`, and again from the start whenever the tab was edited meanwhile, or a save
 * put another document in it. `read` stops once `isChanged` says so, and takes the document from the tab each time.
 */
export async function readUnchanged<T>(
  tab: Tab,
  read: (isChanged: () => boolean) => Promise<T | null>,
): Promise<T | null> {
  for (;;) {
    const isUnchanged = unchangedFromNow(tab);
    const found = await read(() => !isUnchanged());
    if (isUnchanged()) {
      return found;
    }
  }
}

/**
 * The same for what is made of the sheet that `tab` shows now, and goes into it: who goes to another sheet
 * meanwhile is taken back, as Undo does. `read` is given the document as it is then. Null when that was replaced
 * other than by a save, or the sheet is gone.
 */
export async function readShown<T>(
  state: AppState,
  tab: Tab,
  read: (doc: EditorDocument, isChanged: () => boolean) => T | null | Promise<T | null>,
): Promise<T | null> {
  const { doc } = tab;
  const sheetId = isWorkbook(doc) ? doc.activeSheetId : '';
  const isElsewhere = (): boolean => isWorkbook(doc) && doc.activeSheetId !== sheetId;
  for (;;) {
    if (tab.doc === doc && isElsewhere()) {
      state.setActiveSheet(tab, sheetId);
    }
    const now = isElsewhere() ? null : currentTable(tab, doc);
    if (!now) {
      return null;
    }
    const isUnchanged = unchangedFromNow(tab);
    const isStale = (): boolean => !isUnchanged() || isElsewhere();
    const reading = read(now, isStale);
    const found = reading instanceof Promise ? await reading : reading; // a small table is read at once
    if (!isStale()) {
      return found;
    }
  }
}
