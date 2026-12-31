// SPDX-License-Identifier: MIT
/**
 * File > New TSV, JSONL or Text File > Join CSV Files…: CSV files the user
 * picks as one table in a new tab (`src/core/csv/join-files.ts`), in the order
 * of their names. The files are only read. Which rows each brings, and what keeps one from
 * being joined, is shown first; files that differ are never made to fit.
 */
import { joinFiles, joinSource, outlineJoin, type JoinSource } from '../../../core/csv/join-files';
import { LosslessDocument } from '../../../core/csv/lossless-document';
import { runInSlices, stoppable } from '../../../core/paced-work';
import type { OpenedFile } from '../../file-access';
import { t } from '../../i18n';
import type { CsvTableDialogsPort } from '../../ports/ui-port';
import { getMaxFileSize } from '../../settings';
import type { FileIoCommands } from '../file-io';
import {
  CSV_EXTENSION,
  LARGE_OPEN_BYTES,
  pickToOpen,
  showProgress,
  TSV_EXTENSION,
  withBusyIfLarge,
} from '../shared';
import { mayOpenCsv } from './large-open';
import { CSV_FILE_TYPES, readCsvFile } from './read-file';

const MIB = 1024 ** 2;

const number = (n: number): string => n.toLocaleString('en-US');

/** `2.csv` comes before `10.csv`. */
const byName = (a: OpenedFile, b: OpenedFile): number =>
  a.name.localeCompare(b.name, undefined, { numeric: true });

/** Whether `files` can be read into one table; the user is told why not. */
async function mayJoin(io: FileIoCommands, files: readonly OpenedFile[]): Promise<boolean> {
  if (files.length < 2) {
    io.ui.notify(t('notify.joinNeedsTwo'), 'warn');
    return false;
  }
  for (const file of files) {
    if (await io.opening.refuseTooLarge(file)) {
      return false;
    }
  }
  const size = files.reduce((sum, file) => sum + file.size, 0);
  const limit = getMaxFileSize();
  if (size > limit) {
    await io.ui.showMessage(
      t('dialog.tooLarge.title'),
      t('joinFiles.tooLarge', { size: Math.ceil(size / MIB), limit: Math.round(limit / MIB) }),
    );
    return false;
  }
  // The joined file takes about the memory of all of them, which one question covers.
  const largest = files.reduce((a, b) => (b.size > a.size ? b : a));
  return mayOpenCsv(io, { ...largest, size });
}

/** The tables in `files`, or null when the user stopped the reading. */
async function readAll({ ui }: FileIoCommands, files: readonly OpenedFile[]): Promise<JoinSource[] | null> {
  const sources: JoinSource[] = [];
  for (const file of files) {
    const doc = (await readCsvFile(ui, file))?.doc;
    if (!doc) {
      return null;
    }
    sources.push(await runInSlices(joinSource(file.name, doc)));
  }
  return sources;
}

/** Asks for the files, shows what joining them does, and opens the joined table. Resolves true when it was opened. */
export async function joinCsvFiles(io: FileIoCommands, ui: CsvTableDialogsPort): Promise<boolean> {
  const files = (await pickToOpen(io.dom, io.ui, CSV_FILE_TYPES)).sort(byName);
  if (files.length === 0 || !(await mayJoin(io, files))) {
    return false;
  }
  const sources = await readAll(io, files);
  const choice =
    sources && (await ui.confirmFileJoin({ outline: (headerRow) => outlineJoin(sources, headerRow) }));
  if (!sources || !choice) {
    return false;
  }
  const { headerRow } = choice;
  const { rows } = outlineJoin(sources, headerRow);
  const isLarge = files.reduce((sum, file) => sum + file.size, 0) > LARGE_OPEN_BYTES;
  const label = t('loading.joinFiles');
  let isStopped = false;
  const onCancel = (): void => {
    isStopped = true;
  };
  const made = await withBusyIfLarge(isLarge, io.ui, label, () =>
    runInSlices(
      stoppable(joinFiles(sources, headerRow), () => isStopped),
      isLarge ? (done) => showProgress(io.ui, label, done, 1, { onCancel }) : undefined,
    ),
  );
  if (!made) {
    if (!isStopped) {
      io.ui.notify(t('notify.csvNotJoined'), 'error');
    }
    return false;
  }
  const doc = LosslessDocument.fromTable(made.bytes, made.table);
  doc.markUnsaved();
  const name = `${t('joinFiles.name')}${doc.delimiter === '\t' ? TSV_EXTENSION : CSV_EXTENSION}`;
  // What is typed in the tab in front is taken first, as when a file is opened.
  io.gridActions()?.commitTyping();
  await io.opening.autoFitOnOpen(io.state.addTab(name, doc, null));
  io.ui.notify(t('notify.csvJoined', { n: number(files.length), rows: number(rows) }), 'info');
  return true;
}
