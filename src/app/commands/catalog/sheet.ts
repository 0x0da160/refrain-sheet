// SPDX-License-Identifier: MIT
/**
 * Sheet commands (`sheet.*`): conversion, row/column structure, filter and
 * sort, recalculation and per-workbook settings, version history, export.
 */
import { isCsv, workbookOf } from '../../../core/editor-document';
import { textFileSource } from '../../../core/interchange/text-file';
import type { MarkdownTableEdit } from '../../../core/markdown/table-edit';
import type { RsfDocument } from '../../../core/rsf/document';
import type { RsfHistorySnapshot } from '../../../core/rsf/history';
import { formatDateTime, t } from '../../i18n';
import type { FormatWithoutSettings, PanelFile } from '../../ports/ui-port';
import type { Tab } from '../../state';
import { tableFormatOf } from '../../table-format';
import { hasHeadingButtons, shownHeading } from '../../state/heading-row';
import { clearPivotLinks } from '../../state/pivot-links';
import { setHeadingButtonsShown } from '../../table-view';
import { hasLeadingNotes, removeLeadingNotes } from '../leading-notes';
import {
  foldAllBlocked,
  foldEveryGroup,
  groupBlocked,
  regroupSelected,
  switchButtons,
  toggleBlocked,
  toggleHere,
  ungroupBlocked,
} from '../groups';
import {
  hideBlocked,
  hideSelected,
  noLines,
  showAllBlocked,
  showBlocked,
  showEveryLine,
  showSelected,
} from '../hidden';
import { isGridSurface } from '../shared';
import { askAfterSave } from '../one-save';
import type { SheetOpId } from '../worksheets';
import { cellsOrMarkdownTable } from './markdown';
import { inFileWithCells, onCells } from './needs-cells';
import {
  hasCellSelection,
  oncePerPress,
  sceneOf,
  takingTyping,
  withTab,
  type CommandContext,
  type CommandSpec,
} from './types';

/**
 * Row insert/delete is meaningless while a whole-column selection is active
 * (there is no well-defined row to insert/delete around), and column
 * insert/delete while a whole-row selection is. On a Markdown sheet they do
 * `inMarkdown` to the table with the caret.
 */
function sheetOp(id: SheetOpId, axis: 'row' | 'col', inMarkdown: MarkdownTableEdit): CommandSpec {
  return cellsOrMarkdownTable(
    inMarkdown,
    withTab(
      (ctx, tab) => ctx.parts.worksheets.runSheetOp(tab, id),
      (_, tab) =>
        tab.selection !== null &&
        tab.selectionKind !== (axis === 'row' ? 'col' : 'row') &&
        sceneOf(tab) !== 'text',
    ),
  );
}

/** Hiding rows and columns, showing them again, and their groups: `blocked` says why it cannot be done, or null when it can. */
function hiding(
  blocked: (ctx: CommandContext, tab: Tab) => string | null,
  run: CommandSpec['run'],
): CommandSpec {
  return {
    enabled: (ctx) => ctx.tab !== null && blocked(ctx, ctx.tab) === null,
    disabledReason: (ctx) => ctx.tab && blocked(ctx, ctx.tab),
    run,
  };
}

/** Making a group of the selected rows or columns, or taking them out of theirs (`by` -1). */
const grouping = (axis: 'row' | 'col', by: 1 | -1): CommandSpec =>
  hiding(
    ({ state }, tab) => (by === 1 ? groupBlocked : ungroupBlocked)(state, tab, axis),
    ({ tab, state, ui }) => tab && regroupSelected(state, ui, tab, axis, by),
  );

/** A workbook-only command that runs against the active tab's workbook. */
function forWorkbook(
  run: (ctx: CommandContext, tab: Tab, doc: RsfDocument) => unknown,
  enabled?: (doc: RsfDocument, tab: Tab) => boolean,
): CommandSpec {
  return {
    enabled: ({ tab }) => {
      const doc = workbookOf(tab?.doc);
      return tab !== null && doc !== null && (enabled?.(doc, tab) ?? true);
    },
    run: (ctx) => {
      const doc = workbookOf(ctx.tab?.doc);
      return ctx.tab && doc ? run(ctx, ctx.tab, doc) : undefined;
    },
  };
}

