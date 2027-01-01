// SPDX-License-Identifier: MIT
/**
 * Make Change Record… of a comparison (knowledge/formats/csv-change-record.md,
 * decision 11): what differs between two files, with the hash of each, as one
 * HTML file. It needs no edit in the app, so it also serves a file that was
 * changed in another program.
 *
 * The files are compared again for it, as they are then. A CSV file with
 * edits is saved first, when the user agrees: the hash is the file's, and the
 * list has to be about the same file.
 */
import { changesOfComparison, recordedColumn } from '../../../core/compare/record';
import {
  CHANGE_RECORD_MAX_BYTES,
  CHANGE_RECORD_MAX_CHANGES,
  canHash,
  changeRecordFileName,
  csvFileFacts,
  sha256Hex,
  type ChangeRecord,
  type ChangeRecordFile,
  type ChangeRecordOptions,
} from '../../../core/csv/change-record';
import type { ChangeRecordSource } from '../../../core/csv/change-record-html';
import { isCsv } from '../../../core/editor-document';
import { sliceTimer } from '../../../core/scheduler';
import { t } from '../../i18n';
import { joinNames } from '../../list-text';
import type { UiPort } from '../../ports/ui-port';
import type { Tab } from '../../state';
import { comparedDocument, comparedName, type ComparedFile, type Comparison } from '../../state/comparisons';
import { encodePage, madeNow, writeChangeRecord } from '../change-record';
import { comparedSheet, type ComparedTable } from './content';
import { ComparisonRun, type ComparedTables, type CompareRequest } from './run';
import { findingLines, matchingTexts, sentences, verdictOf } from './wording';

export interface ComparisonRecordDeps {
  ui: UiPort;
  dom: Document;
  /** Save a file as File > Save does. */
  save: (tab: Tab) => Promise<unknown>;
}

/** The open CSV files that do not hold yet what their tabs show. */
const unsavedTabs = ({ left, right }: Comparison): Tab[] =>
  [left.tab, right.tab].filter(
    (tab): tab is Tab =>
      tab !== null && isCsv(tab.doc) && (tab.neverSaved || tab.doc.isDirty || tab.doc.isInNoFile),
  );

/** Save what is not saved yet. Resolves false when the user would not, or a file was not written. */
async function saveFirst({ ui, save }: ComparisonRecordDeps, comparison: Comparison): Promise<boolean> {
  const unsaved = unsavedTabs(comparison);
  if (unsaved.length === 0) return true;
  const agreed = await ui.confirm(
    t('changeRecord.saveFirst.title'),
    t('changeRecord.saveFirst.message', { names: joinNames(unsaved.map(({ name }) => name)) }),
    t('changeRecord.saveFirst.save'),
    t('changeRecord.dialog.cancel'),
  );
  if (!agreed) return false;
  for (const tab of unsaved) await save(tab);
  return unsavedTabs(comparison).length === 0;
}

/** What is known of one of the files. The one of a workbook that is open in a tab is not looked at. */
async function describe(
  file: ComparedFile,
  { rows, cutFrom }: ComparedTable,
): Promise<{ facts: ChangeRecordFile; source: ChangeRecordSource }> {
  const [doc, name] = [comparedDocument(file), comparedName(file)];
  const source = file.tab ? (file.tab.isUnconfirmed ? 'downloaded' : 'opened') : 'read';
  if (isCsv(doc)) {
    return { facts: { ...csvFileFacts(doc, name), sha256: await sha256Hex(doc.bytes) }, source };
  }
  const bytes = file.loaded?.file.bytes ?? null;
  const facts: ChangeRecordFile = {
    name,
    ...(comparedSheet(file) ? { sheet: comparedSheet(file)!.name } : {}),
    sha256: bytes && (await sha256Hex(bytes)),
    bytes: bytes && bytes.length,
    ...{ encoding: null, bom: null, lineEndings: null },
    rows: cutFrom ?? rows.length,
  };
  return { facts, source: bytes ? 'read' : 'open' };
}

/** The page of the record; of very much that differs it lists as many as its size lets in. */
async function pageOf(
  record: Omit<ChangeRecord, keyof ReturnType<typeof changesOfComparison>>,
  result: ComparedTables,
  sources: { before: ChangeRecordSource; after: ChangeRecordSource },
): Promise<Uint8Array> {
  const { text, limits } = verdictOf(result);
  const texts = {
    lead: sentences([text, ...limits, ...matchingTexts(result)]),
    summary: findingLines(result.findings),
    ...{ stepLines: [], sources },
  };
  for (let room = CHANGE_RECORD_MAX_CHANGES; ;) {
    const changes = changesOfComparison(result.table, result.findings, room);
    const bytes = await encodePage({ ...record, ...changes }, texts);
    const listed = changes.cells.length + changes.addedRows.length + changes.deletedRows.length;
    if (bytes.length <= CHANGE_RECORD_MAX_BYTES || listed === 0) return bytes;
    room = Math.floor(listed * 0.9 * (CHANGE_RECORD_MAX_BYTES / bytes.length));
  }
}

/** The record of `result`, a comparison of the two files as they are. */
async function recordPage(
  { ui }: ComparisonRecordDeps,
  { left, right }: Comparison,
  result: ComparedTables,
  { note, values }: ChangeRecordOptions,
): Promise<Uint8Array> {
  const { table, isInOrder } = result;
  const [before, after] = [await describe(left, result.left), await describe(right, result.right)];
  const record = {
    of: 'comparison' as const,
    ...madeNow(),
    ...{ before: before.facts, after: after.facts },
    matching: {
      by: isInOrder
        ? ('order' as const)
        : table.keys.length > 0
          ? ('columns' as const)
          : ('content' as const),
      columns: table.keys.map(recordedColumn),
      repeated: table.repeatedKeys,
    },
    leftOut: table.columns.filter((column) => column.skipped).map(recordedColumn),
    ...{ values, steps: [], note },
    check: right.tab ? ui.importCheckSummary(right.tab) : null,
  };
  return pageOf(record, result, { before: before.source, after: after.source });
}

/** Make Change Record… of two compared tables, compared as `request` says. */
export async function makeComparisonRecord(
  deps: ComparisonRecordDeps,
  comparison: Comparison,
  request: CompareRequest,
): Promise<void> {
  if (!canHash()) {
    deps.ui.notify(t('changeRecord.needsWebCrypto'), 'error');
    return;
  }
  if (!(await saveFirst(deps, comparison))) return;
  const names = { before: comparedName(comparison.left), after: comparedName(comparison.right) };
  const options = await deps.ui.askChangeRecord({ of: 'comparison', ...names });
  if (!options) return;
  // A comparison of its own: the one on screen has to see that its files were saved since.
  const copy: Comparison = { ...comparison, left: { ...comparison.left }, right: { ...comparison.right } };
  const result = await new ComparisonRun(copy).run({ ...request, as: 'table' }, sliceTimer());
  if (result.as !== 'table') return;
  const bytes = await recordPage(deps, copy, result, options);
  const name = changeRecordFileName(names.after);
  await deps.ui.offerChangeRecord(names.after, name, 'compared', () => writeChangeRecord(deps, name, bytes));
}
