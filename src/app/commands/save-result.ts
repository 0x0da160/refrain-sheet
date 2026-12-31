// SPDX-License-Identifier: MIT
/**
 * What a finished save means for its tab. Every save of a tab ends here,
 * whether it wrote a file on this device, one on Google Drive or a download,
 * so that all of them agree on when a tab has nothing left to save. A download
 * the user chose because the file could not be written is not that: the file is
 * as it was, so the tab keeps all that differs from it, as unsaved changes.
 */
import type { NcrCellReport } from '../../core/csv/serializer';
import { isWorkbook } from '../../core/editor-document';
import { readFileStamp } from '../file-access';
import { t } from '../i18n';
import type { FileDialogsPort, NotifyPort } from '../ports/ui-port';
import { recordRecentFile } from '../recent-files';
import type { AppState, CatalogText, Tab } from '../state';
import type { SaveResult } from './one-save';
import type { Written } from './write-file';

/** Where the bytes of a save went. */
export type SavedTo = Written | { mode: 'drive'; file: { fileId: string; name: string } };

/** What a save wrote, and how its tab goes on with it. */
export interface SavedContent {
  bytes: Uint8Array;
  /** Whether the tab still holds what was written (see `unchangedFromNow`). */
  isUnchanged: () => boolean;
  /** Makes what was written what the tab's changes are compared with. `isNew`: the tab had never been saved. */
  goOn: (isNew: boolean) => void;
  /** The cells some of whose characters were written as references, which the user is told. */
  replaced?: NcrCellReport[];
}

export interface SettleDeps {
  state: AppState;
  ui: NotifyPort & FileDialogsPort;
}

/** Remember that a save of `tab` could not write its file, and why. */
export function noteFailedSave(tab: Tab, why: CatalogText): void {
  tab.lastSave = { at: Date.now(), how: 'failed', why };
}

/** Say where the bytes of a save of `tab` went, make them what it goes on with, and return what became of the save. */
export async function settleSave(
  { state, ui }: SettleDeps,
  tab: Tab,
  to: SavedTo,
  { bytes, isUnchanged, goOn, replaced = [] }: SavedContent,
): Promise<SaveResult> {
  const isInstead = to.mode === 'download' && to.isInstead;
  if (!isInstead) {
    tab.fileSize = bytes.length;
  }
  tab.lastSave = { at: Date.now(), how: to.mode === 'download' ? 'downloaded' : 'written' };
  const isPicked = to.mode === 'overwrite' && to.handle !== tab.handle;
  if (to.mode === 'overwrite') {
    await followFile(state, tab, to.handle);
  }
  if (to.mode === 'drive') {
    tab.drive = to.file;
    // Save As asks for a name; the tab label follows the Drive file's name.
    state.adoptSavedName(tab, to.file.name);
  }
  tellWhere(ui, tab, to, isPicked);
  if (replaced.length > 0) {
    await ui.notifyNcr(replaced);
  }
  if (isInstead) {
    return 'downloaded';
  }
  if (!isUnchanged()) {
    state.emit('doc'); // the file's name and size may be new
    return 'edited';
  }
  // The first save ends the exception for a new CSV file (#479): the file now
  // has bytes to keep, so rows are deleted byte for byte from here on, and
  // other structural edits go through the explicit conversion to RSF again.
  const isNew = tab.neverSaved;
  tab.neverSaved = false;
  goOn(isNew);
  return 'saved';
}

/**
 * Associate the tab with the file a save wrote (a newly picked file also gives
 * the tab its name) and remember how that file looks now, for the next save's
 * check. Only a file that was written is followed, so a save that was
 * cancelled or failed never changes which file the tab is saved to.
 */
async function followFile(state: AppState, tab: Tab, handle: FileSystemFileHandle): Promise<void> {
  if (handle !== tab.handle) {
    tab.handle = handle;
    // The picker lets the user type a different file name; the tab follows it.
    state.adoptSavedName(tab, handle.name);
    await recordRecentFile(handle, tab.name);
  } else if (isWorkbook(tab.doc)) {
    await recordRecentFile(handle, tab.name);
  }
  tab.diskStamp = await readFileStamp(handle);
}

/**
 * Say where a save put the file, and that the changes are still unsaved when it
 * is not the tab's own file. One the user just picked (`isPicked`) is named: it
 * may be a new file, or another one than the tab was saved to before.
 */
function tellWhere(ui: NotifyPort, tab: Tab, to: SavedTo, isPicked: boolean): void {
  if (to.mode === 'overwrite') {
    ui.notify(isPicked ? t('notify.savedAs', { name: tab.name }) : t('notify.savedOverwrite'), 'info');
  } else if (to.mode === 'drive') {
    ui.notify(t('notify.drive.saved', { name: to.file.name }), 'info');
  } else {
    const { name, isInstead } = to;
    ui.notify(t(isInstead ? 'notify.savedDownloadInstead' : 'notify.savedDownload', { name }), 'info');
  }
}
