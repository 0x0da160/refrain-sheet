// SPDX-License-Identifier: MIT
/**
 * Help ▸ Open a Sample and the home screen's Try a sample: one small document
 * for each kind of work the app is for (a spreadsheet, a CSV file, a text), in
 * the display language. Each is built from the locale text, so nothing is
 * fetched. The workbook is written as rows (`sample.sales.rows`: one line per
 * row, a tab between cells), and the others as the very text of their file
 * (`sample.regulars.text`).
 *
 * All of them are papers of one made-up café, and refer to each other: what
 * each regular always has is on the menu of the sales. Change a name, a number
 * or a date in one and look for it in the others.
 */
import { t } from '../i18n';
import { displayShortcut, isMacPlatform } from '../shortcuts';

/** The samples there are, and the format each opens in. */
export const SAMPLE_FORMATS = {
  sales: 'rsf',
  regulars: 'csv',
  notes: 'markdown',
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
