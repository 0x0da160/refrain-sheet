// SPDX-License-Identifier: MIT
/**
 * The table format of a CSV-kind tab: what its file is called in the
 * interface, and which type the browser's Save dialog offers for it. And
 * which files, text files among them, can be written in another encoding.
 */
import type { DelimiterId } from '../core/csv/byte-csv-parser';
import { isCsv } from '../core/editor-document';
import { isJsonlName } from '../core/interchange/open-kind';
import { textFileSource } from '../core/interchange/text-file';
import { t } from './i18n';
import type { Tab } from './state';

const DELIMITER_NAMES: Record<DelimiterId, string> = { ',': 'comma', ';': 'semicolon', '\t': 'tab' };

/** What separates the cells of a file, by its name: a comma, a semicolon or a tab. */
export const delimiterName = (delimiter: DelimiterId): string =>
  t(`status.delimiter.${DELIMITER_NAMES[delimiter]}`);

/** A file format that holds one plain table. */
export type TableFormat = 'csv' | 'tsv' | 'jsonl' | 'json';

const MIME_TYPES: Record<TableFormat, string> = {
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  jsonl: 'application/jsonl',
  json: 'application/json',
};

/**
 * The table format of `tab`'s file, or null when the tab holds a workbook. A
 * new JSON Lines file is an ordinary table until its first save writes the
 * lines, so there its name says it.
 */
export function tableFormatOf(tab: Tab): TableFormat | null {
  if (!isCsv(tab.doc)) {
    return null;
  }
  if (tab.doc.jsonl !== null) {
    return tab.doc.jsonl.format;
  }
  if (tab.neverSaved && isJsonlName(tab.name)) {
    return 'jsonl';
  }
  return tab.doc.delimiter === '\t' ? 'tsv' : 'csv';
}

/** Whether a format holds JSON records, which a save writes back into, and so has no delimiter or quoting. */
export function isJsonFormat(format: TableFormat | null): boolean {
  return format === 'jsonl' || format === 'json';
}

/**
 * Whether File > Save with Options… has an encoding and line endings to offer
 * for `tab`: a CSV or TSV file, or a text file that Save writes back into. A
 * table of JSON records and a spreadsheet file are always written one way.
 */
export function hasSaveOptions(tab: Tab): boolean {
  const format = tableFormatOf(tab);
  return tab.textFile === null
    ? format === 'csv' || format === 'tsv'
    : textFileSource(tab.doc, tab.textFile) !== null;
}

/** The media type of `tab`'s file, for a download or an upload; undefined when the tab holds a workbook. */
export function tableMimeType(tab: Tab): string | undefined {
  const format = tableFormatOf(tab);
  return format === null ? undefined : MIME_TYPES[format];
}
