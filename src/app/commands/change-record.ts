// SPDX-License-Identifier: MIT
/**
 * Save and Make Change Record… in the edited-cells list
 * (knowledge/formats/csv-change-record.md, decision 3): ask for the note and
 * whether the values go in, save the file as File > Save does, and offer
 * the change record of that save, one HTML file a checker opens in any
 * browser (`src/core/csv/change-record-html.ts`).
 *
 * The record is made only with its save, and of what that save wrote, which
 * the save hands over: the tab may have been edited, or saved again, since.
 * The page says what each hash was worked out from, since a file that could
 * not be read again, or a download, may hold something else. Nothing is
 * saved when the record could not be made: when the browser cannot hash, or
 * the record would be over its size limit. The record is written from its
 * own click, since the save picker needs one.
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
  type ChangeRecordCheck,
  type ChangeRecordFile,
  type ChangeRecordOptions,
} from '../../core/csv/change-record';
import { buildChangeRecordHtml, type ChangeRecordSources } from '../../core/csv/change-record-html';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import type { CsvStep } from '../../core/csv/steps';
import { loggedSteps } from '../csv-step-log';
import { getLocale, t } from '../i18n';
import type { Tab } from '../state';
import type { UiPort } from '../ports/ui-port';
import { stepTitle } from './csv/steps';
import { betweenSaves } from './one-save';
import type { SavedTo } from './save-result';
import type { EncodedTable, OnTableSaved } from './table-encoding';
import { writeCopy, type WriteDeps } from './write-file';

/** What making a record needs from the command layer. */
export interface ChangeRecordDeps {
  ui: UiPort;
  dom: Document;
  /** Save `tab` as File > Save does. `onSaved` is told what was written, and where, if anything was. */
  save: (tab: Tab, onSaved: OnTableSaved) => Promise<unknown>;
}

/** Room for the "after" file's numbers, which the size check before the save does not know yet. */
const SIZE_MARGIN = 4096;

/** What was done to a file besides changing its cells by hand, as its record says it. */
interface Work {
  steps: CsvStep[];
  check: ChangeRecordCheck | null;
}

/** A save a record is made of. */
interface RecordedSave {
  /** The name of the file it wrote, which the user may have chosen just then. */
  name: string;
  table: EncodedTable;
  sources: ChangeRecordSources;
}

function workOn({ ui }: ChangeRecordDeps, tab: Tab): Work {
  return { steps: loggedSteps(tab).map(({ step }) => step), check: ui.importCheckSummary(tab) };
}

/** The record of the changes in `table`, made now. */
function recordOf(
  file: string,
  table: LosslessDocument,
  files: Pick<ChangeRecord, 'before' | 'after'>,
  { steps, check }: Work,
  options: ChangeRecordOptions,
): ChangeRecord {
  const made = new Date();
  return {
    file,
    made: localTimestamp(made.getTime(), -made.getTimezoneOffset()),
    app: APP_VERSION,
    ...files,
    values: options.values,
    ...changeRecordChanges(table, options),
    steps: steps.map(({ tool }) => ({ tool })),
    check,
    note: options.note,
  };
}

async function encodePage(
  record: ChangeRecord,
  { steps }: Work,
  sources: ChangeRecordSources,
): Promise<Uint8Array> {
  const text = { lang: getLocale(), t, stepLines: steps.map(stepTitle), sources };
  return new TextEncoder().encode(await buildChangeRecordHtml(record, text));
}

/**
 * Write the record to a file of its own. Resolves with the line the dialog
 * shows afterwards (saved, or downloading), or null when nothing was written.
 * Call it straight from the click.
 */
async function writeChangeRecord(deps: WriteDeps, name: string, bytes: Uint8Array): Promise<string | null> {
  const written = await writeCopy(deps, { name, bytes, of: 'extra' }, 'html');
  if (!written) {
    return null;
  }
  const key = written.mode === 'overwrite' ? 'changeRecord.written' : 'changeRecord.writtenDownload';
  return t(key, { name: written.name });
}

/**
 * The table of `tab` when its changes can go in a record; null when not, which
 * the user is told. A save under way is waited for: what it writes is no
 * change of the file any more, and no record can be made of it afterwards.
 */
