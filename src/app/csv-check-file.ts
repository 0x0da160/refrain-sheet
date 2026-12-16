// SPDX-License-Identifier: MIT
/**
 * Opening a check sheet file (`src/core/csv-check.ts`) for Data >
 * Validation > Check Import…: the user picks a `.check.json` file, which is
 * read as untrusted data and either gives a check sheet or a sentence
 * saying why it was not read. Nothing from the file runs.
 */
import {
  CSV_CHECK_FILE_MAX_BYTES,
  parseCsvCheckFile,
  type CsvCheckFileProblem,
  type CsvCheckSheet,
} from '../core/csv-check';
import { pickFiles } from './file-access';
import { t } from './i18n';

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
