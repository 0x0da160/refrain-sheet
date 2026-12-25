// SPDX-License-Identifier: MIT
/** Data commands (`data.*`): clean up values, SQL query, two-tab compare, pivot table, validation, comments. */
import type { CleanUpTool } from '../../../core/clean-up';
import type { DiffResult } from '../../../core/diff-engine';
import { isCsv, isDelimitedFile, isWorkbook } from '../../../core/editor-document';
import type { PivotLink, PivotRequest } from '../../../core/pivot';
import type { SqlQueryResult } from '../../../core/sql/engine';
import type { Operation } from '../../../core/workbook/history';
import { RsfDocument, RSF_EXTENSION } from '../../../core/rsf/document';
import { DEFAULT_CSV_EXPORT_OPTIONS, encodeCsvExport } from '../../../core/interchange/csv-export';
import { tableFileBaseName, workbookFileBaseName } from '../../../core/interchange/open-kind';
import { saveBytesAs } from '../../file-access';
import { getLocale, t } from '../../i18n';
import { pivotLinkOn, setPivotLinkOn } from '../../state/pivot-links';
import type { Tab } from '../../state';
import type { PivotCreateOutcome, PivotPreviewOutcome } from '../../ports/ui-port';
import { CsvStepsCommands } from '../csv/steps';
import { CsvStepsBatchCommands } from '../csv/steps-batch';
import type { PivotSheet, PivotSource } from '../pivot';
import {
  hasCellSelection,
  hasSelection,
  sceneOf,
  withTab,
  type CommandContext,
  type CommandSpec,
} from './types';

/**
 * Data > Run SQL Query…: open the local, read-only SQL query panel. See
 * `src/core/sql/engine.ts` for the query engine and its documented scope.
 */
function showSqlQuery(ctx: CommandContext, tab: Tab): Promise<void> {
  const { ui, parts } = ctx;
  return ui.showSqlQuery({
    sources: parts.sql.listSources(tab),
    runQuery: (sourceId, query) => parts.sql.runQuery(tab, sourceId, query),
    columns: (sourceId) => parts.sql.listColumns(tab, sourceId),
    writeResult: (result) => writeSqlResult(ctx, tab, result),
  });
}

/** What a pivot table's new sheet carries besides its values: its link and its formatting. */
interface PivotExtras {
  link: PivotLink;
  sheet: PivotSheet;
}

/**
 * Put a table of rows into a new sheet titled `sheetTitle`: a new worksheet
 * after the active one (one undoable step) for a workbook, or a new unsaved
 * spreadsheet tab for a CSV tab. The source is never changed. A pivot table's
 * sheet also gets its formatting and its link, in the same step. Returns the
 * new sheet's name, or null when it could not be added.
 */
function writeResultSheet(
  ctx: CommandContext,
  tab: Tab,
  rows: string[][],
  sheetTitle: string,
  pivot: PivotExtras | null = null,
): string | null {
  const doc = tab.doc;
  if (isWorkbook(doc)) {
    const name = doc.uniqueSheetName(sheetTitle);
    // A pivot table's formatting and link are part of the step that adds its sheet, so undoing the sheet unlinks it.
    const extra = pivot
      ? (sheet: { id: string }): Operation[] => [
          {
            type: 'styles',
            changes: pivot.sheet.styles.map(({ row, col, style }) => ({
              row,
              col,
              before: null,
              after: style,
            })),
            sheetId: sheet.id,
          },
          { type: 'pivot', sheetId: sheet.id, before: null, after: pivot.link },
        ]
      : undefined;
    return ctx.state.addSheetFromValues(tab, name, rows, extra)?.name ?? null;
  }
  const base = tableFileBaseName(workbookFileBaseName(tab.name));
  const fileName = `${base}-${sheetTitle}${RSF_EXTENSION}`;
  const width = Math.max(
    1,
    rows.reduce((max, row) => Math.max(max, row.length), 0),
  );
  const book = RsfDocument.fromValues(fileName, ',', rows, width, sheetTitle, getLocale());
  if (pivot) {
    for (const { row, col, style } of pivot.sheet.styles) {
      book.setCellStyleOn(book.activeSheetId, row, col, style);
    }
  }
  book.markUnsaved();
  const added = ctx.state.addTab(fileName, book, null);
  if (pivot) {
    setPivotLinkOn(added, book.activeSheetId, pivot.link);
  }
  return sheetTitle;
}

