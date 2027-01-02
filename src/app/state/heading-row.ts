// SPDX-License-Identifier: MIT
/** The row a tab shows as the heading of its columns, kept until the document changes. */
import { headingRowOf, type HeadingRow } from '../../core/csv/heading-row';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { type EditorDocument, isCsv } from '../../core/editor-document';
import type { ShownLook } from '../../core/workbook/conditional/shown';
import { getHeadingRowShown } from '../table-view';

interface Known {
  /** What the document was when it was looked at. */
  revision: number;
  rows: number;
  heading: HeadingRow | null;
}

const known = new WeakMap<LosslessDocument, Known>();

/** The row of `doc` that names its columns, or null for a worksheet, and for a file without one. */
export function headingOf(doc: EditorDocument): HeadingRow | null {
  if (!isCsv(doc)) {
    return null;
  }
  const last = known.get(doc);
  if (last && last.revision === doc.revisionCounter && last.rows === doc.rowCount) {
    return last.heading;
  }
  const heading = headingRowOf(doc);
  known.set(doc, { revision: doc.revisionCounter, rows: doc.rowCount, heading });
  return heading;
}

/** {@link headingOf}, when this browser shows such a row as a heading. */
export const shownHeading = (doc: EditorDocument): HeadingRow | null =>
  getHeadingRowShown() ? headingOf(doc) : null;

const BOLD = { bold: true } as const;

/**
 * How the grid draws the cells of `doc`, for what measures them there: the
 * heading in bold, and nothing else. Null without a heading. What copies or
 * prints a file asks `shownLook`, which has nothing of it.
 */
export function headingLook(doc: EditorDocument): ShownLook | null {
  const heading = shownHeading(doc);
  return heading && ((row) => (row === heading.row ? BOLD : null));
}
