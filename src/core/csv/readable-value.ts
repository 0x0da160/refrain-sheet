// SPDX-License-Identifier: MIT
import type { LosslessDocument } from './lossless-document';

/**
 * The value at (row, col) of `doc`, or null when some of its bytes stand for
 * no character in the encoding the file is open in: what such a value says is
 * not known, so it is neither compared nor written anywhere else.
 */
export function readableValue(doc: LosslessDocument, row: number, col: number): string | null {
  const isUnread =
    !doc.index.isClean && !doc.isEdited(row, col) && doc.getField(row, col)?.hasUndecodable === true;
  return isUnread ? null : doc.getValue(row, col);
}
