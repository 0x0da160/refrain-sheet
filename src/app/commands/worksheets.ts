// SPDX-License-Identifier: MIT
import type { NotifyPort, WorksheetDialogsPort } from '../ports/ui-port';
import { tableWidth } from '../../core/csv/column-change';
import { isCsv, isWorkbook, type EditorDocument } from '../../core/editor-document';
import { isValidSheetName, MAX_SHEET_NAME_LENGTH } from '../../core/formula';
import { showsSheet } from '../../core/workbook/chart/follow';
import { MAX_WORKSHEETS, type RsfDocument } from '../../core/rsf/document';
import { forEachIndexSliced } from '../../core/scheduler';
import type { Worksheet } from '../../core/workbook/worksheet';
import { sheetKindOf, type AddSheetKind } from '../../core/workbook/grid-paper';
import type { AppState, Tab } from '../state';
import { isMinimalEdition } from '../edition';
import { t } from '../i18n';
import type { ConvertReason } from '../commands';
import { deleteCsvColumns, insertCsvColumns, mayChangeColumns, type ColumnsDeps } from './csv/column-change';
import { refusesCsvRowDeletion, rowsOfBlocks } from './csv/row-deletion';
import { mayInsertRows } from './csv/row-insertion';
import { mentionHidden } from './hidden';

/** The place of the next worksheet the strip shows after the active one, or before it (`step` -1); null at the end. */
export function shownBeside(doc: RsfDocument, step: 1 | -1): number | null {
  let index = doc.sheetIndex(doc.activeSheetId) + step;
  while (doc.sheets[index]?.hidden) index += step;
  return doc.sheets[index] ? index : null;
}

/** Where Move Worksheet puts the active worksheet. */
export type WorksheetMove =
  'worksheet.moveLeft' | 'worksheet.moveRight' | 'worksheet.moveFirst' | 'worksheet.moveLast';

/** The selection-relative row/column structure commands. */
export type SheetOpId =
  | 'sheet.insertRowAbove'
  | 'sheet.insertRowBelow'
  | 'sheet.deleteRows'
  | 'sheet.insertColLeft'
  | 'sheet.insertColRight'
  | 'sheet.deleteCols';
import { readUnchanged } from './long-read';
import { LARGE_OP_CELLS, offerEditAccess, showProgress, withBusy } from './shared';
import { viewNotices } from './structure-notices';

const CHANGES_COLUMNS = new Set<SheetOpId>([
  'sheet.insertColLeft',
  'sheet.insertColRight',
  'sheet.deleteCols',
]);

/** Whether rows and columns can be added to `tab`'s table, and deleted, where it stands in its CSV file. */
const changesInFile = (tab: Tab): boolean => isCsv(tab.doc) && !tab.neverSaved && tab.doc.jsonl === null;

/**
 * Worksheet lifecycle within an RSF workbook — add, rename, duplicate, delete,
 * reorder, and cycle worksheets, plus the row/column structural commands driven
 * by the selected range.
 */