/** The format of `tab`'s file when closing it loses a setting that {@link changeSetting} changes; null when a save keeps it. */
export function formatWithoutSettings(tab: Tab): FormatWithoutSettings | null {
  if (tab.xlsx) {
    return 'xlsx';
  }
  return tab.textFile && textFileSource(tab.doc, tab.textFile) !== null ? 'text' : null;
}

/**
 * Change the timezone, the display language or formatting on leaving the editor
 * (`./source.ts`) with `change`; the first two recompute what the formulas show.
 * Like the version history settings, it changes no cell input, so there is no
 * history entry. A file that cannot hold the setting has nothing new to save,
 * so `change` leaves it without unsaved changes if it had none.
 */
export function changeSetting(ctx: CommandContext, tab: Tab, doc: RsfDocument, change: () => void): void {
  const wasDirty = doc.isDirty;
  change();
  if (!wasDirty && formatWithoutSettings(tab) !== null) {
    doc.markSaved();
  }
  ctx.state.emit('doc');
}

async function chooseTimezone(ctx: CommandContext, tab: Tab, doc: RsfDocument): Promise<void> {
  const chosen = await ctx.ui.chooseTimezone(doc.timezone, formatWithoutSettings(tab));
  if (chosen !== null && chosen !== doc.timezone) {
    changeSetting(ctx, tab, doc, () => doc.setTimezone(chosen));
    ctx.ui.notify(t('notify.timezoneChanged', { timezone: doc.timezone }), 'info');
  }
}

async function chooseDisplayLanguage(ctx: CommandContext, tab: Tab, doc: RsfDocument): Promise<void> {
  const chosen = await ctx.ui.chooseDisplayLanguage(doc.displayLanguage, formatWithoutSettings(tab));
  if (chosen !== null && chosen !== doc.displayLanguage) {
    changeSetting(ctx, tab, doc, () => doc.setDisplayLanguage(chosen));
    ctx.ui.notify(
      t('notify.displayLanguageChanged', { language: t(`language.${doc.displayLanguage}`) }),
      'info',
    );
  }
}

/** Why the file of `tab` has no version history, which only an .rsf file has a place for; null when it can have one. */
function versionsBlocked(tab: Tab): string | null {
  const format = isCsv(tab.doc) ? 'csv' : formatWithoutSettings(tab);
  // Only a file of cells can be converted to one.
  return format && t(`menu.versionHistory.${format === 'text' ? 'textTooltip' : 'convertTooltip'}`);
}

/** A command on the versions of the active tab's file. */
function forVersions(
  run: (ctx: CommandContext, tab: Tab, doc: RsfDocument) => unknown,
  enabled?: (doc: RsfDocument, tab: Tab) => boolean,
): CommandSpec {
  return {
    ...forWorkbook(run, (doc, tab) => versionsBlocked(tab) === null && (enabled?.(doc, tab) ?? true)),
    disabledReason: ({ tab }) => tab && versionsBlocked(tab),
  };
}

/** `tab`'s file, as the version history panel follows it. */
function panelFileOf({ state }: CommandContext, tab: Tab, doc: RsfDocument): PanelFile {
  return {
    name: () => tab.name,
    isShown: () => state.activeTab === tab,
    isGone: () => tab.doc !== doc || !state.tabs.includes(tab),
    isProtected: () => tab.readOnly,
    unprotect: () => state.setReadOnly(tab, false),
    onChange: (listener) => {
      let { name } = tab;
      return state.subscribe((event) => {
        // An edit changes none of these; a file read again, or saved under another name, does.
        const isChanged = tab.doc !== doc || tab.name !== name;
        ({ name } = tab);
        if (event === 'tabs' || event === 'active' || (event === 'doc' && isChanged)) {
          listener();
        }
      });
    },
  };
}

