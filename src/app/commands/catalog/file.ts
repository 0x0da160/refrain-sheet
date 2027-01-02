// SPDX-License-Identifier: MIT
/** File and Google Drive commands (`file.*`, `drive.*`). */
import { getRecentFilesKept } from '../../prefs/recent-files';
import { hasTable, isCsv, isDelimitedFile } from '../../../core/editor-document';
import { KEEP_SAVE_OPTIONS } from '../../../core/csv/serializer';
import { makeChangeRecord, type ChangeRecordDeps } from '../change-record';
import { exportChangeList } from '../csv/change-export';
import { joinCsvFiles } from '../csv/join-files';
import { importJsonTables } from '../json-table';
import { splitCsvFile } from '../csv/split-file';
import { askAfterSave, hasNothingNewToSave } from '../one-save';
import { canEncrypt } from '../rsf-io';
import { fileSystemAccessAvailable } from '../../file-access';
import { printAreaToText } from '../../../core/workbook/print-area';
import { t } from '../../i18n';
import { hasSaveOptions, isJsonFormat, tableFormatOf } from '../../table-format';
import { pickToOpen } from '../shared';
import { canHoldPrintArea, printAreaOf, selectionPrintArea, setPrintArea } from '../../state/print-area';
import {
  hasGridSelection,
  oncePerPress,
  takingTyping,
  withTab,
  type CommandContext,
  type CommandSpec,
} from './types';

const driveAvailable = (ctx: CommandContext): boolean => ctx.commands.driveAvailable();

