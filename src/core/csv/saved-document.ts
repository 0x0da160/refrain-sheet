// SPDX-License-Identifier: MIT
/**
 * The document a CSV-kind tab goes on with after a save: the file as it was
 * written, read again. It goes on from the document that was saved, so that
 * Undo reaches past the save and still says truly what differs from the file
 * (knowledge/domains/undo-redo-and-history.md):
 *
 * - it knows the bytes of the cells the save rewrote, which an undone edit
 *   puts back as they were;
 * - it keeps the rows the save left out, at their old record numbers, marked
 *   as not being in the file. For that it is read from the file with these
 *   rows still in it, which is made here and never written anywhere;
 * - what was changed while the file was written is a change of it: the file
 *   does not have that yet.
 */
import type { EncodingId } from './encoding';
import { LosslessDocument } from './lossless-document';
import {
  KEEP_SAVE_OPTIONS,
  QUOTED_EMPTY,
  ReadBackError,
  serializeDocument,
  type SaveOptions,
} from './serializer';

/** A table larger than this does not keep the rows a save leaves out: that takes its size in memory again. */
const MAX_BYTES_WITH_LEFT_OUT_ROWS = 32 * 1024 * 1024;

/** A save that rewrites more cells than this does not keep what they held. */
const MAX_REPLACED_CELLS = 500_000;

/** The document after a save, and whether it goes on from the one saved, so that its undo history still holds. */
export interface SavedTable {
  doc: LosslessDocument;
  goesOn: boolean;
}

/**
 * The document of the tab once a save of `doc` with `options` has written `bytes`. `now` is what `doc` has
 * become since, when it was changed meanwhile; a document that does not go on from `doc` is without these changes.
 */
export function savedDocument(
  doc: LosslessDocument,
  bytes: Uint8Array,
  options: SaveOptions = KEEP_SAVE_OPTIONS,
  now: LosslessDocument | null = null,
): SavedTable {
  const encoding = options.encoding === 'keep' ? doc.encoding : options.encoding;
  const file = reread(doc, bytes, encoding);
  if (doc.overlaySize > MAX_REPLACED_CELLS) {
    return { doc: file, goesOn: false };
  }
  const next = doc.leavesRowsOut ? withLeftOutRows(doc, file, options, encoding) : file;
  if (next === null || next.recordCount !== doc.recordCount) {
    return { doc: file, goesOn: false };
  }
  next.goOnFrom(doc, encoding === doc.encoding && file.hasBom === doc.hasBom);
  if (now !== null) {
    changeAsSince(next, doc, now);
  }
  return { doc: next, goesOn: true };
}

/** Change `next`, the file as a save of `then` wrote it, in all that `now` differs from `then`. */
function changeAsSince(next: LosslessDocument, then: LosslessDocument, now: LosslessDocument): void {
  // With every row back, a row has the number of its record, and edits in deleted rows can be made too.
  next.restoreRecords(next.leftOutRecords());
  for (const { record, col, value, bytes } of now.editsSince(then)) {
    if (value === null) {
      next.restoreOriginal(record, col, then.savesBefore);
    } else if (bytes) {
      next.restoreValue(record, col, value, bytes, then.savesBefore);
    } else {
      next.setValue(record, col, value);
    }
  }
  next.deleteRecords(now.leftOutRecords());
}

/** `bytes` read as `doc` was: with the same delimiter, or the same columns in a JSONL file or a JSON array. */
function reread(doc: LosslessDocument, bytes: Uint8Array, encoding: EncodingId): LosslessDocument {
  if (doc.jsonl === null) {
    return LosslessDocument.fromBytes(bytes, { encoding, delimiter: doc.delimiter });
  }
  const { format, keys } = doc.jsonl;
  const read = LosslessDocument.fromRecords(bytes, format, keys);
  if (!read.ok) {
    throw new Error(`the saved ${format} file does not read back (${read.problem.kind})`);
  }
  return read.doc;
}

/** `doc` with every row back, whose emptied rows are written as the save wrote them into `file`. */
function withEveryRow(doc: LosslessDocument, file: LosslessDocument): LosslessDocument {
  const every = doc.withEveryRow();
  const records = doc.listRecordEdits().map(({ record }) => record);
  doc.listEdits().forEach(({ row, col, value, bytes }, i) => {
    // Whether such a row needs `""` depends on its neighbours (`serializeDocument`), which are others here.
    // One that Undo made the empty line it was needs none: here it has the neighbours it had then.
    const isEmptied = value === '' && bytes?.length !== 0;
    const span = isEmptied && file.fieldCount(row) === 1 ? file.recordSpan(row) : null;
    if (span && span.end - span.start === QUOTED_EMPTY.length) {
      every.restoreValue(records[i], col, value, QUOTED_EMPTY, 0);
    }
  });
  return every;
}

function bytesOf(doc: LosslessDocument): Uint8Array | null {
  const written = serializeDocument(doc);
  return written.ok ? written.bytes : null;
}

/**
 * `file` with the rows that the save of `doc` left out still there, deleted.
 * Null when that takes too much memory, or when leaving them out would not
 * give exactly the bytes of `file`: an emptied row after a deleted one that ends
 * in a lone CR has to be written as `""` here, and not in `file`.
 */
function withLeftOutRows(
  doc: LosslessDocument,
  file: LosslessDocument,
  options: SaveOptions,
  encoding: EncodingId,
): LosslessDocument | null {
  if (doc.tableBytes.length > MAX_BYTES_WITH_LEFT_OUT_ROWS) {
    return null;
  }
  try {
    const every = serializeDocument(withEveryRow(doc, file), options, true);
    if (!every.ok) {
      return null;
    }
    const next = reread(doc, every.bytes, encoding);
    next.leaveOut(doc.leftOutRecords(), file);
    const left = next.jsonl ? next.jsonl.save([], next.leftOutRecords()) : bytesOf(next);
    return left?.length === file.bytes.length && left.every((byte, i) => byte === file.bytes[i])
      ? next
      : null;
  } catch (error) {
    if (error instanceof ReadBackError) {
      return null;
    }
    throw error;
  }
}
