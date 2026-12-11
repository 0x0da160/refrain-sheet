// SPDX-License-Identifier: MIT
/**
 * The checks before whole rows of a CSV file are deleted in place (Delete
 * Rows, Remove Duplicate Rows; docs/proposals/csv-row-deletion.md), and the
 * notice that says why a deletion is refused. The deletion itself is the
 * `csvRows` history operation (`StructuralOpsState.deleteRowBlocks`).
 */
import { detectEncoding } from '../../core/csv/encoding';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { isMinimalEdition } from '../edition';
import { t } from '../i18n';
import type { NotifyPort } from '../ui-port';

/** The unsupported encoding the open-time detector suspects for each CSV's bytes (null: none). */
const unsupportedEncodings = new WeakMap<Uint8Array, string | null>();

/**
 * The encoding the open-time detector flags as unsupported for `doc`'s
 * bytes (UTF-16, ISO-2022-JP), or null. Rows are not deleted from such a
 * file: there a line-break byte can sit inside a character or a shift
 * state, so a row boundary is not a character boundary. Worked out once per
 * file, since the bytes never change.
 */
function unsupportedEncodingOf(doc: LosslessDocument): string | null {
  let found = unsupportedEncodings.get(doc.bytes);
  if (found === undefined) {
    found = detectEncoding(doc.bytes).unsupportedCandidate;
    unsupportedEncodings.set(doc.bytes, found);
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
 * line-break byte (UTF-16, ISO-2022-JP), or the bytes that remain would
 * read as different rows (`checkRowDeletion`). Pass no rows to check only
 * the encoding. The next step offered is converting to an RSF spreadsheet,
 * which the CSV-only edition has not.
 */
export function refusesCsvRowDeletion(
  ui: NotifyPort,
  doc: LosslessDocument,
  rows: readonly number[],
): boolean {
  const next = t(
    isMinimalEdition() ? 'notify.csvRowsNotDeleted.nextMinimal' : 'notify.csvRowsNotDeleted.next',
  );
  const encoding = unsupportedEncodingOf(doc);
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
