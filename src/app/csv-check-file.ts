// SPDX-License-Identifier: MIT
/**
 * Check sheet files (`src/core/csv/check.ts`) for Data > Validation > Check
 * Import…: the user picks a `.check.json` file, which is read as untrusted
 * data and either gives a check sheet or a sentence saying why it was not
 * read (nothing from the file runs), or saves a check sheet as one.
 */
import {
  CSV_CHECK_FILE_MAX_BYTES,
  parseCsvCheckFile,
  serializeCsvCheckSheet,
  type CsvCheckFileProblem,
  type CsvCheckSheet,
} from '../core/csv/check';
import { pickFiles, requestSaveHandle, saveBytes } from './file-access';
import { t } from './i18n';

/** The ending of a check sheet file's name; it is JSON. */
const CSV_CHECK_FILE_SUFFIX = '.check.json';

/** A check sheet file's name for the check sheet `name`: the characters file systems refuse replaced. */
export function csvCheckFileName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '');
  return `${base || 'check'}${CSV_CHECK_FILE_SUFFIX}`;
}

/** What saving a check sheet file did, in a sentence, or null when the user cancelled. */
export type SavedCheckFile = { saved: boolean; message: string; fileName: string } | null;

/**
 * Save `sheet` as a check sheet file, where the user picks (or as a
 * download). Must be called from the click that chose to save: the save
 * picker needs it.
 */
export async function saveCsvCheckFile(dom: Document, sheet: CsvCheckSheet): Promise<SavedCheckFile> {
  const name = csvCheckFileName(sheet.name);
  const bytes = new TextEncoder().encode(serializeCsvCheckSheet(sheet));
  try {
    const handle = await requestSaveHandle(name, 'json');
    const outcome = await saveBytes(dom, name, bytes, handle, 'application/json');
    const fileName = outcome.handle?.name ?? name;
    return outcome.mode === 'download'
      ? { saved: true, fileName: name, message: t('checkImport.file.downloaded', { name }) }
      : { saved: true, fileName, message: t('checkImport.file.saved', { name: fileName }) };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    const error = err instanceof Error ? err.message : String(err);
    return { saved: false, fileName: name, message: t('checkImport.file.saveFailed', { name, error }) };
  }
}

/** A check sheet read from a file, or why the file was not read. */
export type PickedCheckSheet = { sheet: CsvCheckSheet; fileName: string } | { error: string };

/** Why the file `name` gave no check sheet, in a sentence. */
export function checkFileProblemText(problem: CsvCheckFileProblem, name: string): string {
  switch (problem.kind) {
    case 'too-large':
      return t('checkImport.file.tooLarge', { name });
    case 'not-json':
    case 'not-check':
      return t('checkImport.file.notCheck', { name });
    case 'newer-version':
      return t('checkImport.file.newer', { name });
    case 'invalid':
      return problem.column === null
        ? t('checkImport.file.invalid', { name })
        : t('checkImport.file.invalidColumn', { name, n: problem.column + 1 });
  }
}

/** Ask the user for a check sheet file: its check sheet, why it was not read, or null when nothing was picked. */
export async function pickCsvCheckSheet(dom: Document): Promise<PickedCheckSheet | null> {
  let files;
  try {
    files = await pickFiles(dom, CSV_CHECK_FILE_MAX_BYTES, '.json,application/json');
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }
  const file = files[0];
  if (!file) {
    return null;
  }
  let text: string | null = null;
  if (!file.tooLarge) {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes);
    } catch {
      text = null;
    }
  }
  const read: ReturnType<typeof parseCsvCheckFile> = file.tooLarge
    ? { problem: { kind: 'too-large' } }
    : text === null
      ? { problem: { kind: 'not-check' } }
      : parseCsvCheckFile(text);
  return 'problem' in read
    ? { error: checkFileProblemText(read.problem, file.name) }
    : { sheet: read.sheet, fileName: file.name };
}
