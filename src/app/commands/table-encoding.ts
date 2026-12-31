// SPDX-License-Identifier: MIT
/**
 * The bytes a CSV-kind tab (CSV, TSV or JSON Lines) saves as, with what the
 * user is asked before anything is written. Saving to a file and uploading
 * to Google Drive both go through here, and so give the same bytes.
 */
import { LosslessDocument } from '../../core/csv/lossless-document';
import { readSaved, type TableAfterSave } from '../../core/csv/saved-document';
import {
  serializeDocument,
  ReadBackError,
  type NcrCellReport,
  type SaveOptions,
  type Serialized,
  type SerializeResult,
} from '../../core/csv/serializer';
import { buildJsonlExport } from '../../core/interchange/jsonl-export';
import { runInSlices } from '../../core/paced-work';
import { t } from '../i18n';
import type { Tab } from '../state';
import { tableFormatOf, tableMimeType } from '../table-format';
import type { FileDialogsPort, NotifyPort } from '../ports/ui-port';
import type { SavedTo } from './save-result';
import { csvRows } from './tab-as-sheet';

/** What a save of a CSV-kind tab writes. */
export interface EncodedTable {
  bytes: Uint8Array;
  mimeType: string | undefined;
  /** Cells written with numeric character references. */
  ncrReports: NcrCellReport[];
  /** What is written: the document as it was when the save began. */
  written: LosslessDocument;
  /** Reads the written file again, for the tab to go on with. The browser has its turn in between. */
  reread: () => Promise<TableAfterSave>;
}

/** Told what a save of a CSV-kind tab wrote, and where, before the tab goes on with it. */
export type OnTableSaved = (to: SavedTo, table: EncodedTable) => void;

/**
 * The file a CSV-kind document saves as, after asking about the characters
 * its encoding cannot hold and about the values of a JSONL file that become
 * text. Null when the user declined, or when the file cannot be written,
 * which is announced. Only asking makes it a promise, so the Save dialog of
 * a new file still opens inside the user's click.
 */
export function encodeTable(
  ui: NotifyPort & FileDialogsPort,
  tab: Tab,
  doc: LosslessDocument,
  options: SaveOptions,
): EncodedTable | null | Promise<EncodedTable | null> {
  const mimeType = tableMimeType(tab);
  // The tab can be edited until its file is written, which `written` is not.
  const written = doc.copy();
  if (tableFormatOf(tab) === 'jsonl' && doc.jsonl === null) {
    return encodeNewJsonl(ui, tab, written, mimeType);
  }
  const result = serializeTable(ui, tab, written, options, false);
  if (result === null) {
    return null;
  }
  const encoding = options.encoding === 'keep' ? doc.encoding : options.encoding;
  const encoded = (made: Serialized): EncodedTable => ({
    bytes: made.bytes,
    mimeType,
    ncrReports: made.ncrReplacements,
    written,
    reread: () => runInSlices(readSaved(written, made, options)),
  });
  if (result.ok) {
    const file = encoded(result);
    const typeChanges = written.listJsonlTypeChanges();
    return typeChanges.length === 0
      ? file
      : ui.confirmJsonlTypeChange(typeChanges).then((proceed) => (proceed ? file : null));
  }
  return ui.confirmUnrepresentable(t(`encoding.${encoding}`), result.unrepresentable).then((proceed) => {
    const replaced = proceed ? serializeTable(ui, tab, written, options, true) : null;
    if (replaced !== null && !replaced.ok) {
      ui.notify(t('notify.saveFailedUnrepresentable', { name: tab.name }), 'error');
      return null;
    }
    return replaced && encoded(replaced);
  });
}

/**
 * The first file of a tab from File > New JSONL, whose table has been plain
 * text until now. A file without a line would lose the keys typed so far,
 * so none is written.
 */
function encodeNewJsonl(
  ui: NotifyPort,
  tab: Tab,
  doc: LosslessDocument,
  mimeType: string | undefined,
): EncodedTable | null {
  const { bytes, keys } = buildJsonlExport(csvRows(doc));
  if (bytes.length === 0) {
    ui.notify(t('notify.jsonlNoRows', { name: tab.name }), 'warn');
    return null;
  }
  const reread = async (): Promise<TableAfterSave> => {
    const read = LosslessDocument.fromRecords(bytes, 'jsonl', keys);
    if (!read.ok) {
      throw new Error(`the new JSONL file does not read back (${read.problem.kind})`);
    }
    return () => ({ doc: read.doc.copy(), goesOn: false });
  };
  return { bytes, mimeType, ncrReports: [], written: doc, reread };
}

/**
 * `serializeDocument`, or null after telling the user when a save with
 * deleted rows would not read back as the rows that remain (the safety
 * net behind `checkRowDeletion`): nothing is written then.
 */
export function serializeTable(
  ui: NotifyPort,
  tab: Tab,
  doc: LosslessDocument,
  options: SaveOptions,
  allowNcr: boolean,
): SerializeResult | null {
  try {
    return serializeDocument(doc, options, allowNcr);
  } catch (error) {
    if (error instanceof ReadBackError) {
      ui.notify(t('notify.saveFailedReadBack', { name: tab.name }), 'error');
      return null;
    }
    throw error;
  }
}
