// SPDX-License-Identifier: MIT
/**
 * The edited cells of a CSV file, before and after, written to a CSV file of
 * their own from the edited-cells list (`file.reviewChanges`), so someone
 * else can check them without opening the app. Every edited cell is written,
 * not only the ones the list shows. Read-only: the file being edited never
 * changes, and nothing is marked saved.
 */
import {
  DEFAULT_CSV_EXPORT_OPTIONS,
  encodeCsvExport,
  type CsvExportOptions,
} from '../../../core/interchange/csv-export';
import { tableFileBaseName } from '../../../core/interchange/open-kind';
import { isCsv } from '../../../core/editor-document';
import { listCellChanges } from '../../../core/csv/save-preview';
import type { LosslessDocument } from '../../../core/csv/lossless-document';
import { cellLabel } from '../../../core/formula';
import { t } from '../../i18n';
import type { Tab } from '../../state';
import { writeCopy, type WriteDeps } from '../write-file';

/**
 * UTF-8 with a BOM and CRLF row ends: the form spreadsheet programs on
 * Windows read as UTF-8 without asking, whatever the edited file's encoding.
 */
const CHANGE_LIST_OPTIONS: CsvExportOptions = {
  ...DEFAULT_CSV_EXPORT_OPTIONS,
  bom: true,
  lineEnding: 'crlf',
};

/** The list as rows: a heading row, then each edited cell's position, value before and value after. */
export function changeListRows(doc: LosslessDocument): string[][] {
  const { changes } = listCellChanges(doc, Number.POSITIVE_INFINITY);
  return [
    [t('csvChanges.cell'), t('csvChanges.before'), t('csvChanges.after')],
    ...changes.map((change) => [cellLabel(change.row, change.col), change.before, change.after]),
  ];
}

/** The file name the list is offered under: the edited file's name with a suffix. */
export function changeListName(tab: Tab): string {
  return t('csvChanges.exportName', { name: tableFileBaseName(tab.name) });
}

/**
 * Write the list of `tab`'s edited cells to a new CSV file. Resolves with
 * the line the list shows afterwards (written, or downloading), or null when
 * nothing was written. Call it straight from the click: the save picker needs
 * the user's gesture.
 */
export async function exportChangeList(deps: WriteDeps, tab: Tab): Promise<string | null> {
  if (!isCsv(tab.doc)) {
    return null;
  }
  const encoded = encodeCsvExport(changeListRows(tab.doc), ',', CHANGE_LIST_OPTIONS);
  const name = changeListName(tab);
  if (!encoded.ok) {
    // UTF-8 holds every character, so this is never reached.
    return null;
  }
  const written = await writeCopy(deps, { name, bytes: encoded.bytes, of: 'export' }, 'csv');
  if (!written) {
    return null;
  }
  const key = written.mode === 'overwrite' ? 'csvChanges.exported' : 'csvChanges.exportedDownload';
  return t(key, { name: written.name });
}
