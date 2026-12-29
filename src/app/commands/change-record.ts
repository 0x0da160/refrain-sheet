// SPDX-License-Identifier: MIT
/**
 * Save and Make Change Record… in the edited-cells list
 * (knowledge/formats/csv-change-record.md, decision 3): ask for the note and
 * whether the values go in, save the file as File > Save does, and offer
 * the change record of that save, one HTML file a checker opens in any
 * browser (`src/core/csv/change-record-html.ts`).
 *
 * The record is made only with its save. The "before" hash is of the bytes
 * as opened or last saved, read before the save; the "after" hash is of the
 * bytes the save wrote, read back from the new baseline, and so are the
 * values after. Nothing is saved when the record could not be made: when
 * the browser cannot hash, or the record would be over its size limit. The
 * record is written from its own click, since the save picker needs one.
 */
import { APP_VERSION } from '../../core/app-identity';
import { isCsv } from '../../core/editor-document';
import {
  CHANGE_RECORD_MAX_BYTES,
  CHANGE_RECORD_MAX_CHANGES,
  changeRecordChanges,
  changeRecordFileName,
  describeCsvFile,
  localTimestamp,
  tooManyChangesForRecord,
  withSavedValues,
  type ChangeRecord,
  type ChangeRecordFile,
} from '../../core/csv/change-record';
import { buildChangeRecordHtml } from '../../core/csv/change-record-html';
import { loggedSteps } from '../csv-step-log';
import { saveBytesAs } from '../file-access';
import { getLocale, t } from '../i18n';
import type { Tab } from '../state';
import type { UiPort } from '../ports/ui-port';
import { stepTitle } from './csv/steps';

/** What making a record needs from the command layer. */
export interface ChangeRecordDeps {
  ui: UiPort;
  dom: Document;
  /** Save `tab` as File > Save does; true when the file was saved. */
  save: (tab: Tab) => Promise<boolean>;
}

/** Room for the "after" file's numbers, which the size check before the save does not know yet. */
const SIZE_MARGIN = 4096;

function encodePage(record: ChangeRecord, stepLines: readonly string[]): Promise<Uint8Array> {
  return buildChangeRecordHtml(record, { lang: getLocale(), t, stepLines }).then((html) =>
    new TextEncoder().encode(html),
  );
}

/**
 * Write the record to a file of its own. Resolves with the line the dialog
 * shows afterwards (saved, downloading, or why it could not be written), or
 * null when the save picker was cancelled. Call it straight from the click.
 */
async function writeChangeRecord(dom: Document, name: string, bytes: Uint8Array): Promise<string | null> {
  try {
    const outcome = await saveBytesAs(dom, name, bytes, 'html');
    return outcome.mode === 'overwrite'
      ? t('changeRecord.written', { name })
      : t('changeRecord.writtenDownload', { name: outcome.downloadName ?? name });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    return t('notify.saveFailed', { name, error: err instanceof Error ? err.message : String(err) });
  }
}

/** The file before, or null (with a message) when this browser cannot hash. */
async function describeBefore(deps: ChangeRecordDeps, tab: Tab): Promise<ChangeRecordFile | null> {
  if (!isCsv(tab.doc)) {
    return null;
  }
  try {
    return await describeCsvFile(tab.doc);
  } catch {
    deps.ui.notify(t('changeRecord.needsWebCrypto'), 'error');
    return null;
  }
}

/** Save and Make Change Record… for `tab`, an edited CSV file that has been saved before. */
export async function makeChangeRecord(deps: ChangeRecordDeps, tab: Tab): Promise<void> {
  const doc = tab.doc;
  if (!isCsv(doc) || tab.neverSaved || !doc.isDirty) {
    return;
  }
  if (doc.restoredRowCount > 0) {
    deps.ui.notify(t('csvChanges.recordRestoredRows'), 'warn');
    return;
  }
  if (tooManyChangesForRecord(doc)) {
    deps.ui.notify(
      t('csvChanges.recordTooMany', { n: CHANGE_RECORD_MAX_CHANGES.toLocaleString('en-US') }),
      'warn',
    );
    return;
  }
  const options = await deps.ui.askChangeRecord(tab.name);
  if (!options || tab.doc !== doc || !doc.isDirty) {
    return;
  }
  const before = await describeBefore(deps, tab);
  if (!before) {
    return;
  }
  const changes = changeRecordChanges(doc, options);
  const logged = loggedSteps(tab);
  const made = new Date();
  const draft: ChangeRecord = {
    file: tab.name,
    made: localTimestamp(made.getTime(), -made.getTimezoneOffset()),
    app: APP_VERSION,
    before,
    after: before,
    values: options.values,
    ...changes,
    steps: logged.map(({ step }) => ({ tool: step.tool })),
    check: deps.ui.importCheckSummary(tab),
    note: options.note,
  };
  const stepLines = logged.map(({ step }) => stepTitle(step));
  // Checked before the save: once saved, the changes cannot be listed again.
  if ((await encodePage(draft, stepLines)).length > CHANGE_RECORD_MAX_BYTES - SIZE_MARGIN) {
    deps.ui.notify(t('changeRecord.tooLarge'), 'warn');
    return;
  }
  if (!(await deps.save(tab)) || !isCsv(tab.doc)) {
    return;
  }
  const saved = tab.doc;
  const record: ChangeRecord = {
    ...draft,
    after: await describeCsvFile(saved),
    cells: withSavedValues(draft.cells, saved),
  };
  const bytes = await encodePage(record, stepLines);
  const name = changeRecordFileName(tab.name);
  await deps.ui.offerChangeRecord(tab.name, name, () => writeChangeRecord(deps.dom, name, bytes));
}
