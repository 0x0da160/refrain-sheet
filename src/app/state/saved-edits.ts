// SPDX-License-Identifier: MIT
/**
 * What a CSV save has just rewritten, kept on the tab so the app can show it
 * for a moment (design system D-68): the colour of the edited cells fades
 * away in the grid, and the status bar says how many places of the file
 * changed. It is view state: the next save, or loading the file another way,
 * replaces it, and nothing of it is written anywhere.
 */
import { saveEffect } from '../../core/csv/save-preview';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import type { SaveOptions } from '../../core/csv/serializer';

/** How long the status bar says what was rewritten. */
export const SAVED_NOTE_MS = 5000;

/** How long the colour of the rewritten cells takes to fade (`just-saved` in `styles/grid.css`). */
export const SAVED_FADE_MS = 600;

/** Above this many cells the colour goes at once, so a save never waits to list them. */
const FADE_CELL_LIMIT = 10_000;

export interface SavedEdits {
  /** How many cells the save rewrote. */
  count: number;
  /** `performance.now()` when the save finished. */
  at: number;
  /** The rewritten cells as "row,col", or empty when there are too many to fade. */
  cells: ReadonlySet<string>;
}

/**
 * What saving `doc` with `options` rewrites, or null when the save changes
 * nothing or anything besides the edited cells: which rows and columns there are, the encoding,
 * the BOM or the line endings. Call it before the save replaces `doc`.
 */
export function editsToSave(doc: LosslessDocument, options: SaveOptions): SavedEdits | null {
  const effect = saveEffect(doc, options);
  if (
    effect.editedCells === 0 ||
    effect.deletedRows > 0 ||
    effect.restoredRows > 0 ||
    doc.columns !== null ||
    !effect.uneditedBytesKept ||
    effect.bom.from !== effect.bom.to ||
    effect.lineEndingsTo !== null
  ) {
    return null;
  }
  const cells =
    effect.editedCells > FADE_CELL_LIMIT ? [] : doc.listEdits().map(({ row, col }) => `${row},${col}`);
  return { count: effect.editedCells, at: performance.now(), cells: new Set(cells) };
}

/** Milliseconds since the save rewrote this cell, while its colour still fades; null otherwise. */
export function savedCellAge(saved: SavedEdits | null | undefined, row: number, col: number): number | null {
  if (!saved) {
    return null;
  }
  const age = performance.now() - saved.at;
  return age < SAVED_FADE_MS && saved.cells.has(`${row},${col}`) ? age : null;
}