export const FILE_COMMANDS = {
  'file.new': oncePerPress({ run: (ctx) => ctx.commands.newDocument() }),
  'file.newCsv': oncePerPress({ run: (ctx) => ctx.commands.newCsvDocument() }),
  'file.newTsv': oncePerPress({ run: (ctx) => ctx.parts.fileIo.creating.newTsvDocument() }),
  'file.newJsonl': oncePerPress({ run: (ctx) => ctx.parts.fileIo.creating.newJsonlDocument() }),
  'file.newMarkdown': oncePerPress({ run: (ctx) => ctx.commands.newTextDocument('markdown') }),
  'file.newJson': oncePerPress({ run: (ctx) => ctx.commands.newTextDocument('json') }),
  'file.newYaml': oncePerPress({ run: (ctx) => ctx.commands.newTextDocument('yaml') }),
  'file.newText': oncePerPress({ run: (ctx) => ctx.commands.newTextDocument('text') }),
  'file.open': {
    once: true,
    run: async (ctx) => {
      const files = await pickToOpen(ctx.dom, ctx.ui);
      await ctx.commands.openFiles(files);
    },
  },
  // The home screen's Check File…: picks a file, then lists what is worth a look in it.
  'file.openAndCheck': {
    once: true,
    run: async (ctx) => {
      const files = await pickToOpen(ctx.dom, ctx.ui);
      await ctx.commands.openToCheck(() => ctx.commands.openFiles(files));
    },
  },
  'file.importJsonTable': {
    once: true,
    run: async (ctx) => {
      const files = await pickToOpen(ctx.dom, ctx.ui);
      await importJsonTables(ctx.parts.fileIo, files);
    },
  },
  // Files picked from disk, not open tabs, so it runs with none open.
  'file.joinCsv': oncePerPress({ run: ({ parts, ui }) => joinCsvFiles(parts.fileIo, ui) }),
  'file.splitCsv': oncePerPress({
    ...withTab(
      (ctx, tab) => askAfterSave(ctx, tab, () => splitCsvFile(ctx, tab)),
      (_, tab) => isDelimitedFile(tab.doc) && !isJsonFormat(tableFormatOf(tab)),
    ),
    takesTyping: true,
    disabledReason: ({ tab }) => (tab ? t('splitFile.csvOnly') : null),
  }),
  'file.openRecent': {
    // Only the File System Access API gives the app a local file it can
    // reopen; Google Drive (hosted build) lists its files there too.
    enabled: (ctx) => getRecentFilesKept() && (fileSystemAccessAvailable() || driveAvailable(ctx)),
    disabledReason: () => (getRecentFilesKept() ? null : t('file.openRecent.off')),
    run: (ctx) => ctx.parts.fileIo.openRecent(driveAvailable(ctx) ? ctx.parts.drive : null),
  },
  'file.reopen': withTab(
    (ctx, tab) => ctx.parts.fileIo.reopen(tab),
    (_, tab) => tableFormatOf(tab) === 'csv' || tableFormatOf(tab) === 'tsv',
  ),
  // A document read from a file as text or a CSV table; a spreadsheet file has no such reading.
  'file.reopenAs': withTab(
    (ctx, tab) => ctx.parts.fileIo.opening.reopenAs(tab),
    (_, tab) => isCsv(tab.doc) || tab.textFile !== null,
  ),
  'file.toggleProtect': withTab((ctx, tab) => ctx.state.setReadOnly(tab, !tab.readOnly)),
  // Turns encryption on with a new password, then saves the file encrypted. A Drive file uploads encrypted.
  'file.encrypt': oncePerPress({
    ...withTab(
      (ctx, tab) =>
        tab.drive && ctx.parts.drive?.available()
          ? ctx.parts.drive.encryptAndSave(tab)
          : ctx.parts.fileIo.encryptAndSave(tab),
      (_, tab) => canEncrypt(tab),
    ),
    takesTyping: true,
    disabledReason: ({ tab }) => (tab && !tab.encryption ? t('menu.file.encryptTooltip') : null),
  }),
  'file.save': {
    ...withTab((ctx, tab) => ctx.commands.save(tab, KEEP_SAVE_OPTIONS)),
    // What was typed since the last press is saved, however soon the next one comes.
    once: ({ tab }) => !tab || hasNothingNewToSave(tab),
    takesTyping: true,
  },
  'file.saveOptions': takingTyping(
    withTab(
      (ctx, tab) => ctx.parts.fileIo.saveWithOptions(tab),
      (_, tab) => hasSaveOptions(tab),
    ),
  ),
  // Read-only, so it runs on a protected file too: on a CSV file, or a
  // spreadsheet with a sheet of cells.
  'file.check': {
    takesTyping: true,
    ...withTab(
      (ctx) => ctx.commands.panelActions?.openChecks(),
      (_, tab) => hasTable(tab.doc),
    ),
    disabledReason: ({ tab }) => (tab && !hasTable(tab.doc) ? t('panel.check.noTable') : null),
  },
  // The edited cells of a CSV file before and after, opened from the status
  // bar's edited-cells count. A new CSV has no original file to compare with.
  // The list can also be written to a CSV file of its own, for someone to check.
  'file.reviewChanges': takingTyping(
    withTab(
      async (ctx, tab) => {
        const choice = await ctx.ui.reviewCsvChanges(tab, () => exportChangeList(ctx, tab));
        if (!choice || ctx.state.activeTab !== tab) {
          return;
        }
        if (choice.kind === 'goTo') {
          ctx.commands.gridActions?.goToCell(choice.row, choice.col);
        } else if (choice.kind === 'save') {
          await ctx.commands.save(tab, KEEP_SAVE_OPTIONS);
        } else if (choice.kind === 'record') {
          const save: ChangeRecordDeps['save'] = (saving, onSaved) =>
            ctx.commands.save(saving, KEEP_SAVE_OPTIONS, onSaved);
          await makeChangeRecord({ ui: ctx.ui, dom: ctx.dom, save }, tab);
        } else {
          ctx.commands.panelActions?.openImportCheck('again');
        }
      },
      // Edits of a table that is in no file say nothing about one.
      (_, tab) => isCsv(tab.doc) && !tab.neverSaved && !tab.doc.isInNoFile && tab.doc.hasEdits,
    ),
  ),
  // What an edited text file says now beside what it said when it was last
  // opened or saved. A new document has no saved text to compare with.
  'file.compareSaved': {
    ...withTab(
      (ctx, tab) => ctx.parts.compare.compareWithSaved(tab),
      (_, tab) => tab.textFile !== null && tab.fileSize !== null && tab.doc.isDirty,
    ),
    takesTyping: true,
    disabledReason: () => t('menu.file.compareSavedTooltip'),
  },
  // The panel prints through the browser's own print, which also saves PDFs.
  'file.print': takingTyping(withTab((ctx) => ctx.commands.panelActions?.openPrint())),
  'file.setPrintArea': withTab(
    (ctx, tab) => {
      const area = selectionPrintArea(ctx.state, tab);
      if (area && setPrintArea(ctx.state, tab, area)) {
        ctx.ui.notify(t('notify.printAreaSet', { range: printAreaToText(area) }), 'info');
      }
    },
    (ctx, tab) => hasGridSelection(ctx) && canHoldPrintArea(tab),
  ),
  'file.clearPrintArea': withTab(
    (ctx, tab) => {
      if (setPrintArea(ctx.state, tab, null)) {
        ctx.ui.notify(t('notify.printAreaCleared'), 'info');
      }
    },
    (_, tab) => printAreaOf(tab) !== null,
  ),
  // Closes what is in front: a file, or a comparison, which has nothing to save.
  'file.closeTab': {
    enabled: ({ tab, state }) => tab !== null || state.comparisons.active !== null,
    run: ({ tab, state, commands }) => {
      const { active } = state.comparisons;
      return tab ? commands.closeTab(tab) : active && state.comparisons.close(active.id);
    },
  },
  // Puts back the file closed last that only a download may hold (`commands/close-file.ts`).
  'file.reopenClosed': {
    enabled: ({ state }) => state.closedTab.tab !== null,
    disabledReason: () => t('menu.file.reopenClosedTooltip'),
    run: ({ state: { closedTab } }) => closedTab.tab && closedTab.restore(closedTab.tab),
  },
  'drive.open': {
    enabled: driveAvailable,
    run: (ctx) => ctx.parts.drive?.open(),
  },
  'drive.save': takingTyping(
    withTab(
      (ctx, tab) => ctx.parts.drive?.save(tab),
      (ctx) => driveAvailable(ctx),
    ),
  ),
  'drive.saveAs': takingTyping(
    withTab(
      (ctx, tab) => ctx.parts.drive?.saveAs(tab),
      (ctx) => driveAvailable(ctx),
    ),
  ),
  'drive.signOut': {
    enabled: (ctx) => driveAvailable(ctx) && ctx.commands.driveSignedIn(),
    run: (ctx) => ctx.parts.drive?.signOut(),
  },
} satisfies Record<string, CommandSpec>;