/** File ▸ This File ▸ File Version History…: restore a snapshot, or change the per-file settings. */
async function versionHistory(ctx: CommandContext, tab: Tab, doc: RsfDocument): Promise<void> {
  // The panel stays open beside the sheet, so a save can change the list
  // before a version is picked: what is picked is one of those it shows.
  const { history } = doc;
  const file = panelFileOf(ctx, tab, doc);
  const choice = await ctx.ui.chooseVersionHistory(doc.historyEnabled, doc.historyMaxOverride, history, file);
  if (!choice || !file.isShown() || file.isGone()) {
    return;
  }
  if (choice.kind === 'restore') {
    await restoreVersion(ctx, tab, doc, history[choice.index]);
    return;
  }
  const enabledChanged = choice.enabled !== doc.historyEnabled;
  const maxChanged = choice.maxOverride !== doc.historyMaxOverride;
  if (!enabledChanged && !maxChanged) {
    return;
  }
  // Like the lock flag, these are persisted in the saved container but
  // change no cell input, so they mark the document dirty without touching
  // the evaluation memo.
  if (enabledChanged) {
    doc.setHistoryEnabled(choice.enabled);
  }
  if (maxChanged) {
    doc.setHistoryMaxOverride(choice.maxOverride);
  }
  ctx.state.emit('doc');
  const key = enabledChanged
    ? choice.enabled
      ? 'notify.versionHistoryEnabled'
      : 'notify.versionHistoryDisabled'
    : 'notify.versionHistoryMaxUpdated';
  ctx.ui.notify(t(key), 'info');
}

async function restoreVersion(
  ctx: CommandContext,
  tab: Tab,
  doc: RsfDocument,
  snapshot: RsfHistorySnapshot,
): Promise<void> {
  if (tab.readOnly) {
    return;
  }
  const when = formatDateTime(snapshot.timestamp);
  const ok = await ctx.ui.confirm(
    t('dialog.restoreVersion.title'),
    t('dialog.restoreVersion.message', { when }),
    t('dialog.restoreVersion.ok'),
    t('dialog.restoreVersion.cancel'),
  );
  if (!ok) {
    return;
  }
  // A restore is a deliberate revert, not an edit: it is not itself undoable,
  // and the tab's existing undo/redo entries describe edits to the content
  // this call just replaced, so they are cleared rather than left to
  // (mis)apply against the restored content.
  if (doc.restoreFromSnapshot(snapshot)) {
    tab.history.clear();
    // Links to CSV tabs are forgotten. A link saved with a worksheet describes the
    // restored content, and an update checks that before it writes.
    clearPivotLinks(tab);
    ctx.state.emit('doc');
    ctx.state.emit('tabs');
    ctx.ui.notify(t('notify.versionRestored'), 'info');
  } else {
    ctx.ui.notify(t('notify.versionRestoreFailed'), 'error');
  }
}

/** Whether there are versions to delete, and the file is not protected. */
const canClearVersions = (doc: RsfDocument, tab: Tab): boolean => doc.history.length > 0 && !tab.readOnly;

async function clearVersionHistory(ctx: CommandContext, tab: Tab, doc: RsfDocument): Promise<void> {
  if (!canClearVersions(doc, tab)) {
    return;
  }
  const ok = await ctx.ui.confirm(
    t('dialog.clearVersionHistory.title'),
    t('dialog.clearVersionHistory.message', { n: doc.history.length }),
    t('dialog.delete.ok'),
    t('dialog.delete.cancel'),
  );
  if (ok) {
    doc.clearHistory();
    ctx.state.emit('doc');
    ctx.ui.notify(t('notify.versionHistoryCleared'), 'info');
  }
}

/**
 * The buttons at the names of the columns. A file without formats shows them
 * at its heading by itself, so there this browser remembers whether it does; a
 * filter goes with them, for nothing would show that rows are left out. Where
 * no row is the heading, the command makes or removes a filter.
 */
async function toggleHeadingButtons({ state, tab, commands }: CommandContext): Promise<boolean> {
  if (!tab || !shownHeading(tab.doc)) {
    return tab !== null && commands.toggleHeaderFilter(tab);
  }
  const isShown = hasHeadingButtons(tab);
  if (isShown && tab.doc.filter !== null && !(await commands.clearAllFilters(tab))) {
    return false;
  }
  setHeadingButtonsShown(!isShown);
  state.emit('view');
  await commands.gridActions?.refitColumns(tab);
  return true;
}

