// SPDX-License-Identifier: MIT
/**
 * A CSV file made of rows of others, byte for byte, for splitting a file and
 * joining several (`split-file.ts`, `join-files.ts`). What was written is read
 * again before it is given, so a row that would end or begin elsewhere in the
 * new file is noticed.
 */
import { asPart, type PacedWork } from '../paced-work';
import type { DelimiterId } from './byte-csv-parser';
import { isUtf16, type EncodingId } from './encoding';
import { ByteWriter } from './json-bytes';
import type { LosslessDocument } from './lossless-document';
import { readIndex } from './pieces';
import { tableEncodingOf, type TableRead } from './read-table';
import { tableBytesToUtf16 } from './utf16';

/** The rows of `doc` from `from` up to `to`, which is not one of them. `doc` is as it was read, with no edits. */
export interface RowRun {
  doc: LosslessDocument;
  from: number;
  to: number;
}

/** How the new file is written. */
export interface FileForm {
  encoding: EncodingId;
  delimiter: DelimiterId;
  /** The BOM it starts with in the table bytes (`LosslessDocument.tableBytes`), empty for none. */
  bom: Uint8Array;
  /** Given to a row that has no line ending, when another row comes after it. */
  lineEnding: Uint8Array;
}

/** A file that was made, as `LosslessDocument.fromTable` takes it. */
export interface MadeFile {
  bytes: Uint8Array;
  table: Omit<TableRead, 'detection'>;
}

/** Rows looked at between two pauses. */
const PAUSE_ROWS = 4096;

const CRLF = new Uint8Array([0x0d, 0x0a]);

/** The BOM of `doc` in its table bytes. */
export const bomOf = (doc: LosslessDocument): Uint8Array => doc.tableBytes.subarray(0, doc.index.bomLength);

/** The line ending of the first row of `doc`, or null when it has none. */
export function firstLineEnding(doc: LosslessDocument): Uint8Array | null {
  if (doc.rowCount === 0) {
    return null;
  }
  const { termStart, termEnd } = doc.index.spanOf(0);
  return termEnd > termStart ? doc.tableBytes.subarray(termStart, termEnd) : null;
}

/** How `doc` is written. */
export function formOf(doc: LosslessDocument): FileForm {
  const { encoding, delimiter } = doc;
  return { encoding, delimiter, bom: bomOf(doc), lineEnding: firstLineEnding(doc) ?? CRLF };
}

/**
 * The file with the rows of `runs`, written as `form` says. Null when it would
 * not be read as the same rows: two rows can run together where one ends in a
 * CR and the next one is empty with an LF.
 */
export function* fileOfRows(form: FileForm, runs: readonly RowRun[]): PacedWork<MadeFile | null> {
  const { encoding, delimiter, bom, lineEnding } = form;
  const total = runs.reduce((sum, { from, to }) => sum + to - from, 0);
  /** Where each row is to end, its line ending included. */
  const ends = new Uint32Array(total);
  const out = new ByteWriter(1024);
  out.raw(bom, 0, bom.length);
  let written = bom.length;
  let n = 0;
  for (const { doc, from, to } of runs) {
    if (to <= from) {
      continue;
    }
    const { start } = doc.index.spanOf(from);
    for (let row = from; row < to; row++) {
      if (n % PAUSE_ROWS === PAUSE_ROWS - 1) {
        yield (0.3 * n) / total;
      }
      ends[n++] = doc.index.spanOf(row).termEnd - start + written;
    }
    const last = doc.index.spanOf(to - 1);
    out.raw(doc.tableBytes, start, last.termEnd);
    if (last.termEnd === last.termStart && n < total) {
      out.raw(lineEnding, 0, lineEnding.length);
      ends[n - 1] += lineEnding.length;
    }
    written = ends[n - 1];
  }
  const tableBytes = out.take();
  const reading = { delimiter, encoding: tableEncodingOf(encoding) };
  const index = yield* asPart(readIndex(tableBytes, reading), 0.3, 0.9);
  if (index.recordCount !== total || index.bomLength !== bom.length) {
    return null;
  }
  for (let row = 0; row < total; row++) {
    if (index.spanOf(row).termEnd !== ends[row]) {
      return null;
    }
  }
  const bytes = isUtf16(encoding) ? tableBytesToUtf16(tableBytes, encoding) : tableBytes;
  return { bytes, table: { encoding, delimiter, hasBom: bom.length > 0, tableBytes, index } };
}
