// SPDX-License-Identifier: MIT
/**
 * The encoding, BOM and line endings chosen for a CSV or text file before it
 * is saved (File > This File > Encoding & Line Endings…, D-121). They stay with
 * the tab, as something not yet saved, until a save writes them.
 */
import { KEEP_SAVE_OPTIONS, type SaveOptions } from '../../core/csv/serializer';
import { isCsv } from '../../core/editor-document';
import type { Tab } from '../state';

/** Each of `chosen` that the file has already, as "keep". */
function differing(tab: Tab, chosen: SaveOptions): SaveOptions {
  const file = isCsv(tab.doc) ? { encoding: tab.doc.encoding, bom: tab.doc.bomLength > 0 } : tab.textFile;
  const encoding = chosen.encoding === file?.encoding ? 'keep' : chosen.encoding;
  const isBomKept = encoding === 'keep' && chosen.bom === (file?.bom ? 'add' : 'remove');
  return { ...chosen, encoding, bom: isBomKept ? 'keep' : chosen.bom };
}

/** Keeps `chosen` for the next save of `tab`; what is the file's own already leaves nothing to save. */
export function chooseSaveAs(tab: Tab, chosen: SaveOptions): void {
  const options = differing(tab, chosen);
  const isKept = Object.values(options).every((value) => value === KEEP_SAVE_OPTIONS.encoding);
  tab.saveAs = isKept ? null : options;
  tab.doc.isToBeRewritten = !isKept;
}

/** A save has written `saveAs`, the choice there was when it began. One made since is still to be written. */
export function formatWritten(tab: Tab, saveAs: Tab['saveAs']): void {
  if (tab.saveAs === saveAs) {
    tab.saveAs = null;
    tab.doc.isToBeRewritten = false;
  }
}
