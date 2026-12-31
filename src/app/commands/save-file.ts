// SPDX-License-Identifier: MIT
/**
 * Saves the file of a tab. A save first settles where it goes, the tab's own
 * file or one the user picks, since the browser lets a file be picked only
 * shortly after a click or key press. Then it makes the bytes, and then they
 * are written here (`write-file.ts`), and the tab goes on with them.
 */
import { isCsv } from '../../core/editor-document';
import { readFileStamp, sameFileStamp, type SavePickerKind } from '../file-access';
import type { FailedSave } from '../ports/ui-port';
import { ensureWritePermission } from '../recent-files';
import type { Tab } from '../state';
import type { SaveResult } from './one-save';
import { noteFailedSave, settleSave, type SavedContent, type SettleDeps } from './save-result';
import { pickFile, writeOrAsk, type WriteTarget } from './write-file';

interface SaveDeps extends SettleDeps {
  dom: Document;
}

/** Whether the table in `tab` is in no file yet, so its first save asks for one: a new table, or one joined from files. */
export function needsFile({ neverSaved, doc, handle, drive }: Tab): boolean {
  return neverSaved || (isCsv(doc) && doc.isInNoFile && handle === null && drive === null);
}

/**
 * Where a save of `tab` goes: its own file when it has one, otherwise one the
 * user picks. Null when the user cancelled. Call this before any slow `await`
 * (see {@link pickFile}).
 */
export async function saveTarget(tab: Tab, kind: SavePickerKind): Promise<WriteTarget | null> {
  return tab.handle ? { handle: tab.handle, kind } : pickFile(tab.name, kind);
}

/**
 * Write what a save of `tab` made to `target`, and settle what that means for
 * the tab (`settleSave`). Without a file to write, it is downloaded. `stopped`
 * when the user cancelled, or left a file that cannot be written as it is.
 */
export async function writeTabFile(
  deps: SaveDeps,
  tab: Tab,
  target: WriteTarget,
  content: SavedContent,
): Promise<SaveResult> {
  const recheck = (to: WriteTarget): Promise<WriteTarget | null> => askIfChangedOnDisk(deps, tab, to);
  const onFailure = ({ reason, details }: FailedSave): void =>
    noteFailedSave(tab, { key: `dialog.saveFailed.reason.${reason}`, params: { details } });
  const to = await recheck(target);
  const isReadBack = content.onWritten !== undefined;
  const file = { name: tab.name, bytes: content.bytes, of: 'tab', isReadBack, recheck, onFailure } as const;
  const written = to && (await writeOrAsk(deps, to, file));
  return written ? settleSave(deps, tab, written, content) : 'stopped';
}

/**
 * Before a save overwrites the tab's own file, make sure nothing else wrote it
 * since this tab opened or last saved it: another browser tab with the same
 * file open, or another app. If something did, ask whether to overwrite it
 * anyway, save to a different file (the browser's Save dialog opens from the
 * click), or cancel. Null when the save must stop. A file that cannot be read
 * (deleted, no permission) is not held up: writing it reports the problem.
 */
async function askIfChangedOnDisk(
  deps: SaveDeps,
  tab: Tab,
  target: WriteTarget,
): Promise<WriteTarget | null> {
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
      return choice === 'saveAs' ? pickFile(tab.name, kind) : null;
    }
  }
  return { handle, kind, before };
}
