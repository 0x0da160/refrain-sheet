// SPDX-License-Identifier: MIT
import type { LosslessDocument } from './lossless-document';

/**
 * The next cell of `doc` with characters that cannot be read: after (`row`,
 * `col`), row by row, and from the top again after the last. Null when there
 * is none, or edits replaced them all.
 */
export function nextUndecodable(
  doc: LosslessDocument,
  row: number,
  col: number,
): { row: number; col: number } | null {
  const { rowCount, index } = doc;
  // The row it starts from comes up twice: what is after the cell first, and the rest at the end.
  for (let step = 0; step <= rowCount && rowCount > 0; step++) {
    const at = (row + step) % rowCount;
    const record = doc.recordAt(at);
    if (index.isCleanAt(record)) continue;
    const end = step === rowCount ? col + 1 : index.fieldCount(record);
    for (let c = step === 0 ? col + 1 : 0; c < end; c++) {
      if (!doc.isEdited(at, c) && doc.getField(at, c)?.hasUndecodable) return { row: at, col: c };
    }
  }
  return null;
}
