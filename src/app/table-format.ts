// SPDX-License-Identifier: MIT
/**
 * The table format of a CSV-kind tab: what its file is called in the
 * interface, and which type the browser's Save dialog offers for it.
 */
import { isCsv } from '../core/editor-document';
import type { Tab } from './state';

/** A file format that holds one plain table. */
export type TableFormat = 'csv' | 'tsv';

const MIME_TYPES: Record<TableFormat, string> = {
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
};

/** The table format of `tab`'s file, or null when the tab holds a workbook. */
export function tableFormatOf(tab: Tab): TableFormat | null {
  if (!isCsv(tab.doc)) {
    return null;
  }
  return tab.doc.delimiter === '\t' ? 'tsv' : 'csv';
}

/** The media type of `tab`'s file, for a download or an upload; undefined when the tab holds a workbook. */
export function tableMimeType(tab: Tab): string | undefined {
  const format = tableFormatOf(tab);
  return format === null ? undefined : MIME_TYPES[format];
}
