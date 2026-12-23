// SPDX-License-Identifier: MIT
/**
 * The table format of a CSV-kind tab: what its file is called in the
 * interface, and which type the browser's Save dialog offers for it.
 */
import { isCsv } from '../core/editor-document';
import { isJsonlName } from '../core/interchange/open-kind';
import type { Tab } from './state';

/** A file format that holds one plain table. */
export type TableFormat = 'csv' | 'tsv' | 'jsonl';

const MIME_TYPES: Record<TableFormat, string> = {
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  jsonl: 'application/jsonl',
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
  if (tab.doc.jsonl !== null || (tab.neverSaved && isJsonlName(tab.name))) {
    return 'jsonl';
  }
  return tab.doc.delimiter === '\t' ? 'tsv' : 'csv';
}

/** The media type of `tab`'s file, for a download or an upload; undefined when the tab holds a workbook. */
export function tableMimeType(tab: Tab): string | undefined {
  const format = tableFormatOf(tab);
  return format === null ? undefined : MIME_TYPES[format];
}
