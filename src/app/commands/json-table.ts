// SPDX-License-Identifier: MIT
/**
 * File > Import > JSON as Table…: `.json` files picked from disk, each as a
 * table in a new spreadsheet. A `.json` file opened the ordinary way opens in
 * the JSON editor.
 */
import { parseJsonWorkbook, type JsonImportError } from '../../core/interchange/json-import';
import { RsfDocument, RSF_EXTENSION } from '../../core/rsf/document';
import type { OpenedFile } from '../file-access';
import { getLocale, t } from '../i18n';
import { defaultSheetName } from '../state/defaults';
import type { FileIoCommands } from './file-io';
import { LARGE_OPEN_BYTES, withBusyIfLarge } from './shared';

const JSON_EXTENSION = '.json';

export async function importJsonTables(io: FileIoCommands, files: OpenedFile[]): Promise<void> {
  for (const file of files) {
    if (!(await io.opening.refuseTooLarge(file))) {
      await importJsonTable(io, file);
    }
  }
}

/**
 * Always a new `.rsf` tab, never a matching handle, since a `.json` file is
 * never the save target for the resulting document. Only a top-level array of
 * flat (non-nested) objects is supported (see `parseJsonWorkbook`); row 1
 * holds the keys, and columns are the union of every object's keys, in
 * first-seen order.
 */
async function importJsonTable(io: FileIoCommands, file: OpenedFile): Promise<void> {
  const result = await withBusyIfLarge(
    file.size > LARGE_OPEN_BYTES,
    io.ui,
    t('loading.opening', { name: file.name }),
    () => parseJsonWorkbook(file.bytes),
  );
  if (!result.ok) {
    const reasonKey: Record<JsonImportError, string> = {
      'invalid-json': 'dialog.jsonInvalid.invalidJson',
      'not-an-array': 'dialog.jsonInvalid.notAnArray',
      'empty-array': 'dialog.jsonInvalid.emptyArray',
      'not-flat-object': 'dialog.jsonInvalid.notFlatObject',
      'too-large': 'dialog.jsonInvalid.tooLarge',
    };
    await io.ui.showMessage(
      t('dialog.jsonInvalid.title'),
      t('dialog.jsonInvalid.message', { name: file.name, reason: t(reasonKey[result.error]) }),
      'jsonTable',
    );
    return;
  }
  const base = file.name.toLowerCase().endsWith(JSON_EXTENSION)
    ? file.name.slice(0, -JSON_EXTENSION.length)
    : file.name;
  const name = `${base}${RSF_EXTENSION}`;
  const doc = RsfDocument.fromValues(
    name,
    ',',
    result.rows,
    result.columnCount,
    defaultSheetName(),
    getLocale(),
  );
  doc.markUnsaved();
  // Opened as a spreadsheet file; what saving it means needs no explanation.
  const tab = io.show(name, doc, null, { rsfSaveExplained: true });
  io.ui.notify(t('notify.jsonImported', { name }), 'info');
  await io.opening.autoFitOnOpen(tab);
}