/**
 * The SQL panel's Put Results in New Sheet: the result's header row and rows
 * go into a new sheet (see {@link writeResultSheet}).
 */
function writeSqlResult(ctx: CommandContext, tab: Tab, result: SqlQueryResult): string | null {
  const rows = [result.columns, ...result.rows.map((row) => row.map(String))];
  return writeResultSheet(ctx, tab, rows, t('sql.resultSheetName'));
}

/**
 * Data > Pivot Table…: open the pivot table panel. On a pivot table sheet it
 * opens with that sheet's settings, and Update This Sheet rebuilds the sheet
 * from its source. Anywhere else it summarizes the active table, and Create in
 * New Sheet puts the summary into a new sheet (see `src/core/pivot/index.ts`). While
 * it is open the panel previews the summary as the settings change; the
 * fields it read for that are let go when it closes.
 */
function showPivot(ctx: CommandContext, tab: Tab): Promise<void> {
  const { ui, parts, state } = ctx;
  const { source, pivot } = parts.pivot.panelOf(state, tab);
  const fields = parts.pivot.fieldsOf(source);
  return ui
    .showPivot({
      columns: fields.names,
      dateFields: fields.dates,
      numberFields: fields.numbers,
      sourceRows: fields.rows,
      initial: pivot ? pivot.link.request : null,
      create: (request) => createPivot(ctx, source, request),
      update: pivot ? (request) => updatePivot(ctx, tab, pivot.sheetId, request) : null,
      preview: (request) => previewPivot(ctx, source, request),
      filterLabels: (field, dateGroup) => parts.pivot.filterLabels(source, field, dateGroup),
    })
    .finally(() => parts.pivot.forget());
}

/** The panel's preview: the summary's first rows as the sheet would show them. Nothing is written. */
function previewPivot(ctx: CommandContext, source: PivotSource, request: PivotRequest): PivotPreviewOutcome {
  const outcome = ctx.parts.pivot.preview(ctx.state, source, request);
  if (!outcome.ok) {
    return { ok: false, error: outcome.error };
  }
  const { sheet, rows } = outcome;
  return {
    ok: true,
    rows,
    kinds: sheet.kinds.slice(0, rows.length),
    labelCols: sheet.labelCols,
    totalRows: sheet.rows.length,
    totalCols: sheet.cols,
    summarizedRows: sheet.summarizedRows,
    sourceRows: sheet.sourceRows,
    ignored: sheet.ignoredValues,
  };
}

/** Keep a new or rebuilt summary's headers and group labels in view while its tab shows it. */
function freezeHeaders(ctx: CommandContext, sheet: PivotSheet): void {
  const tab = ctx.state.activeTab;
  if (tab) {
    ctx.state.setTabFreeze(tab, { rows: sheet.headerRows, cols: sheet.labelCols });
  }
}

/** Create in New Sheet: a new sheet holding a summary of `source`, beside its table. */
function createPivot(ctx: CommandContext, source: PivotSource, request: PivotRequest): PivotCreateOutcome {
  const { state, parts } = ctx;
  const outcome = parts.pivot.build(state, source, request);
  if (!outcome.ok) {
    return { ok: false, error: outcome.error };
  }
  const link = parts.pivot.linkFor(source, request, outcome.sheet);
  const name = writeResultSheet(ctx, source.tab, outcome.sheet.rows, t('pivot.sheetName'), {
    link,
    sheet: outcome.sheet,
  });
  if (name === null) {
    return { ok: false, error: { code: 'sheetFailed', params: {} } };
  }
  freezeHeaders(ctx, outcome.sheet);
  return { ok: true, sheetName: name, ignored: outcome.sheet.ignoredValues };
}

/**
 * Update This Sheet: rebuild the pivot table on `sheetId` in place, from the
 * table its link names, with `request`. Recalculating is updating with the
 * settings it already has.
 */
