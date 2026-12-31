// SPDX-License-Identifier: MIT
/**
 * Reading a CSV or TSV file into a document. The browser has its turn in
 * between, so that a large file does not hold the page, and the busy
 * indicator shows how far the file is read and lets the user stop it.
 */
import type { EncodingDetection } from '../../../core/csv/encoding';
import { initCsvEngine } from '../../../core/csv/engine';
import { LosslessDocument } from '../../../core/csv/lossless-document';
import { readTable } from '../../../core/csv/read-table';
import { runInSlices, stoppable } from '../../../core/paced-work';
import type { OpenedFile } from '../../file-access';
import { t } from '../../i18n';
import type { NotifyPort } from '../../ports/ui-port';
import { LARGE_OPEN_BYTES, showProgress, withBusyIfLarge } from '../shared';

/** The files a command that works on CSV files offers to pick. */
export const CSV_FILE_TYPES = '.csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain';

/** The document in `file`, and how sure its encoding is, or null when the user stopped the reading. */
export function readCsvFile(
  ui: NotifyPort,
  file: OpenedFile,
): Promise<{ doc: LosslessDocument; detection: EncodingDetection } | null> {
  const isLarge = file.size > LARGE_OPEN_BYTES;
  const label = t('loading.opening', { name: file.name });
  let isStopped = false;
  const stop = (): void => {
    isStopped = true;
  };
  return withBusyIfLarge(isLarge, ui, label, async () => {
    // The embedded WASM engine initializes in the background at startup;
    // parsing waits for it here (idempotent, usually already resolved) so
    // the first open still uses the fast engine.
    await initCsvEngine();
    const table = await runInSlices(
      stoppable(readTable(file.bytes), () => isStopped),
      isLarge ? (done) => showProgress(ui, label, done, 1, { onCancel: stop }) : undefined,
    );
    if (table === null) {
      ui.notify(t('notify.openCancelled', { name: file.name }), 'info');
      return null;
    }
    return { doc: LosslessDocument.fromTable(file.bytes, table), detection: table.detection };
  });
}
