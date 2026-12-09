// SPDX-License-Identifier: MIT
/**
 * Help ▸ Open a Sample and the home screen's Try a sample: small documents
 * to try the app on, in the display language. The budget is a spreadsheet
 * with formulas (`sample.budget.rows`: one line per row, a tab between
 * cells); the notes are a Markdown document with a checklist and a table
 * (`sample.notes.text`). Both are built from the locale text, so nothing is
 * fetched.
 */
import { t } from '../i18n';
import { displayShortcut, isMacPlatform } from '../shortcuts';

/** The samples there are: a spreadsheet and a Markdown document. */
export type SampleKind = 'budget' | 'notes';

/** The budget's rows, as the locale writes them. */
export function sampleBudgetRows(): string[][] {
  return t('sample.budget.rows')
    .split('\n')
    .map((line) => line.split('\t'));
}

/** The notes' Markdown text, with the keys named for this platform. */
export function sampleNotesText(): string {
  return t('sample.notes.text', { tick: displayShortcut('Ctrl+Enter', isMacPlatform()) });
}
