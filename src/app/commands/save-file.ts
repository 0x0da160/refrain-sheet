// SPDX-License-Identifier: MIT
/**
 * Writes the file of a tab. A save first settles where it goes, the tab's own
 * file or one the user picks, since the browser lets a file be picked only
 * shortly after a click or key press. Then it makes the bytes, and then they
 * are written here. When the file cannot be written, the user is asked what to
 * do, and the answer is carried out with the bytes that were made.
 */
import {
  downloadBytes,
  isWritable,
  pickerRefusal,
  readFileStamp,
  requestSaveHandle,
  sameFileStamp,
  saveFilePickerAvailable,
  writeThrough,
  type FileStamp,
  type SavePickerKind,
  type WriteFailure,
} from '../file-access';
import { t } from '../i18n';
import type { FailedSave, NotifyPort } from '../ports/ui-port';
import { ensureWritePermission } from '../recent-files';
import type { Tab } from '../state';
import type { SaveResult } from './one-save';
import { settleSave, type SavedContent, type SettleDeps } from './save-result';

/** Where a save goes. */
export interface SaveTarget {
  /** The file, or null when there is none to write: the save is then a download. */
  handle: FileSystemFileHandle | null;
  /** The kind of file the browser's Save dialog offers, when another one is picked. */
  kind: SavePickerKind;
  /** Why there is no file, when the browser refused to ask where to save it. */
  refusal?: WriteFailure;
  /** How the tab's own file looked just before it was written, or null when it could not be read. */
  before?: FileStamp | null;
}

interface SaveDeps extends SettleDeps {
  dom: Document;
}

/**
 * Where a save of `tab` goes: its own file when it has one, otherwise one the
 * user picks. Null when the user cancelled. The browser opens its Save dialog
 * only while a click or key press is fresh, so call this before any slow
 * `await` (see {@link requestSaveHandle}).
 */
export async function saveTarget(tab: Tab, kind: SavePickerKind): Promise<SaveTarget | null> {
  return tab.handle ? { handle: tab.handle, kind } : pickFile(tab, kind);
}

/**
 * A file the user picks in the browser's Save dialog, which suggests the name
 * of `tab`; null when they cancelled. When the browser refuses to open it, the
 * user hears of it once the bytes are made, since a download may be the only
 * way left to get them.
 */
async function pickFile(tab: Tab, kind: SavePickerKind): Promise<SaveTarget | null> {
  try {
    return { handle: await requestSaveHandle(tab.name, kind), kind };
  } catch (err) {
    const refusal = pickerRefusal(err);
    return refusal && { handle: null, kind, refusal };
  }
}

/** Say that the file `name` could not be saved, with what the browser said. */
export function tellSaveFailed(ui: NotifyPort, name: string, err: unknown): void {
  const error = err instanceof Error ? err.message : String(err);
  ui.notify(t('notify.saveFailed', { name, error }), 'error');
}

/**
 * Write what a save of `tab` made to `target`, and settle what that means for
 * the tab (`settleSave`). Without a file to write, it is downloaded. `stopped`
 * when the user cancelled, or left a file that cannot be written as it is.
 */
export async function writeTabFile(
  deps: SaveDeps,
  tab: Tab,
  target: SaveTarget,
  content: SavedContent,
): Promise<SaveResult> {
  let to = await askIfChangedOnDisk(deps, tab, target);
  while (to) {
    const { handle, kind, refusal } = to;
    if (!refusal && !isWritable(handle)) {
      return download(deps, tab, content, false);
    }
    const failure = refusal ?? (await writeThrough(handle!, content.bytes));
    if (!failure) {
      return settleSave(deps, tab, { mode: 'overwrite', fellBack: false, handle: handle! }, content);
    }
    switch (await deps.ui.chooseAfterFailedSave(await failedSave(tab, to, failure))) {
      case 'download':
        return download(deps, tab, content, true);
      case 'saveAs':
        // Nothing is awaited before the browser's Save dialog, which the click just made allows.
        to = await pickFile(tab, kind);
        break;
      case 'retry':
        to = await askIfChangedOnDisk(deps, tab, to);
        break;
      default:
        return 'stopped';
    }
  }
  return 'stopped';
}

/** Download what a save made. `fellBack`: in the place of a file that could not be written. */
async function download(
  deps: SaveDeps,
  tab: Tab,
  content: SavedContent,
  fellBack: boolean,
): Promise<SaveResult> {
  try {
    downloadBytes(deps.dom, tab.name, content.bytes);
  } catch (err) {
    tellSaveFailed(deps.ui, tab.name, err);
    return 'stopped';
  }
  return settleSave(deps, tab, { mode: 'download', downloadName: tab.name, fellBack }, content);
}

/**
 * Before a save overwrites the tab's own file, make sure nothing else wrote it
 * since this tab opened or last saved it: another browser tab with the same
 * file open, or another app. If something did, ask whether to overwrite it
 * anyway, save to a different file (the browser's Save dialog opens from the
 * click), or cancel. Null when the save must stop. A file that cannot be read
 * (deleted, no permission) is not held up: writing it reports the problem.
 */
async function askIfChangedOnDisk(deps: SaveDeps, tab: Tab, target: SaveTarget): Promise<SaveTarget | null> {
  const { handle, kind } = target;
  if (!handle || handle !== tab.handle) {
    return target;
  }
  // A change the user chose to overwrite is not asked about again when the save is retried.
  const known = target.before ?? tab.diskStamp;
  let before = await readFileStamp(handle);
  if (known && before === null && (await ensureWritePermission(handle))) {
    // A reload of the page (src/app/commands/open-again.ts) may have taken the
    // permission away, without which a change to the file would go unnoticed.
    before = await readFileStamp(handle);
  }
  if (known && before && !sameFileStamp(before, known)) {
    const choice = await deps.ui.confirmChangedOnDisk(tab.name);
    if (choice !== 'overwrite') {
      return choice === 'saveAs' ? pickFile(tab, kind) : null;
    }
  }
  return { handle, kind, before };
}

/** What the user is told of a save that failed, and offered to do about it. */
async function failedSave(
  tab: Tab,
  { handle, refusal, before }: SaveTarget,
  why: WriteFailure,
): Promise<FailedSave> {
  const now = handle && (await readFileStamp(handle));
  // A file that can still be read is not gone, whatever name the browser gives the error.
  const reason = why.reason === 'moved-or-deleted' && now ? 'unknown' : why.reason;
  const canPick = saveFilePickerAvailable();
  const next: Array<'retry' | 'saveAs'> = [];
  // The same again helps neither a file that is gone nor one that was never picked.
  if (!canPick || (!refusal && reason !== 'moved-or-deleted')) {
    next.push('retry');
  }
  if (canPick) {
    next.push('saveAs');
  }
  const { details } = why;
  if (!handle || handle !== tab.handle) {
    return { reason, details, name: handle?.name ?? tab.name, original: null, next };
  }
  const isUnchanged = !!before && !!now && sameFileStamp(before, now);
  return { reason, details, name: tab.name, original: isUnchanged ? 'unchanged' : 'unknown', next };
}
