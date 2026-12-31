// SPDX-License-Identifier: MIT
/**
 * What saving a CSV file would change, worked out before the save: each
 * edited cell's value before and after, and whether the encoding, the BOM,
 * the line endings and the bytes of the unedited cells stay as they are. It
 * reads the document and the save options only; nothing is saved here. The
 * rules mirror `serializeDocument` (`serializer.ts`): a save that keeps the
 * encoding copies every byte outside the edited cells, the deleted rows and
 * the columns that were added or deleted (and, when asked, the row ends)
 * from the original file; a new encoding rewrites the whole file.
 */
import { isUtf16, type EncodingId } from './encoding';
import { addedColumnCount, type DeletedColumn } from './file-columns';
import type { LosslessDocument } from './lossless-document';
import type { SaveOptions } from './serializer';

/** One edited cell: its position and its value in the file and now. */
interface CellChange {
  row: number;
  col: number;
  before: string;
  after: string;
}

/** The edited cells in row, then column order, the first `limit` of them. */
export interface CellChangeList {
  /** Every edited cell, however many are listed. */
  total: number;
  changes: CellChange[];
}

/** What a save with the given options does to the file as a whole. */
export interface SaveEffect {
  /** Cells whose new value is written. */
  editedCells: number;
  /** Rows left out of the file; every other row keeps its bytes. */
  deletedRows: number;
  /** Rows written back that the file does not have now: Undo brought them back from before the last save. */
  restoredRows: number;
  /** Columns the file does not have now. */
  addedColumns: number;
  /** Columns left out of the file. */
  deletedColumns: readonly DeletedColumn[];
  encoding: { from: EncodingId; to: EncodingId };
  /** Whether the file starts with a BOM, now and after the save. */
  bom: { from: boolean; to: boolean };
  /** The row ending every row gets, or null when no row ending changes. */
  lineEndingsTo: 'crlf' | 'lf' | 'cr' | null;
  /** True when the cells that were not edited keep their original bytes. */
  uneditedBytesKept: boolean;
}

/** The edited cells of `doc`, before and after, in reading order; at most `limit` of them. */
export function listCellChanges(doc: LosslessDocument, limit: number): CellChangeList {
  const edits = doc.listEdits();
  const changes = edits.slice(0, Math.max(0, limit)).map(({ row, col, value }) => ({
    row,
    col,
    before: doc.getOriginalValue(row, col),
    after: value,
  }));
  return { total: edits.length, changes };
}

/** What saving `doc` with `options` keeps and what it changes. */
export function saveEffect(doc: LosslessDocument, options: SaveOptions): SaveEffect {
  const to = options.encoding === 'keep' ? doc.encoding : options.encoding;
  const bomFrom = doc.bomLength > 0;
  // As `serializeDocument`: UTF-16 keeps the BOM it has, and gets one when it is new to the file.
  const bomTo = isUtf16(to)
    ? bomFrom || to !== doc.encoding
    : to === 'utf-8' && (options.bom === 'add' || (options.bom === 'keep' && bomFrom));
  return {
    editedCells: doc.editCount,
    deletedRows: doc.deletedRowCount,
    restoredRows: doc.restoredRowCount,
    addedColumns: addedColumnCount(doc.columns),
    deletedColumns: doc.columns?.deleted ?? [],
    encoding: { from: doc.encoding, to },
    bom: { from: bomFrom, to: bomTo },
    lineEndingsTo: changedLineEnding(doc, options.lineEnding),
    uneditedBytesKept: to === doc.encoding,
  };
}

/** The row ending `wanted` gives, or null when every row already ends that way (or none does). */
function changedLineEnding(
  doc: LosslessDocument,
  wanted: SaveOptions['lineEnding'],
): 'crlf' | 'lf' | 'cr' | null {
  if (wanted === 'keep') {
    return null;
  }
  const { crlf, lf, cr } = doc.lineEndings;
  const others = wanted === 'crlf' ? lf + cr : wanted === 'lf' ? crlf + cr : crlf + lf;
  return others > 0 ? wanted : null;
}
