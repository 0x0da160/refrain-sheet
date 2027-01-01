// SPDX-License-Identifier: MIT
/**
 * Adding rows to an open CSV file without converting it
 * (knowledge/domains/csv-preservation-guarantee.md): what is checked and
 * asked before. The rows are written by `src/core/csv/row-insertion.ts` and
 * added as one undoable step by `StructuralOpsState.insertCsvRows`.
 */
import { tableWidth } from '../../../core/csv/column-change';
import type { LosslessDocument } from '../../../core/csv/lossless-document';
import { isCsv } from '../../../core/editor-document';
import { t } from '../../i18n';
import type { NotifyPort } from '../../ports/ui-port';
import type { AppState, Tab } from '../../state';
import { fitsInCsv, offerEditAccess } from '../shared';
import { unsafeEncodingOf } from './row-deletion';

/**
 * Whether rows can be added to `tab`'s CSV file as it is, after asking to
 * start editing a protected one. `convert` when they can be added only in a
 * spreadsheet, which the user is told when they cannot convert it
 * (`canConvert`); null when nothing is to be done.
 */
export async function mayInsertRows(
  { state, ui }: { state: AppState; ui: NotifyPort },
  tab: Tab,
  canConvert: boolean,
): Promise<'change' | 'convert' | null> {
  const encoding = isCsv(tab.doc) ? unsafeEncodingOf(tab.doc) : null;
  if (encoding !== null) {
    if (canConvert) {
      return 'convert';
    }
    ui.notify(t('notify.csvRowsNotInserted.encoding', { encoding }), 'warn');
    return null;
  }
  return (await offerEditAccess(ui, state, tab)) ? 'change' : null;
}

/**
 * How many rows `doc` needs at its end to have every cell of `range`: none
 * when it has them all, null when rows alone do not give it them.
 */
export function rowsToAdd(
  doc: LosslessDocument,
  range: { top: number; bottom: number; right: number },
): number | null {
  const missing = Math.max(0, range.bottom + 1 - doc.rowCount);
  const canGrow = doc.jsonl === null && range.right < tableWidth(doc) && unsafeEncodingOf(doc) === null;
  const had = { ...range, bottom: range.bottom - missing };
  return fitsInCsv(doc, had) && (missing === 0 || canGrow) ? missing : null;
}
