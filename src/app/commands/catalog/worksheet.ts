// SPDX-License-Identifier: MIT
/**
 * Worksheet commands (`worksheet.*`) — the worksheets inside the active RSF
 * workbook, distinct from the application's document tabs (`tab.*`).
 * Worksheet commands need an RSF workbook: plain CSV is a single-sheet,
 * byte-preserving document, so they are disabled there (the UI explains that
 * instead of hiding them).
 */
import { workbookOf } from '../../../core/editor-document';
import type { RsfDocument } from '../../../core/rsf/document';
import type { Tab } from '../../state';
import { pickFiles } from '../../file-access';
import { t } from '../../i18n';
import { getMaxFileSize } from '../../settings';
import { hideActiveSheet, hideSheetBlocked, showHiddenSheets } from '../hidden';
import { shownBeside } from '../worksheets';
import { oncePerPress, type CommandContext, type CommandSpec } from './types';

/** What Add Sheet from CSV File… offers in the browser's file chooser. */
const CSV_FILE_TYPES = '.csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain';

function onWorkbook(
  run: (ctx: CommandContext, tab: Tab) => unknown,
  enabled: (doc: RsfDocument) => boolean = () => true,
): CommandSpec {
  return {
    enabled: ({ tab }) => {
      const doc = workbookOf(tab?.doc);
      return doc !== null && enabled(doc);
    },
    run: (ctx) => (ctx.tab ? run(ctx, ctx.tab) : undefined),
  };
}

const severalSheets = (doc: RsfDocument): boolean => doc.sheetCount > 1;
/** Another sheet of the strip to go to: hidden ones are passed over. */
const anotherShown = (doc: RsfDocument): boolean => doc.staysShown([doc.activeSheetId]);
const notFirst = (doc: RsfDocument): boolean => shownBeside(doc, -1) !== null;
const notLast = (doc: RsfDocument): boolean => shownBeside(doc, 1) !== null;

export const WORKSHEET_COMMANDS = {
  'worksheet.add': onWorkbook(async ({ commands, parts }, tab) => {
    // The Add Sheet dialog can hand over to Add Sheet from CSV File….
    if ((await parts.worksheets.addWorksheet(tab)) === 'csv') {
      await commands.run('worksheet.addFromCsv');
    }
  }),
  'worksheet.addFromCsv': oncePerPress(
    onWorkbook(async ({ dom, parts }, tab) => {
      const files = await pickFiles(dom, getMaxFileSize(), CSV_FILE_TYPES);
      await parts.fileIo.opening.addCsvSheets(tab, files);
    }),
  ),
  'worksheet.addCsv': onWorkbook(({ parts }, tab) => parts.worksheets.addCsvWorksheet(tab)),
  'worksheet.addPaper': onWorkbook(({ parts }, tab) => parts.worksheets.addPaperWorksheet(tab)),
  'worksheet.addMarkdown': onWorkbook(({ parts }, tab) => parts.worksheets.addMarkdownWorksheet(tab)),
  'worksheet.addJson': onWorkbook(({ parts }, tab) => parts.worksheets.addJsonWorksheet(tab)),
  'worksheet.addYaml': onWorkbook(({ parts }, tab) => parts.worksheets.addYamlWorksheet(tab)),
  'worksheet.addText': onWorkbook(({ parts }, tab) => parts.worksheets.addTextWorksheet(tab)),
  'worksheet.rename': onWorkbook(({ parts }, tab) => parts.worksheets.renameWorksheet(tab)),
  'worksheet.tabColor': onWorkbook(({ parts }, tab) => parts.worksheets.chooseTabColor(tab)),
  'worksheet.createFolder': onWorkbook(({ parts }, tab) => parts.folders.createFolder(tab)),
  'worksheet.newFolder': onWorkbook(({ parts }, tab) => parts.folders.newFolder(tab)),
  'worksheet.moveToFolder': onWorkbook(
    ({ parts }, tab) => parts.folders.moveSheetToFolder(tab),
    (doc) => doc.folders.length > 0,
  ),
  'worksheet.duplicate': onWorkbook(({ parts }, tab) => parts.worksheets.duplicateWorksheet(tab)),
  // A workbook always keeps at least one worksheet.
  'worksheet.delete': onWorkbook(({ parts }, tab) => parts.worksheets.deleteWorksheet(tab), severalSheets),
  'worksheet.moveLeft': onWorkbook(
    ({ parts }, tab) => parts.worksheets.moveActiveWorksheet(tab, 'worksheet.moveLeft'),
    notFirst,
  ),
  'worksheet.moveRight': onWorkbook(
    ({ parts }, tab) => parts.worksheets.moveActiveWorksheet(tab, 'worksheet.moveRight'),
    notLast,
  ),
  'worksheet.moveFirst': onWorkbook(
    ({ parts }, tab) => parts.worksheets.moveActiveWorksheet(tab, 'worksheet.moveFirst'),
    notFirst,
  ),
  'worksheet.moveLast': onWorkbook(
    ({ parts }, tab) => parts.worksheets.moveActiveWorksheet(tab, 'worksheet.moveLast'),
    notLast,
  ),
  'worksheet.next': onWorkbook(({ parts }, tab) => parts.worksheets.cycleWorksheet(tab, 1), anotherShown),
  'worksheet.prev': onWorkbook(({ parts }, tab) => parts.worksheets.cycleWorksheet(tab, -1), anotherShown),
  'worksheet.hide': {
    ...onWorkbook(
      ({ state, ui }, tab) => hideActiveSheet(state, ui, tab),
      (doc) => hideSheetBlocked(doc) === null,
    ),
    disabledReason: ({ tab }) => {
      const doc = workbookOf(tab?.doc);
      return doc && hideSheetBlocked(doc);
    },
  },
  'worksheet.showHidden': {
    ...onWorkbook(
      ({ state, ui }, tab) => showHiddenSheets(state, ui, tab),
      (doc) => doc.sheets.some((sheet) => sheet.hidden),
    ),
    disabledReason: ({ tab }) => (workbookOf(tab?.doc) ? t('menu.sheet.showHiddenSheetsTooltip') : null),
  },
  'worksheet.toggleLock': onWorkbook(({ state }, tab) => {
    const doc = workbookOf(tab.doc);
    if (doc) {
      state.setSheetLocked(tab, doc.activeSheetId, !doc.activeSheet.locked);
    }
  }),
} satisfies Record<string, CommandSpec>;
