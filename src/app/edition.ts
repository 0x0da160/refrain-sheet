// SPDX-License-Identifier: MIT
/**
 * Which edition of the app this is. The regular edition has every feature.
 * The CSV-only minimal edition (`npm run build:minimal` → `dist-minimal/`)
 * keeps only what editing a CSV file needs: open, edit, find, sort, filter
 * and save. RSF workbooks, formulas, formatting, objects, SQL, comparison,
 * Google Drive and the other workbook features are left out. Saving a CSV
 * goes through the same code in both editions, so the saved bytes are the
 * same (tests/app/edition.test.ts, scripts/ui-check/minimal.mjs).
 *
 * The edition is fixed at build time by `__MINIMAL_BUILD__` (vite.config.ts);
 * dev and Vitest build the regular edition, and tests switch with
 * {@link setMinimalEditionForTests}.
 */
import type { CommandId } from './commands/catalog';

/** `true` only in `vite build --mode minimal`, injected by vite.config.ts. */
declare const __MINIMAL_BUILD__: boolean;

let minimal = __MINIMAL_BUILD__;

/** True in the CSV-only minimal edition. */
export function isMinimalEdition(): boolean {
  return minimal;
}

/** Switch editions in a test. */
export function setMinimalEditionForTests(on: boolean): void {
  minimal = on;
}

/** Whole command groups the minimal edition leaves out. */
const LEFT_OUT_GROUPS = [
  'convert.',
  'cursors.',
  'data.',
  'drive.',
  'format.',
  'insert.',
  'lines.',
  'markdown.',
  'object.',
  'source.',
  'worksheet.',
];

/** Single commands the minimal edition leaves out: each needs a workbook or is not about a CSV. */
const LEFT_OUT = new Set<CommandId>([
  'file.new',
  'file.newJsonl',
  'file.newMarkdown',
  'file.newJson',
  'file.newYaml',
  'file.newText',
  'file.importJsonTable',
  'file.joinCsv',
  'file.splitCsv',
  'file.reopenAs',
  'file.check',
  'file.openAndCheck',
  'file.compareSaved',
  'file.print',
  'file.setPrintArea',
  'file.clearPrintArea',
  'edit.copyScreenshot',
  'edit.copyAsMarkdown',
  'edit.copyAsMarkdownNoHeader',
  'edit.copyAsBacklog',
  'edit.copyAsBacklogHeaderRow',
  'edit.copyAsBacklogHeaderCol',
  'edit.pasteFormats',
  'edit.moveRange',
  'search.goToLine',
  'edit.insertCopiedCells',
  'edit.insertCopiedRows',
  'edit.insertCopiedCols',
  'sheet.convert',
  'sheet.hideRows',
  'sheet.hideCols',
  'sheet.showRows',
  'sheet.showCols',
  'sheet.showAllHidden',
  'sheet.groupRows',
  'sheet.ungroupRows',
  'sheet.groupCols',
  'sheet.ungroupCols',
  'sheet.toggleGroup',
  'sheet.foldGroups',
  'sheet.openGroups',
  'sheet.groupButtonsAbove',
  'sheet.groupButtonsLeft',
  'sheet.recalculate',
  'sheet.timezone',
  'sheet.displayLanguage',
  'sheet.versionHistory',
  'sheet.clearVersionHistory',
  'sheet.exportCsv',
  'sheet.exportTsv',
  'sheet.exportJsonl',
  'sheet.exportXlsx',
  'sheet.exportJson',
  'sheet.exportSheet',
  'view.commentsPanel',
  'view.invisibles',
  'view.preview',
  'view.sheetTabsVertical',
  'view.typeColors',
  'help.formula',
  // The guide walks through formulas and text documents, which this edition has not.
  'help.gettingStarted',
  // Terms and How It Works explains RSF files, their settings and versions alongside CSV.
  'help.terms',
  // Mostly about what this edition has not; its build has no release notes to show.
  'help.releaseNotes',
  // About file.importJsonTable, which this edition has not.
  'help.jsonTable',
  // The samples but the CSV and TSV ones: each opens in a format this edition has not.
  'help.sampleSales',
  'help.sampleDiary',
  'help.sampleNotes',
  'help.sampleBooks',
  'help.sampleRecipe',
  'help.sampleNotice',
]);

/** Whether this edition has `id` at all. Menus, the toolbar and shortcuts leave out a command it lacks. */
export function isCommandAvailable(id: CommandId): boolean {
  return !minimal || !(LEFT_OUT.has(id) || LEFT_OUT_GROUPS.some((group) => id.startsWith(group)));
}
