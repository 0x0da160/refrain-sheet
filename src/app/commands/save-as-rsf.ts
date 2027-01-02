// SPDX-License-Identifier: MIT
/**
 * Saving a tab as a new `.rsf` file, when the file it was opened from cannot
 * hold what the tab shows now: an `.xlsx` file that would lose something, or a
 * text file whose tab has got a second worksheet. That file is left as it is,
 * on this device and on Google Drive alike.
 */
import { workbookFileBaseName } from '../../core/interchange/open-kind';
import { textFileBaseName } from '../../core/interchange/text-file';
import { RSF_EXTENSION } from '../../core/rsf/document';
import { t } from '../i18n';
import type { FileDialogsPort, NotifyPort } from '../ports/ui-port';
import type { AppState, Tab, XlsxLink } from '../state';
import { setXlsxView, xlsxViewOf } from '../state/xlsx-view';
import type { SaveResult } from './one-save';
import { importLossReport } from './xlsx-report';

interface SaveAsRsfDeps {
  state: AppState;
  ui: NotifyPort & FileDialogsPort;
}

/** The name of the `.rsf` file made of the spreadsheet file `name`. */
export function rsfNameOf(name: string): string {
  return `${workbookFileBaseName(name)}${RSF_EXTENSION}`;
}

/**
 * Make `tab` a new `.rsf` file, which `save` saves. When `save` writes none,
 * the file it was opened from stays the tab's own. `save` is called before
 * anything is awaited, so that it can open the browser's Save dialog.
 */
export async function saveAsRsf(
  { state, ui }: SaveAsRsfDeps,
  tab: Tab,
  save: () => Promise<SaveResult>,
): Promise<SaveResult> {
  const { name, xlsx, textFile, handle, diskStamp, drive } = tab;
  if (textFile) {
    ui.notify(t('notify.textFileAsRsf', { name }), 'warn');
  }
  Object.assign(tab, { xlsx: null, textFile: null, handle: null, diskStamp: null, drive: null });
  const view = xlsxViewOf(tab.doc);
  setXlsxView(tab.doc, null);
  state.adoptSavedName(tab, rsfNameOf(textFile ? textFileBaseName(name) : name));
  const result = await save();
  if (result === 'stopped' || result === 'downloaded') {
    Object.assign(tab, { xlsx, textFile, handle, diskStamp, drive });
    setXlsxView(tab.doc, view);
    state.adoptSavedName(tab, name);
  } else {
    await tellNotCarried(ui, name, xlsx);
  }
  return result;
}

/** List what the `.xlsx` file `name` has and the `.rsf` file made of it does not. */
export async function tellNotCarried(
  ui: NotifyPort,
  name: string,
  link: XlsxLink | null | undefined,
): Promise<void> {
  if (link && link.notCarried.length > 0) {
    await ui.showLossReport(importLossReport(name, link.notCarried, false));
  }
}
