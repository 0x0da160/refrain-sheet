// SPDX-License-Identifier: MIT
/**
 * Saving a tab takes time, on Google Drive most of all, and the tab can be
 * used meanwhile. So a tab has one save under way at most, what is typed
 * while its file is written is not taken for saved, and what puts another
 * document in the tab takes turns with its saves.
 */
import type { EditorDocument } from '../../core/editor-document';
import { t } from '../i18n';
import type { NotifyPort } from '../ports/ui-port';
import type { Tab } from '../state';
import { withBusy } from './shared';

/**
 * What became of a save: `saved`; `edited` when the file was written but the
 * tab was edited meanwhile, so it still has unsaved changes and the next save
 * writes all of them; `downloaded` when the file could not be written and the
 * user chose to download it instead, so the tab still has its unsaved changes;
 * or `stopped` when nothing was written.
 */
export type SaveResult = 'saved' | 'edited' | 'downloaded' | 'stopped';

/** Tells, when asked later, whether `tab` still holds exactly what it holds now. */
export function unchangedFromNow(tab: Tab): () => boolean {
  const { doc } = tab;
  const revision = doc.revisionCounter;
  return () => tab.doc === doc && doc.revisionCounter === revision;
}

/** What a save was asked for: the same again needs no second save. `record` is a save a change record is made of. */
type SaveKind = 'save' | 'withOptions' | 'encrypt' | 'driveCopy' | 'record';

interface SaveUnderWay {
  /** Null for what a save only waits for ({@link betweenSaves}). */
  kind: SaveKind | null;
  saved: Promise<boolean>;
  isUnchanged: () => boolean;
}

const underWay = new WeakMap<Tab, SaveUnderWay>();

/** The revision of each document when a save of it was last asked for. */
const askedAt = new WeakMap<EditorDocument, number>();

/**
 * Whether a save asked for now has nothing to write that the last one did not
 * have, saved or not: nothing was typed since.
 */
export function hasNothingNewToSave({ doc }: Tab): boolean {
  return !doc.isDirty || askedAt.get(doc) === doc.revisionCounter;
}

/**
 * Runs `save` once no other save of `tab` is under way. When the one before it
 * was asked for the same and nothing was typed since it began, it was the same
 * press again: nothing is written, or asked, twice, and its result is the
 * result of both. `save` is called at once when nothing is under way, so that
 * it can open the browser's Save dialog.
 */
export async function oneSave(tab: Tab, kind: SaveKind, save: () => Promise<boolean>): Promise<boolean> {
  for (let other = underWay.get(tab); other; other = underWay.get(tab)) {
    const saved = await other.saved.catch(() => false);
    if (other.kind === kind && (!tab.doc.isDirty || other.isUnchanged())) {
      return saved;
    }
  }
  const isUnchanged = unchangedFromNow(tab);
  askedAt.set(tab.doc, tab.doc.revisionCounter);
  const saved = save();
  underWay.set(tab, { kind, saved, isUnchanged });
  try {
    return await saved;
  } finally {
    underWay.delete(tab);
  }
}

/**
 * Runs `work` between two saves of `tab`: once the one under way has ended,
 * and with the next one waiting for it. For what takes the tab's file away
 * from it, or reads that file again. A save that ended only after a table
 * became a spreadsheet would give the tab the CSV file back, for the next
 * save to write a spreadsheet into, and a file read again before it was
 * written would be shown as it was. Ask before it, not in `work`, whether the
 * tab's changes may go: a save asked for while that question is open is meant
 * to keep them.
 */
export async function betweenSaves<T>(ui: NotifyPort, tab: Tab, work: () => Promise<T>): Promise<T> {
  while (underWay.has(tab)) {
    await withBusy(ui, t('loading.savingRsf', { name: tab.name }), () =>
      underWay.get(tab)?.saved.catch(() => false),
    );
  }
  // Nothing is awaited before `work` begins, so no save can begin first.
  const done = work();
  const saved = done.then(
    () => false,
    () => false,
  );
  underWay.set(tab, { kind: null, saved, isUnchanged: () => false });
  try {
    return await done;
  } finally {
    underWay.delete(tab);
  }
}
