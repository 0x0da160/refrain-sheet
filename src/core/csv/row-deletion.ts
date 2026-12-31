// SPDX-License-Identifier: MIT
/**
 * What deleting rows of a byte-preserving document does to its bytes: whether
 * the bytes that remain read as the rows that remain, and which ranges go
 * (see knowledge/domains/csv-preservation-guarantee.md). `LosslessDocument` keeps the
 * flags; these functions only read them.
 */
import type { RecordSpan } from './lossless-document';

const CR = 0x0d;
const LF = 0x0a;

/**
 * Whether rows can be deleted as asked (`LosslessDocument.checkRowDeletion`),
 * and if so which records (original numbering, ascending) that deletes. A
 * refusal names why:
 *
 * - `line-ending-fusion`: a row ending in a bare CR would meet a blank row
 *   ending in LF, and the two line endings would read as one CRLF, losing
 *   the blank row.
 * - `new-bom`: the new first row would start with the bytes of a UTF-8 BOM
 *   in a file that has none, so it would be read as the file's BOM.
 */
export type RowDeletionCheck =
  | { ok: true; records: Uint32Array }
  | { ok: false; reason: 'empty' | 'out-of-range' | 'all-rows' | 'line-ending-fusion' | 'new-bom' };

/** The flag of a record that is asked to be deleted, next to 1 for one that already is. */
export const TO_DELETE = 2;

/**
 * Why `bytes` without the records flagged in `deleted` would read as other rows
 * than the ones that remain, or null. Line endings that meet without a record
 * flagged {@link TO_DELETE} between them are no reason: Undo or Redo past a save
 * brought them together, and a save sees to it (`emptyLinesNeedingQuotes` in `serializer.ts`).
 */
export function deletionProblem(
  bytes: Uint8Array,
  hasBom: boolean,
  deleted: Uint8Array,
  spanOf: (record: number) => RecordSpan,
): 'line-ending-fusion' | 'new-bom' | null {
  let first = -1;
  let prev = -1;
  let opens = false;
  for (let record = 0; record < deleted.length; record++) {
    if (deleted[record] !== 0) {
      opens ||= deleted[record] === TO_DELETE;
      continue;
    }
    if (first < 0) first = record;
    if (prev >= 0 && opens) {
      const before = spanOf(prev);
      const start = spanOf(record).start;
      if (before.termEnd - before.termStart === 1 && bytes[before.termStart] === CR && bytes[start] === LF) {
        return 'line-ending-fusion';
      }
    }
    opens = false;
    prev = record;
  }
  if (first > 0 && !hasBom) {
    const start = spanOf(first).start;
    if (bytes[start] === 0xef && bytes[start + 1] === 0xbb && bytes[start + 2] === 0xbf) {
      return 'new-bom';
    }
  }
  return null;
}

/**
 * Byte ranges of the records flagged in `deleted`, each run of neighbouring
 * records merged into one range (record start to the end of its line
 * ending), in file order.
 */
export function deletedRanges(
  deleted: Uint8Array | null,
  spanOf: (record: number) => RecordSpan,
): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = [];
  for (let record = 0; deleted && record < deleted.length; record++) {
    if (deleted[record] === 0) continue;
    const span = spanOf(record);
    const last = out[out.length - 1];
    if (last && last.end === span.start) {
      last.end = span.termEnd;
    } else {
      out.push({ start: span.start, end: span.termEnd });
    }
  }
  return out;
}
