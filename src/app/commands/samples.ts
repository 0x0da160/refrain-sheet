// SPDX-License-Identifier: MIT
/**
 * Help ▸ Open a Sample and the home screen's Try a sample: a small document
 * in each file format the app opens, in the display language. Each is built
 * from the locale text, so nothing is fetched. The two workbooks are written
 * as rows (`sample.budget.rows`: one line per row, a tab between cells), and
 * every other sample as the very text of its file (`sample.contacts.text`).
 */
import { t } from '../i18n';
import { displayShortcut, isMacPlatform } from '../shortcuts';

/** The samples there are, and the format each opens in. */
export const SAMPLE_FORMATS = {
  budget: 'rsf',
  sales: 'xlsx',
  contacts: 'csv',
  stock: 'tsv',
  weather: 'jsonl',
  notes: 'markdown',
  books: 'json',
  recipe: 'yaml',
  invitation: 'text',
} as const;

export type SampleKind = keyof typeof SAMPLE_FORMATS;

/** A workbook sample's rows, as the locale writes them. */
export function sampleRows(kind: SampleKind): string[][] {
  return t(`sample.${kind}.rows`)
    .split('\n')
    .map((line) => line.split('\t'));
}

/** The text of a sample's file, with the keys it mentions named for this platform. */
export function sampleText(kind: SampleKind): string {
  return t(`sample.${kind}.text`, { tick: displayShortcut('Ctrl+Enter', isMacPlatform()) });
}