export const SHEET_COMMANDS = {
  'sheet.convert': withTab(
    (ctx, tab) => ctx.parts.fileIo.convertCommand(tab),
    (_, tab) => isCsv(tab.doc) || !!tab.xlsx,
  ),
  'sheet.insertRowAbove': sheetOp('sheet.insertRowAbove', 'row', 'rowAbove'),
  'sheet.insertRowBelow': sheetOp('sheet.insertRowBelow', 'row', 'rowBelow'),
  'sheet.deleteRows': sheetOp('sheet.deleteRows', 'row', 'deleteRow'),
  'sheet.insertColLeft': sheetOp('sheet.insertColLeft', 'col', 'columnLeft'),
  'sheet.insertColRight': sheetOp('sheet.insertColRight', 'col', 'columnRight'),
  'sheet.deleteCols': sheetOp('sheet.deleteCols', 'col', 'deleteColumn'),
  // A CSV file only, in both editions: the rows go as Delete Rows deletes them.
  'sheet.removeDuplicateRows': {
    ...withTab(
      (ctx, tab) => askAfterSave(ctx, tab, () => ctx.parts.removeDuplicates.open(tab)),
      (_, tab) => isCsv(tab.doc),
    ),
    disabledReason: (ctx) => (sceneOf(ctx.tab) === 'grid' ? t('removeDuplicates.csvOnly') : null),
  },
  // A CSV file with notes above its table (lines starting with #, as a GA4
  // export has): the rows go as Delete Rows deletes them.
  'sheet.removeLeadingNotes': {
    ...withTab(
      (ctx, tab) => removeLeadingNotes(ctx.state, ctx.ui, tab),
      (_, tab) => hasLeadingNotes(tab),
    ),
    disabledReason: (ctx) => {
      const scene = sceneOf(ctx.tab);
      return scene === 'grid' ? t('leadingNotes.csvOnly') : scene === 'csv' ? t('leadingNotes.none') : null;
    },
  },
  // Appends at the very end of the sheet, so — unlike the selection-relative
  // insert commands — no selection is required.
  'sheet.addRow': onCells(withTab((ctx, tab) => ctx.parts.worksheets.appendAxis(tab, 'row'))),
  'sheet.addColumn': onCells(withTab((ctx, tab) => ctx.parts.worksheets.appendAxis(tab, 'col'))),
  'sheet.autoFitCols': {
    enabled: ({ tab }) => tab !== null && tab.selection !== null && isGridSurface(tab),
    run: (ctx) => ctx.commands.gridActions?.autoFitSelectedColumns(),
  },
  'sheet.hideRows': hiding(
    ({ state }, tab) => hideBlocked(state, tab, 'row'),
    ({ tab, state, ui }) => tab && hideSelected(state, ui, tab, 'row'),
  ),
  'sheet.hideCols': hiding(
    ({ state }, tab) => hideBlocked(state, tab, 'col'),
    ({ tab, state, ui }) => tab && hideSelected(state, ui, tab, 'col'),
  ),
  'sheet.showRows': hiding(
    ({ state }, tab) => showBlocked(state, tab, 'row'),
    ({ tab, state, ui }) => tab && showSelected(state, ui, tab, 'row'),
  ),
  'sheet.showCols': hiding(
    ({ state }, tab) => showBlocked(state, tab, 'col'),
    ({ tab, state, ui }) => tab && showSelected(state, ui, tab, 'col'),
  ),
  'sheet.showAllHidden': hiding(
    (_, tab) => showAllBlocked(tab),
    ({ tab, state, ui }) => tab && showEveryLine(state, ui, tab),
  ),
  'sheet.groupRows': grouping('row', 1),
  'sheet.ungroupRows': grouping('row', -1),
  'sheet.groupCols': grouping('col', 1),
  'sheet.ungroupCols': grouping('col', -1),
  'sheet.toggleGroup': hiding(
    ({ state }, tab) => toggleBlocked(state, tab),
    ({ tab, state, ui }) => tab && toggleHere(state, ui, tab),
  ),
  'sheet.foldGroups': hiding(
    (_, tab) => foldAllBlocked(tab, true),
    ({ tab, state, ui }) => tab && foldEveryGroup(state, ui, tab, true),
  ),
  'sheet.openGroups': hiding(
    (_, tab) => foldAllBlocked(tab, false),
    ({ tab, state, ui }) => tab && foldEveryGroup(state, ui, tab, false),
  ),
  'sheet.groupButtonsAbove': hiding(
    (_, tab) => noLines(tab, 'groups'),
    ({ tab, state, ui }) => tab && switchButtons(state, ui, tab, 'row'),
  ),
  'sheet.groupButtonsLeft': hiding(
    (_, tab) => noLines(tab, 'groups'),
    ({ tab, state, ui }) => tab && switchButtons(state, ui, tab, 'col'),
  ),
  // Filter and Sort work on a CSV tab too, on screen only: the file is saved unchanged.
  'sheet.filter': {
    enabled: hasCellSelection,
    run: ({ tab, commands }) => tab && commands.filterDialog(tab),
  },
  'sheet.filterClear': withTab(
    (ctx, tab) => ctx.commands.clearAllFilters(tab),
    (_, tab) => tab.doc.filter !== null,
  ),
  'sheet.headerFilter': {
    enabled: (ctx) => hasCellSelection(ctx) || ctx.commands.hasFilter(ctx.tab),
    run: toggleHeadingButtons,
  },
  'sheet.filterReapply': withTab(
    (ctx, tab) => ctx.parts.filter.reapplyFilter(tab),
    (_, tab) => tab.doc.filter !== null,
  ),
  'sheet.filterByCell': {
    enabled: hasCellSelection,
    run: ({ tab, parts }) => tab && parts.filter.filterByCell(tab, 'keep'),
  },
  // The row it hides had the selected cell: running it again hides the next value too.
  'sheet.filterExcludeCell': oncePerPress({
    enabled: hasCellSelection,
    run: ({ tab, parts }) => tab && parts.filter.filterByCell(tab, 'exclude'),
  }),
  'sheet.sort': { enabled: hasCellSelection, run: ({ tab, commands }) => tab && commands.sortDialog(tab) },
  'sheet.sortClear': withTab(
    (ctx, tab) => ctx.commands.clearSort(tab),
    (_, tab) => tab.doc.sort !== null,
  ),
  // Recalculation drops every cached result and advances the clock the
  // volatile functions read. It changes no cell input, so the document does
  // not become dirty and nothing is pushed onto the undo history. A plain CSV
  // has no formulas and therefore nothing to recalculate.
  'sheet.recalculate': inFileWithCells(
    forWorkbook((ctx, _tab, doc) => {
      doc.recalculate();
      ctx.state.emit('doc');
      ctx.ui.notify(t('notify.recalculated'), 'info');
    }),
  ),
  // The timezone only affects TODAY()/NOW(), and the display language only
  // TEXT()'s ddd/dddd tokens, which only a spreadsheet document evaluates.
  'sheet.timezone': inFileWithCells(forWorkbook(chooseTimezone)),
  'sheet.displayLanguage': inFileWithCells(forWorkbook(chooseDisplayLanguage)),
  'sheet.versionHistory': forVersions(versionHistory),
  'sheet.clearVersionHistory': {
    ...forVersions(clearVersionHistory, canClearVersions),
    // Without versions there is nothing to delete, protected or not.
    disabledReason: ({ tab }) =>
      tab &&
      (versionsBlocked(tab) ??
        (workbookOf(tab.doc)?.history.length ? t('menu.versionHistory.protectedTooltip') : null)),
  },
  'sheet.exportCsv': inFileWithCells(
    takingTyping(
      withTab(
        (ctx, tab) => ctx.commands.exportCsv(tab),
        // A CSV file is already one; a TSV or JSONL file is not.
        (_, tab) => tableFormatOf(tab) !== 'csv',
      ),
    ),
  ),
  'sheet.exportTsv': inFileWithCells(
    takingTyping(
      withTab(
        (ctx, tab) => ctx.parts.fileIo.exporting.exportTsv(tab),
        (_, tab) => tableFormatOf(tab) !== 'tsv',
      ),
    ),
  ),
  'sheet.exportJsonl': inFileWithCells(
    takingTyping(
      withTab(
        (ctx, tab) => ctx.parts.fileIo.exporting.exportJsonl(tab),
        (_, tab) => tableFormatOf(tab) !== 'jsonl',
      ),
    ),
  ),
  'sheet.exportXlsx': inFileWithCells(takingTyping(withTab((ctx, tab) => ctx.commands.exportXlsx(tab)))),
  'sheet.exportJson': inFileWithCells(
    takingTyping(
      withTab(
        (ctx, tab) => ctx.commands.exportJson(tab),
        (_, tab) => tableFormatOf(tab) !== 'json',
      ),
    ),
  ),
  // One sheet of a workbook as its own file. The sheets of an XLSX file belong to one book.
  'sheet.exportSheet': {
    ...oncePerPress(
      takingTyping(
        withTab(
          (ctx, tab) => ctx.commands.exportSheet(tab),
          (_, tab) => workbookOf(tab.doc) !== null && !tab.xlsx,
        ),
      ),
    ),
    disabledReason: ({ tab }) => (tab ? t(tab.xlsx ? 'exportSheet.xlsx' : 'exportSheet.oneTable') : null),
  },
} satisfies Record<string, CommandSpec>;
