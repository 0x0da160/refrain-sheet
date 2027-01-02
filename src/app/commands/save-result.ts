// SPDX-License-Identifier: MIT
/**
 * What a finished save means for its tab. Every save of a tab ends here,
 * whether it wrote a file on this device, one on Google Drive or a download,
 * so that all of them agree on when a tab has nothing left to save. A tab whose
 * own file was not written has that left: a download made instead leaves the
 * file as it was, so the tab keeps all that differs from it, as unsaved
 * changes. A tab with no file of its own goes on with what was downloaded, but
 * says that nobody can tell whether it was saved (`Tab.isUnconfirmed`).
 */
import type { NcrCellReport } from '../../core/csv/serializer';
import { isWorkbook } from '../../core/editor-document';
import { t } from '../i18n';
import { fileSystemAccessAvailable } from '../file-access';
import type { FileDialogsPort, NotifyPort } from '../ports/ui-port';
import { recordRecentFile } from '../recent-files';
import type { AppState, CatalogText, Tab } from '../state';
import type { SaveResult } from './one-save';
import type { Written } from './write-file';

/** Where the bytes of a save went. `isChecked`: the file is known to hold exactly these bytes. */
export type SavedTo = Written | { mode: 'drive'; file: NonNullable<Tab['drive']>; isChecked: boolean };

/** What a save wrote, and how its tab goes on with it. */
export interface SavedContent {
  bytes: Uint8Array;
  /**
   * What takes a while before the tab can go on with what was written. The user is told of the save first, and
   * can go on in the tab meanwhile.
   */
  prepare?: () => Promise<void>;
  /** Whether the tab still holds what was written (see `unchangedFromNow`). */
  isUnchanged: () => boolean;
  /**
   * Makes what was written what the tab's changes are compared with. `isRewritten`: a file has it now
   * that kept the bytes of all that was not changed, which the user is told (design system D-68).
   */
  goOn: (isRewritten: boolean) => void;
  /**
   * What does the same for a tab that was changed meanwhile, so that only these changes are left to save.
   * Null, or left out, when they cannot be told from the changes that were written: then all of them are left.
   */
  goOnEdited?: () => (() => void) | null;
  /** The cells some of whose characters were written as references, which the user is told. */
  replaced?: NcrCellReport[];
  /**
   * Told where the bytes went, before the tab goes on with them. For a change record, which says what the file
   * holds: with it, a file is read again once it is written.
   */
  onWritten?: (to: SavedTo) => void;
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
  { bytes, prepare, isUnchanged, goOn, goOnEdited, replaced = [], onWritten }: SavedContent,
): Promise<SaveResult> {
  const isDownload = to.mode === 'download';
  // The file the tab is saved to, if it has one, is as it was, whatever made this save a download.
  const isInstead = isDownload && (to.isInstead || tab.handle !== null || tab.drive !== null);
  if (!isInstead) {
    tab.fileSize = bytes.length;
  }
  tab.lastSave = { at: Date.now(), how: isDownload ? 'downloaded' : 'written' };
  onWritten?.(to);
  const isPicked = to.mode === 'overwrite' && to.handle !== tab.handle;
  if (to.mode === 'overwrite') {
    await followFile(state, tab, to);
  }
  if (to.mode === 'download' && !isInstead && !fileSystemAccessAvailable()) {
    // The browser says nothing about the file it put on the device, but its name can be listed.
    await recordRecentFile(null, to.name);
  }
  if (to.mode === 'drive') {
    // The tab has one file. One on this device that it was opened from is left as it is from here on.
    tab.drive = to.file;
    tab.handle = null;
    tab.diskStamp = null;
    // Save As asks for a name; the tab label follows the Drive file's name.
    state.adoptSavedName(tab, to.file.name);
  }
  tellWhere(ui, tab, to, { isPicked, isInstead });
  if (replaced.length > 0) {
    await ui.notifyNcr(replaced);
  }
  if (isInstead) {
    return 'downloaded';
  }
  const goesOn = (await isReady(prepare)) && (isUnchanged() ? goOn : goOnEdited?.());
  if (!goesOn) {
    // Its changes stay compared with what they were, which is in no file once another was written over it.
    if (!isDownload) {
      tab.isUnconfirmed = false;
      tab.doc.markUnsaved();
    }
    state.emit('doc'); // the file's name and size may be new
    return 'edited';
  }
  tab.isUnconfirmed = isDownload;
  // The first save ends the exception for a new CSV file (#479): the file now
  // has bytes to keep, so rows are deleted byte for byte from here on, and
  // other structural edits go through the explicit conversion to RSF again.
  const isNew = tab.neverSaved;
  tab.neverSaved = false;
  goesOn(!isNew && !isDownload);
  return tab.doc.isDirty ? 'edited' : 'saved';
}

/**
 * Whether the tab can go on with what was written, once it is prepared. That can fail for want of memory. The
 * file is written all the same, and the tab still has its changes, compared with what they were.
 */
async function isReady(prepare: SavedContent['prepare']): Promise<boolean> {
  try {
    await prepare?.();
    return true;
  } catch (err) {
    console.error(err);
    return false;
  }
}

/**
 * Associate the tab with the file a save wrote (a newly picked file also gives
 * the tab its name) and remember how that file looked when it was checked, for
 * the next save's check: whatever another app writes from then on is noticed.
 * Only a file that was written is followed, so a save that was cancelled or
 * failed never changes which file the tab is saved to.
 */
async function followFile(
  state: AppState,
  tab: Tab,
  { handle, stamp }: Extract<Written, { mode: 'overwrite' }>,
): Promise<void> {
  tab.diskStamp = stamp;
  if (handle !== tab.handle) {
    tab.handle = handle;
    tab.drive = null;
    // The picker lets the user type a different file name; the tab follows it.
    state.adoptSavedName(tab, handle.name);
    await recordRecentFile(handle, tab.name);
  } else if (isWorkbook(tab.doc)) {
    await recordRecentFile(handle, tab.name);
  }
}

/**
 * Say where a save put the file, and that the changes are still unsaved when it
 * was downloaded instead of written to the tab's own (`isInstead`). A file the
 * user just picked (`isPicked`) is named: it may be a new one, or another than
 * the tab was saved to before.
 */
function tellWhere(
  ui: NotifyPort,
  tab: Tab,
  to: SavedTo,
  { isPicked, isInstead }: { isPicked: boolean; isInstead: boolean },
): void {
  if (to.mode === 'overwrite') {
    ui.notify(isPicked ? t('notify.savedAs', { name: tab.name }) : t('notify.savedOverwrite'), 'info');
  } else if (to.mode === 'drive') {
    ui.notify(t('notify.drive.saved', { name: to.file.name }), 'info');
  } else {
    const { name } = to;
    ui.notify(t(isInstead ? 'notify.savedDownloadInstead' : 'notify.savedDownload', { name }), 'info');
  }
}