export class WorksheetCommands {
  /** What a change to the columns of a CSV file needs. */
  private readonly columns: ColumnsDeps;

  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & WorksheetDialogsPort & ColumnsDeps['ui'],
    private readonly ensureRsf: (tab: Tab, reason: ConvertReason) => Promise<RsfDocument | null>,
    grid: ColumnsDeps['grid'],
  ) {
    this.columns = { state, ui, grid };
  }

  /**
   * Validate a proposed worksheet name against the documented policy —
   * non-empty after trimming, within {@link MAX_SHEET_NAME_LENGTH}, free of
   * characters the formula and file syntax reserve, and unique
   * case-insensitively — returning an already-localized message or null.
   */
  validateSheetName(doc: RsfDocument, name: string, exceptId?: string): string | null {
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      return t('sheet.error.empty');
    }
    if (trimmed.length > MAX_SHEET_NAME_LENGTH) {
      return t('sheet.error.tooLong', { max: MAX_SHEET_NAME_LENGTH });
    }
    if (!isValidSheetName(trimmed)) {
      return t('sheet.error.chars');
    }
    if (!doc.isSheetNameAvailable(trimmed, exceptId)) {
      return t('sheet.error.duplicate', { name: trimmed });
    }
    return null;
  }

  /** True when the workbook can still take another worksheet (warns when not). */
  canAddWorksheet(doc: RsfDocument): boolean {
    if (doc.sheetCount < MAX_WORKSHEETS) {
      return true;
    }
    this.ui.notify(t('notify.sheetLimit', { max: MAX_WORKSHEETS }), 'warn');
    return false;
  }

  /**
   * The default suggested name for a new worksheet of `kind`, counting only
   * existing worksheets of that same kind (so "Sheet3" doesn't collide with
   * two Markdown sheets already named "Notes1"/"Notes2") and de-duplicated
   * workbook-wide via `uniqueSheetName`.
   */
  private suggestNameForKind(doc: RsfDocument, kind: AddSheetKind): string {
    if (kind === 'csv') {
      // Not a kind of its own: the first CSV<n> name no sheet has yet.
      let n = 1;
      while (doc.sheetByName(t('sheet.defaultCsvName', { n }))) {
        n += 1;
      }
      return doc.uniqueSheetName(t('sheet.defaultCsvName', { n }));
    }
    const n = doc.sheets.filter((s) => sheetKindOf(s) === kind).length + 1;
    const key =
      kind === 'paper'
        ? 'sheet.defaultPaperName'
        : kind === 'markdown'
          ? 'sheet.defaultMarkdownName'
          : kind === 'json'
            ? 'sheet.defaultJsonName'
            : kind === 'yaml'
              ? 'sheet.defaultYamlName'
              : kind === 'text'
                ? 'sheet.defaultTextName'
                : 'sheet.defaultName';
    return doc.uniqueSheetName(t(key, { n }));
  }

  /** Add a new worksheet of `kind`, mirroring each kind-specific `add*Sheet` method on `AppState`. */
  private addSheetOfKind(tab: Tab, kind: AddSheetKind, name: string): Worksheet | null {
    switch (kind) {
      case 'paper':
        return this.state.addPaperSheet(tab, name);
      case 'markdown':
        return this.state.addMarkdownSheet(tab, name);
      case 'json':
        return this.state.addJsonSheet(tab, name);
      case 'yaml':
        return this.state.addYamlSheet(tab, name);
      case 'text':
        return this.state.addTextSheet(tab, name);
      case 'csv':
      case 'grid':
        return this.state.addSheet(tab, name);
    }
  }

  /**
   * Add a new worksheet after the active one and activate it. The dialog
   * lets the user pick the worksheet's kind (grid/Markdown/JSON/YAML/text),
   * defaulting to grid and re-suggesting the name as the kind changes (see
   * `SheetOpsDialogs.promptSheetName`) — the individual `addMarkdownWorksheet`/
   * `addJsonWorksheet`/`addYamlWorksheet`/`addTextWorksheet` methods below
   * remain the direct, single-kind entry points from the menu bar and
   * worksheet-tab context menu. Resolves to `'csv'` when the user chose to
   * add sheets from CSV files instead (the caller runs that command).
   */
  async addWorksheet(tab: Tab): Promise<'csv' | void> {
    const doc = tab.doc;
    if (!isWorkbook(doc) || !this.canAddWorksheet(doc)) {
      return;
    }
    const initialKind: AddSheetKind = 'grid';
    const suggested = this.suggestNameForKind(doc, initialKind);
    const result = await this.ui.promptSheetName(
      'add',
      suggested,
      (candidate) => this.validateSheetName(doc, candidate),
      { initialKind, suggestName: (kind) => this.suggestNameForKind(doc, kind) },
    );
    if (result === null || tab.doc !== doc) {
      return;
    }
    if (result.fromCsv) {
      return 'csv';
    }
    const sheet = this.addSheetOfKind(tab, result.kind, result.name.trim());
    if (sheet) {
      this.ui.notify(t('notify.sheetAdded', { name: sheet.name }), 'info');
    }
  }

  /**
   * Add a new worksheet holding one empty Markdown document after the active
   * one and activate it. Identical to {@link addWorksheet} except for what
   * the new worksheet contains — see `Worksheet.kind` and
   * `knowledge/formats/rsf/overview.md`'s "Worksheet kinds" section.
   */
  async addMarkdownWorksheet(tab: Tab): Promise<void> {
    return this.addSingleKindWorksheet(tab, 'markdown');
  }

  /**
   * Add a new worksheet holding one empty JSON document after the active
   * one and activate it. Identical to {@link addMarkdownWorksheet} except
   * for what the new worksheet contains.
   */
  async addJsonWorksheet(tab: Tab): Promise<void> {
    return this.addSingleKindWorksheet(tab, 'json');
  }

  /**
   * Add a new worksheet holding one empty YAML document after the active
   * one and activate it. Identical to {@link addMarkdownWorksheet} except
   * for what the new worksheet contains.
   */
  async addYamlWorksheet(tab: Tab): Promise<void> {
    return this.addSingleKindWorksheet(tab, 'yaml');
  }

  /**
   * Add a new worksheet holding one empty plain-text document after the
   * active one and activate it. Identical to {@link addMarkdownWorksheet}
   * except for what the new worksheet contains.
   */
  async addTextWorksheet(tab: Tab): Promise<void> {
    return this.addSingleKindWorksheet(tab, 'text');
  }

  /**
   * Add a new, blank sheet of cells for CSV data after the active one (named
   * CSV1, CSV2, …) and activate it: the same ordinary sheet Add from CSV
   * File… fills from a file. An RSF file has no separate CSV sheet kind.
   */
  async addCsvWorksheet(tab: Tab): Promise<void> {
    return this.addSingleKindWorksheet(tab, 'csv');
  }

  /**
   * Add a new, empty grid-paper sheet (squares for forms, mock-ups and
   * wireframes: see `grid-paper.ts`) after the active one and activate it.
   */
  async addPaperWorksheet(tab: Tab): Promise<void> {
    return this.addSingleKindWorksheet(tab, 'paper');
  }

  /**
   * Shared body of `addMarkdownWorksheet`/`addJsonWorksheet`/
   * `addYamlWorksheet`/`addTextWorksheet` — each is a fixed-kind shortcut
   * that skips the kind picker `addWorksheet` (the generic `worksheet.add`
   * command) shows, since the kind is already implied by which command was
   * invoked.
   */
  private async addSingleKindWorksheet(tab: Tab, kind: Exclude<AddSheetKind, 'grid'>): Promise<void> {
    const doc = tab.doc;
    if (!isWorkbook(doc) || !this.canAddWorksheet(doc)) {
      return;
    }
    const suggested = this.suggestNameForKind(doc, kind);
    const result = await this.ui.promptSheetName('add', suggested, (candidate) =>
      this.validateSheetName(doc, candidate),
    );
    if (result === null || tab.doc !== doc) {
      return;
    }
    const sheet = this.addSheetOfKind(tab, kind, result.name.trim());
    if (sheet) {
      this.ui.notify(t('notify.sheetAdded', { name: sheet.name }), 'info');
    }
  }

  /** Rename the active worksheet, updating cross-sheet formulas workbook-wide. */
  async renameWorksheet(tab: Tab): Promise<void> {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return;
    }
    const sheet = doc.activeSheet;
    const before = sheet.name;
    const result = await this.ui.promptSheetName('rename', before, (candidate) =>
      this.validateSheetName(doc, candidate, sheet.id),
    );
    if (result === null || tab.doc !== doc) {
      return;
    }
    const after = result.name.trim();
    if (this.state.renameSheet(tab, sheet.id, after)) {
      this.ui.notify(t('notify.sheetRenamed', { before, after }), 'info');
    }
  }

  /**
   * Rename worksheet `sheetId` to `name`, typed on its tab. Returns what is
   * wrong with the name (nothing changes), or null once renamed or when the
   * name is unchanged.
   */
  renameSheetTo(tab: Tab, sheetId: string, name: string): string | null {
    const doc = tab.doc;
    const sheet = isWorkbook(doc) ? doc.sheetById(sheetId) : undefined;
    if (!isWorkbook(doc) || !sheet || name.trim() === sheet.name) {
      return null;
    }
    const problem = this.validateSheetName(doc, name, sheetId);
    if (problem !== null) {
      return problem;
    }
    const before = sheet.name;
    const after = name.trim();
    if (this.state.renameSheet(tab, sheetId, after)) {
      this.ui.notify(t('notify.sheetRenamed', { before, after }), 'info');
    }
    return null;
  }

  /** Choose, change, or clear the active worksheet's tab color (undoable). */
  async chooseTabColor(tab: Tab): Promise<void> {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return;
    }
    const sheet = doc.activeSheet;
    const result = await this.ui.chooseSheetTabColor(sheet.tabColor ?? null);
    if (result === null || tab.doc !== doc) {
      return;
    }
    this.state.setSheetTabColor(tab, sheet.id, result.action === 'apply' ? result.color : undefined);
  }

  /**
   * Duplicate the active worksheet. Large worksheets are copied in cooperative
   * time slices behind a percentage progress label, and again from the start
   * when the workbook is edited meanwhile; the copy is built to the side and
   * only inserted once it is complete, so stopping leaves the workbook
   * exactly as it was.
   */
  async duplicateWorksheet(tab: Tab): Promise<void> {
    const doc = tab.doc;
    if (!isWorkbook(doc) || !this.canAddWorksheet(doc)) {
      return;
    }
    const source = doc.activeSheet;
    const suggested = doc.uniqueSheetName(t('sheet.copyName', { name: source.name }));
    const result = await this.ui.promptSheetName('duplicate', suggested, (candidate) =>
      this.validateSheetName(doc, candidate),
    );
    if (result === null || tab.doc !== doc) {
      return;
    }
    const finalName = result.name.trim();
    let prebuilt: Worksheet | undefined;
    if (source.rowCount * source.columnCount > LARGE_OP_CELLS) {
      const label = t('loading.duplicatingSheet', { name: source.name });
      const built = await withBusy(this.ui, label, () =>
        readUnchanged(tab, async (isChanged) => {
          const shell = tab.doc === doc ? doc.duplicateWorksheetShell(source.id, finalName) : null;
          if (!shell) {
            return null;
          }
          const completed = await forEachIndexSliced(source.rowCount, (r) => source.copyRowInto(r, shell), {
            onProgress: (done, total) => showProgress(this.ui, label, done, total),
            shouldStop: isChanged,
          });
          // An abandoned copy is simply discarded: nothing was inserted.
          return completed ? shell : null;
        }),
      );
      if (!built) {
        return;
      }
      prebuilt = built;
    }
    const copy = this.state.duplicateSheet(tab, source.id, finalName, prebuilt);
    if (copy) {
      this.ui.notify(t('notify.sheetDuplicated', { name: copy.name }), 'info');
    }
  }

  /**
   * Delete the active worksheet. A workbook always keeps at least one
   * worksheet. Deletion is confirmed whenever the worksheet holds meaningful
   * content — cell data, a filter, or non-default display settings — or when
   * formulas elsewhere reference it, and the confirmation states how many
   * formulas will become #REF!.
   */
  async deleteWorksheet(tab: Tab): Promise<void> {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return;
    }
    if (!doc.staysShown([doc.activeSheetId])) {
      const others = doc.sheetCount > 1;
      this.ui.notify(t(others ? 'notify.cannotDeleteShownSheet' : 'notify.cannotDeleteLastSheet'), 'warn');
      return;
    }
    const sheet = doc.activeSheet;
    const references = this.state.countReferencesToSheet(doc, sheet.id);
    const charts = doc.sheets
      .filter((other) => other.id !== sheet.id)
      .reduce((n, other) => n + other.objects.filter((o) => showsSheet([o], [sheet.id])).length, 0);
    const meaningful =
      sheet.hasAnyContent() ||
      sheet.filter !== null ||
      sheet.displayZoom !== undefined ||
      sheet.displayColWidths.some((w) => w > 0) ||
      references > 0 ||
      charts > 0;
    if (meaningful) {
      const ok = await this.ui.confirmDeleteSheet(sheet.name, references, charts);
      if (!ok || tab.doc !== doc) {
        return;
      }
    }
    if (this.state.deleteSheet(tab, sheet.id)) {
      this.ui.notify(t('notify.sheetDeleted', { name: sheet.name }), 'info', tab);
    }
  }

  /** Move the active worksheet within the workbook's worksheet order. */
  moveActiveWorksheet(tab: Tab, id: WorksheetMove): void {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return;
    }
    const from = doc.sheetIndex(doc.activeSheetId);
    const last = doc.sheetCount - 1;
    const to =
      id === 'worksheet.moveLeft'
        ? (shownBeside(doc, -1) ?? from)
        : id === 'worksheet.moveRight'
          ? (shownBeside(doc, 1) ?? from)
          : id === 'worksheet.moveFirst'
            ? 0
            : last;
    if (this.state.moveSheet(tab, doc.activeSheetId, to)) {
      this.ui.notify(
        t('notify.sheetMoved', {
          name: doc.activeSheet.name,
          pos: doc.sheetIndex(doc.activeSheetId) + 1,
          total: doc.sheetCount,
        }),
        'info',
      );
    }
  }

  /** Activate the next/previous worksheet that is not hidden, wrapping around. */
  cycleWorksheet(tab: Tab, step: 1 | -1): void {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return;
    }
    const shown = doc.shownSheets;
    const next = shownBeside(doc, step);
    const sheet = next === null ? shown[step === 1 ? 0 : shown.length - 1] : doc.sheets[next];
    this.state.setActiveSheet(tab, sheet.id);
  }

  /**
   * The runs of rows in `top..bottom` an active filter leaves visible, as
   * `{ index, count }` blocks top to bottom (the whole span when nothing is
   * filtered).
   */
  private visibleRowBlocks(tab: Tab, top: number, bottom: number): Array<{ index: number; count: number }> {
    const hidden = this.state.hiddenRows(tab);
    if (!hidden || hidden.size === 0) {
      return [{ index: top, count: bottom - top + 1 }];
    }
    const blocks: Array<{ index: number; count: number }> = [];
    let start = -1;
    for (let row = top; row <= bottom + 1; row++) {
      const visible = row <= bottom && !hidden.has(row);
      if (visible && start < 0) {
        start = row;
      } else if (!visible && start >= 0) {
        blocks.push({ index: start, count: row - start });
        start = -1;
      }
    }
    return blocks;
  }

  /**
   * The document whose rows or columns `id` changes: a CSV file itself where
   * that can be done, or a spreadsheet, which a CSV file is converted to once
   * the user agrees. Null when nothing is to be done.
   *
   * A still-unsaved CSV tab created by `File > New CSV` (`tab.neverSaved`)
   * changes its CSV document directly, skipping the conversion prompt
   * entirely: there is no on-disk byte layout to protect yet (#479). Any
   * other CSV file is changed directly too, and keeps every other byte
   * (knowledge/domains/csv-preservation-guarantee.md). A JSONL file asks to
   * convert for all but deleting rows: its columns are the keys of its lines.
   */
  private async documentFor(tab: Tab, id: SheetOpId): Promise<EditorDocument | null> {
    if (isCsv(tab.doc) && (tab.neverSaved || id === 'sheet.deleteRows')) {
      return tab.doc;
    }
    if (!changesInFile(tab)) {
      return this.ensureRsf(tab, 'structure');
    }
    const isColumns = CHANGES_COLUMNS.has(id);
    const answer = await (isColumns ? mayChangeColumns : mayInsertRows)(
      this.columns,
      tab,
      !isMinimalEdition(),
    );
    return answer === 'convert'
      ? this.ensureRsf(tab, isColumns ? 'columns' : 'insertRows')
      : answer && tab.doc;
  }

  /** Inserts `count` empty rows at `at`, in a spreadsheet or in the CSV file itself ({@link documentFor}). */
  private async insertRows(tab: Tab, at: number, count: number): Promise<void> {
    const tellViewChanges = viewNotices(this.ui, tab);
    const isDone =
      this.state.insertRows(tab, at, count) ||
      // After a quote that nothing closes, no row can be added where it is.
      (changesInFile(tab) &&
        (await this.ensureRsf(tab, 'insertRows')) !== null &&
        this.state.insertRows(tab, at, count));
    if (isDone) {
      tellViewChanges();
    }
  }

  /** Inserts `count` columns at `at`, in a spreadsheet or in the CSV file itself ({@link documentFor}). */
  private async insertColumns(tab: Tab, at: number, count: number): Promise<void> {
    if (changesInFile(tab)) {
      await insertCsvColumns(this.columns, tab, at, count);
      return;
    }
    const tellViewChanges = viewNotices(this.ui, tab);
    if (this.state.insertCols(tab, at, count)) {
      tellViewChanges();
    }
  }

  /** Row/column structural commands, driven by the selected range. */
  async runSheetOp(tab: Tab, id: SheetOpId): Promise<void> {
    const range = this.state.selectedRange(tab);
    if (!range) {
      return;
    }
    const doc = await this.documentFor(tab, id);
    if (!doc) {
      return;
    }
    const clampedRange = this.state.selectedRange(tab) ?? range;
    const rows = clampedRange.bottom - clampedRange.top + 1;
    const cols = clampedRange.right - clampedRange.left + 1;
    const tellViewChanges = viewNotices(this.ui, tab);
    const done = (applied: boolean): void => {
      if (applied) {
        tellViewChanges();
      }
    };
    switch (id) {
      case 'sheet.insertRowAbove':
        await this.insertRows(tab, clampedRange.top, rows);
        return;
      case 'sheet.insertRowBelow':
        await this.insertRows(tab, clampedRange.bottom + 1, rows);
        return;
      case 'sheet.deleteRows': {
        // With a filter on, only the rows it leaves visible are deleted: the
        // hidden rows between them were never seen, so they stay.
        const blocks = this.visibleRowBlocks(tab, clampedRange.top, clampedRange.bottom);
        const visible = blocks.reduce((sum, block) => sum + block.count, 0);
        if (visible === 0) {
          return;
        }
        if (visible >= doc.rowCount) {
          this.ui.notify(t('notify.cannotDeleteAll'), 'warn');
          return;
        }
        if (isCsv(doc) && !tab.neverSaved && refusesCsvRowDeletion(this.ui, doc, rowsOfBlocks(blocks))) {
          return;
        }
        // A protected file asks to start editing before the confirmation, not after it.
        if (!(await offerEditAccess(this.ui, this.state, tab))) {
          return;
        }
        if (blocks.some((block) => this.state.hasContent(tab, 'row', block.index, block.count))) {
          const ok = await this.ui.confirm(
            t('dialog.deleteRows.title'),
            mentionHidden(
              t(visible < rows ? 'dialog.deleteRows.visibleMessage' : 'dialog.deleteRows.message', {
                n: visible,
                hidden: rows - visible,
              }),
              tab,
              'row',
              blocks,
            ),
            t('dialog.delete.ok'),
            t('dialog.delete.cancel'),
          );
          if (!ok) {
            return;
          }
        }
        done(this.state.deleteRowBlocks(tab, blocks));
        return;
      }
      case 'sheet.insertColLeft':
        await this.insertColumns(tab, clampedRange.left, cols);
        return;
      case 'sheet.insertColRight':
        await this.insertColumns(tab, clampedRange.right + 1, cols);
        return;
      case 'sheet.deleteCols': {
        // Notes above the table of a CSV file can be wider than the table.
        const all = changesInFile(tab) && isCsv(doc) ? tableWidth(doc) : doc.columnCount;
        if (clampedRange.left === 0 && cols >= all) {
          this.ui.notify(t('notify.cannotDeleteAll'), 'warn');
          return;
        }
        if (!(await offerEditAccess(this.ui, this.state, tab))) {
          return;
        }
        if (this.state.hasContent(tab, 'col', clampedRange.left, cols)) {
          const ok = await this.ui.confirm(
            t('dialog.deleteCols.title'),
            mentionHidden(t('dialog.deleteCols.message', { n: cols }), tab, 'col', [
              { index: clampedRange.left, count: cols },
            ]),
            t('dialog.delete.ok'),
            t('dialog.delete.cancel'),
          );
          if (!ok) {
            return;
          }
        }
        if (changesInFile(tab)) {
          await deleteCsvColumns(this.columns, tab, clampedRange.left, cols);
          return;
        }
        done(this.state.deleteCols(tab, clampedRange.left, cols));
        return;
      }
    }
  }

  /**
   * Append one row or column at the very end of the sheet. Unlike
   * {@link runSheetOp}'s insert commands, this needs no selection — it backs
   * the always-visible "+" affordance next to the grid (#441), so a fresh,
   * empty document is never stuck at a single row/column with no selection
   * to insert relative to.
   */
  async appendAxis(tab: Tab, axis: 'row' | 'col'): Promise<void> {
    const doc = await this.documentFor(tab, axis === 'row' ? 'sheet.insertRowBelow' : 'sheet.insertColRight');
    if (!doc) {
      return;
    }
    if (axis === 'col') {
      await this.insertColumns(tab, doc.columnCount, 1);
      return;
    }
    await this.insertRows(tab, doc.rowCount, 1);
  }
}
