// SPDX-License-Identifier: MIT
/**
 * The checks before whole rows of a CSV file are deleted in place (Delete
 * Rows, Remove Duplicate Rows; knowledge/domains/csv-preservation-guarantee.md), and the
 * notice that says why a deletion is refused. The deletion itself is the
 * `csvRows` history operation (`StructuralOpsState.deleteRowBlocks`).
 */
import { encodingWithUnsafeRowEnds } from '../../../core/csv/encoding';
import type { LosslessDocument } from '../../../core/csv/lossless-document';
import { isMinimalEdition } from '../../edition';
import { t } from '../../i18n';
import type { NotifyPort } from '../../ports/ui-port';

/** Per CSV, the encoding that keeps its rows and columns as they are (null: none). */
const unsafeEncodings = new WeakMap<LosslessDocument, string | null>();

/**
 * The encoding `doc`'s bytes seem to be in when its rows cannot be deleted,
 * nor its columns changed: one the app does not read (ISO-2022-JP, UTF-32),
 * or UTF-16 opened as something else. There a line-break byte can sit inside
 * a character or a shift state, so a row boundary is not a character
 * boundary. Worked out once per document, since its bytes and encoding never
 * change.
 */
export function unsafeEncodingOf(doc: LosslessDocument): string | null {
  let found = unsafeEncodings.get(doc);
  if (found === undefined) {
    found = encodingWithUnsafeRowEnds(doc.bytes, doc.encoding);
    unsafeEncodings.set(doc, found);
  }
  return found;
}

/** The rows of `blocks` (`{ index, count }` runs), in order. */
export function rowsOfBlocks(blocks: ReadonlyArray<{ index: number; count: number }>): number[] {
  const rows: number[] = [];
  for (const block of blocks) {
    for (let row = block.index; row < block.index + block.count; row++) {
      rows.push(row);
    }
  }
  return rows;
}

/**
 * Whether deleting `rows` of a CSV file must be refused, after telling the
 * user why: the file may be in an encoding whose characters can hold a
 * line-break byte (`unsafeEncodingOf`), or the bytes that remain would
 * read as different rows (`checkRowDeletion`), or the first of them holds the
 * keys of a JSONL file. Pass no rows to check only
 * the encoding. The next step offered is converting to an RSF spreadsheet,
 * which the CSV-only edition has not.
 */
export function refusesCsvRowDeletion(
  ui: NotifyPort,
  doc: LosslessDocument,
  rows: readonly number[],
): boolean {
  if (doc.jsonl !== null && rows.includes(0)) {
    ui.notify(t('notify.jsonlKeysNotDeleted'), 'warn');
    return true;
  }
  const next = t(
    isMinimalEdition() ? 'notify.csvRowsNotDeleted.nextMinimal' : 'notify.csvRowsNotDeleted.next',
  );
  const encoding = unsafeEncodingOf(doc);
  if (encoding !== null) {
    ui.notify(t('notify.csvRowsNotDeleted.encoding', { encoding, next }), 'warn');
    return true;
  }
  if (rows.length === 0) {
    return false;
  }
  const check = doc.checkRowDeletion(rows);
  if (check.ok) {
    return false;
  }
  if (check.reason === 'line-ending-fusion') {
    ui.notify(t('notify.csvRowsNotDeleted.lineEnding', { next }), 'warn');
  } else if (check.reason === 'new-bom') {
    ui.notify(t('notify.csvRowsNotDeleted.bom', { next }), 'warn');
  } else if (check.reason === 'all-rows') {
    ui.notify(t('notify.cannotDeleteAll'), 'warn');
  }
  return true;
}
