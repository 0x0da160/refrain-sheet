// SPDX-License-Identifier: MIT
/**
 * Saving a tab takes time, on Google Drive most of all, and the tab can be
 * used meanwhile. So a tab has one save under way at most, and what is typed
 * while its file is written is not taken for saved.
 */
import type { Tab } from '../state';

/**
 * What became of a save: `saved`; `edited` when the file was written but the
 * tab was edited meanwhile, so it still has unsaved changes and the next save
 * writes all of them; or `stopped` when nothing was written.
 */
export type SaveResult = 'saved' | 'edited' | 'stopped';

/** Tells, when asked later, whether `tab` still holds exactly what it holds now. */
export function unchangedFromNow(tab: Tab): () => boolean {
  const { doc } = tab;
  const revision = doc.revisionCounter;
  return () => tab.doc === doc && doc.revisionCounter === revision;
}

/** What a save was asked for: the same again needs no second save. */
type SaveKind = 'save' | 'withOptions' | 'encrypt' | 'driveCopy';

interface SaveUnderWay {
  kind: SaveKind;
  saved: Promise<boolean>;
  isUnchanged: () => boolean;
}

const underWay = new WeakMap<Tab, SaveUnderWay>();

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
  const saved = save();
  underWay.set(tab, { kind, saved, isUnchanged });
  try {
    return await saved;
  } finally {
    underWay.delete(tab);
  }
}