function updatePivot(
  ctx: CommandContext,
  tab: Tab,
  sheetId: string,
  request: PivotRequest,
): PivotCreateOutcome {
  const { state, parts } = ctx;
  const previous = pivotLinkOn(tab, sheetId);
  const source = previous ? parts.pivot.linkedSource(state, previous) : null;
  if (!previous || !source) {
    return { ok: false, error: { code: 'sourceMissing', params: {} } };
  }
  const outcome = parts.pivot.build(state, source, request);
  if (!outcome.ok) {
    return { ok: false, error: outcome.error };
  }
  const link = parts.pivot.linkFor(source, request, outcome.sheet);
  const result = parts.pivot.rewrite(state, tab, sheetId, previous, outcome.sheet, link);
  if (result === 'refused') {
    return { ok: false, error: { code: 'updateFailed', params: {} } };
  }
  if (result === 'changed') {
    return { ok: false, error: { code: 'summaryChanged', params: {} } };
  }
  if (state.activeTab === tab && isWorkbook(tab.doc) && tab.doc.activeSheetId === sheetId) {
    freezeHeaders(ctx, outcome.sheet);
  }
  const name = isWorkbook(tab.doc) ? (tab.doc.sheetById(sheetId)?.name ?? '') : '';
  return {
    ok: true,
    sheetName: name,
    ignored: outcome.sheet.ignoredValues,
    mode: result === 'unchanged' ? 'unchanged' : 'updated',
  };
}

/**
 * Data > Compare / Diff…: open the local, read-only two-tab compare panel.
 * See `src/core/diff-engine.ts` for the engine and its documented scope.
 */
function showDiff(ctx: CommandContext, tab: Tab): Promise<void> {
  const { state, parts } = ctx;
  return ctx.ui.showDiff({
    currentTabName: tab.name,
    currentColumns: parts.diff.listColumns(tab),
    tabs: parts.diff.listComparableTabs(state, tab),
    columnsForTab: (tabId) => {
      const other = state.tabs.find((candidate) => candidate.id === tabId);
      return other ? parts.diff.listColumns(other) : [];
    },
    runDiff: (baselineTabId, options) => {
      // The dialog is modal, so the tab list cannot change while it is open.
      const baselineTab = state.tabs.find((candidate) => candidate.id === baselineTabId)!;
      return parts.diff.runDiff(baselineTab, tab, options);
    },
    exportCsv: (result) => exportDiffCsv(ctx, tab, result),
  });
}

/** Export the shown diff rows as a plain UTF-8 CSV download (never the source documents). */
async function exportDiffCsv(ctx: CommandContext, tab: Tab, result: DiffResult): Promise<boolean> {
  const rows = ctx.parts.diff.buildDiffCsvRows(result);
  const encoded = encodeCsvExport(rows, ',', DEFAULT_CSV_EXPORT_OPTIONS);
  if (!encoded.ok) {
    return false; // unreachable for UTF-8, kept for type-safety with encodeCsvExport's signature
  }
  const name = `${tableFileBaseName(workbookFileBaseName(tab.name))}-diff.csv`;
  try {
    await saveBytesAs(ctx.dom, name, encoded.bytes, 'csv');
    return true;
  } catch (err) {
    // A cancelled save picker (AbortError) is a silent no-op, matching every
    // other save/export flow's contract; anything else is reported.
    if (err instanceof DOMException && err.name === 'AbortError') {
      return false;
    }
    ctx.ui.notify(
      t('notify.saveFailed', { name, error: err instanceof Error ? err.message : String(err) }),
      'error',
    );
    return false;
  }
}

/** Data > Clean Up Values: one tool's dialog, on a CSV file or a spreadsheet sheet of cells. */
function cleanUp(tool: CleanUpTool): CommandSpec {
  return {
    enabled: hasCellSelection,
    run: ({ tab, parts }) => tab && parts.cleanUp.open(tab, tool),
  };
}

/**
 * Saved steps on the active tab; a routine's run saves through File > Save
 * with Options…'s save and opens Check Import with its check sheet.
 */
function stepsCommands(ctx: CommandContext): CsvStepsCommands {
  return new CsvStepsCommands(ctx.state, ctx.ui, ctx.dom, {
    save: (tab, options) => ctx.parts.fileIo.save(tab, options),
    check: (sheet) => ctx.commands.panelActions?.openImportCheck(sheet),
  });
}