async function recordableTable({ ui }: ChangeRecordDeps, tab: Tab): Promise<LosslessDocument | null> {
  await betweenSaves(ui, tab, async () => undefined);
  const { doc } = tab;
  if (!isCsv(doc) || tab.neverSaved || doc.isInNoFile) {
    return null;
  }
  if (!doc.hasEdits) {
    ui.notify(t('changeRecord.nothingLeft', { name: tab.name }), 'info');
    return null;
  }
  if (doc.restoredRowCount > 0) {
    ui.notify(t('csvChanges.recordRestoredRows'), 'warn');
    return null;
  }
  if (doc.columns !== null) {
    ui.notify(t('csvChanges.recordColumns'), 'warn');
    return null;
  }
  if (tooManyChangesForRecord(doc)) {
    ui.notify(
      t('csvChanges.recordTooMany', { n: CHANGE_RECORD_MAX_CHANGES.toLocaleString('en-US') }),
      'warn',
    );
    return null;
  }
  return doc;
}

/**
 * Whether this browser can make the record of `doc`, and keep it in its size;
 * the user is told when not. Found out before the save, since the changes
 * cannot be listed once they are saved.
 */
async function canMakeRecord(
  deps: ChangeRecordDeps,
  tab: Tab,
  doc: LosslessDocument,
  options: ChangeRecordOptions,
): Promise<boolean> {
  let before: ChangeRecordFile;
  try {
    before = await describeCsvFile(doc);
  } catch {
    deps.ui.notify(t('changeRecord.needsWebCrypto'), 'error');
    return false;
  }
  const work = workOn(deps, tab);
  const draft = recordOf(tab.name, doc, { before, after: before }, work, options);
  const page = await encodePage(draft, work, { before: 'opened', after: 'unchecked' });
  if (page.length > CHANGE_RECORD_MAX_BYTES - SIZE_MARGIN) {
    deps.ui.notify(t('changeRecord.tooLarge'), 'warn');
    return false;
  }
  return true;
}

/** What is known of the file that was written to `to`. */
function sourceAfter(to: SavedTo): ChangeRecordSources['after'] {
  return to.mode === 'download' ? 'downloaded' : to.isChecked ? 'checked' : 'unchecked';
}

/** Save `tab`; null when nothing was written. */
async function saveForRecord(deps: ChangeRecordDeps, tab: Tab): Promise<RecordedSave | null> {
  const saves: RecordedSave[] = [];
  await deps.save(tab, (to, table) => {
    // Read here, where the tab does not go on with this save yet: the one before may have been a download.
    const before = tab.isUnconfirmed ? 'downloaded' : 'opened';
    const name = to.mode === 'drive' ? to.file.name : to.name;
    saves.push({ name, table, sources: { before, after: sourceAfter(to) } });
  });
  return saves[0] ?? null;
}

/** The table a save wrote, as its file has it. The tab holds it, unless it was edited or saved again since. */
async function savedTable(tab: Tab, { bytes, reread }: EncodedTable): Promise<LosslessDocument> {
  const { doc } = tab;
  return isCsv(doc) && doc.bytes === bytes && !doc.hasEdits ? doc : (await reread())(null).doc;
}

/** Save and Make Change Record… for `tab`, an edited CSV file that has been saved before. */
export async function makeChangeRecord(deps: ChangeRecordDeps, tab: Tab): Promise<void> {
  const options = (await recordableTable(deps, tab)) && (await deps.ui.askChangeRecord(tab.name));
  // Asked for again: the changes may have been saved while the question was open.
  const doc = options && (await recordableTable(deps, tab));
  if (!options || !doc || !(await canMakeRecord(deps, tab, doc, options))) {
    return;
  }
  // Nothing is awaited between this and the save, so that what the check found holds for what is saved.
  const work = workOn(deps, tab);
  const saved = await saveForRecord(deps, tab);
  if (!saved) {
    return;
  }
  const { written } = saved.table;
  if (!written.hasEdits) {
    // They were undone, or saved, while the record was made ready.
    deps.ui.notify(t('changeRecord.nothingLeft', { name: tab.name }), 'info');
    return;
  }
  const now = await savedTable(tab, saved.table);
  const files = { before: await describeCsvFile(written), after: await describeCsvFile(now) };
  const record = recordOf(saved.name, written, files, work, options);
  const page = { ...record, cells: withSavedValues(record.cells, now) };
  const bytes = await encodePage(page, work, saved.sources);
  const name = changeRecordFileName(saved.name);
  await deps.ui.offerChangeRecord(saved.name, name, saved.sources.after, () =>
    writeChangeRecord(deps, name, bytes),
  );
}