/** Data > Clean Up Values > Save as Steps… or Run Steps…: on a CSV file only. */
function csvSteps(run: (ctx: CommandContext, tab: Tab) => unknown): CommandSpec {
  return {
    ...withTab(run, (_, tab) => isDelimitedFile(tab.doc)),
    disabledReason: (ctx) =>
      sceneOf(ctx.tab) === 'grid' || sceneOf(ctx.tab) === 'csv' ? t('csvSteps.csvOnly') : null,
  };
}

export const DATA_COMMANDS = {
  'data.trimSpaces': cleanUp('trim'),
  'data.convertWidth': cleanUp('width'),
  'data.changeCase': cleanUp('case'),
  'data.removeLineBreaks': cleanUp('lineBreaks'),
  // CSV only: a spreadsheet sheet shows a value of only digits as a number,
  // so the zeros it would add would not show there.
  'data.zeroPad': {
    enabled: (ctx) => hasCellSelection(ctx) && sceneOf(ctx.tab) === 'csv',
    disabledReason: (ctx) => (sceneOf(ctx.tab) === 'grid' ? t('cleanUp.zeroPad.csvOnly') : null),
    run: ({ tab, parts }) => tab && parts.cleanUp.open(tab, 'zeroPad'),
  },
  'data.replaceInColumn': cleanUp('replace'),
  // Saved steps: a CSV file only, as Remove Duplicate Rows (knowledge/formats/csv-steps.md).
  'data.saveSteps': csvSteps((ctx, tab) => stepsCommands(ctx).save(tab)),
  'data.runSteps': csvSteps((ctx, tab) => stepsCommands(ctx).open(tab)),
  // Files picked from disk, not an open tab, so it runs with none open (csv-check-sheets.md, PR 7).
  'data.runStepsOnFiles': { run: (ctx) => new CsvStepsBatchCommands(ctx.ui, ctx.dom).open() },
  'data.runSqlQuery': withTab(showSqlQuery),
  // A second open tab is required to pick a baseline against.
  'data.compareDiff': withTab(showDiff, (ctx) => ctx.state.tabs.length >= 2),
  'data.pivotTable': withTab(showPivot),
  // Validation and comments stay clickable on a CSV tab: running one explains
  // that it needs an RSF spreadsheet document and offers to convert.
  'data.validation': {
    enabled: hasCellSelection,
    run: ({ tab, commands }) => tab && commands.validationDialog(tab),
  },
  'data.unlockCells': {
    enabled: (ctx) => sceneOf(ctx.tab) === 'grid' && hasSelection(ctx),
    disabledReason: ({ tab }) => (sceneOf(tab) === 'grid' ? null : t('menu.cellsOnlyTooltip')),
    run: ({ tab, parts }) => tab && parts.format.toggleUnlocked(tab),
  },
  // Opens only, like View > Comments Panel; on a CSV tab the panel explains
  // that rules need an RSF spreadsheet.
  'data.checkValidation': {
    run: (ctx) => {
      ctx.commands.panelActions?.openValidationCheck();
    },
  },
  // Read-only, so it runs on a protected file too; a CSV file only, since
  // it checks the characters against the encoding the file is saved in.
  'data.checkCharacters': {
    ...withTab(
      (ctx) => ctx.commands.panelActions?.openCharacterCheck(),
      (_, tab) => isCsv(tab.doc),
    ),
    disabledReason: (ctx) => (sceneOf(ctx.tab) === 'none' ? null : t('panel.checkChars.csvOnly')),
  },
  // Read-only too, and a CSV file only: a check sheet describes the CSV
  // file another system imports, down to its encoding and line endings.
  'data.checkImport': {
    ...withTab(
      (ctx) => ctx.commands.panelActions?.openImportCheck(),
      (_, tab) => isDelimitedFile(tab.doc),
    ),
    disabledReason: (ctx) => (sceneOf(ctx.tab) === 'none' ? null : t('panel.checkImport.csvOnly')),
  },
  'data.comment': {
    enabled: hasCellSelection,
    run: ({ tab, commands }) => tab && commands.commentDialog(tab),
  },
} satisfies Record<string, CommandSpec>;
