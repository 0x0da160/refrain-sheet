// SPDX-License-Identifier: MIT
import { isCsv, isWorkbook } from '../../core/editor-document';
import { encodeCsvExport } from '../../core/interchange/csv-export';
import { tableFileBaseName } from '../../core/interchange/open-kind';
import { isFormula, shiftFormulaRefs } from '../../core/formula';
import type { CellChange, HistoryEntry, Operation } from '../../core/workbook/history';
import { LosslessDocument } from '../../core/csv/lossless-document';
import { makeRowsReady, type RowInsertion } from '../../core/csv/row-insertion';
import { runAtOnce } from '../../core/paced-work';
import { applyCellStylePatch } from '../../core/workbook/cell/style';
import { RsfDocument, RSF_EXTENSION } from '../../core/rsf/document';
import type { FreezePanes } from '../../core/workbook/worksheet';
import type { AppState } from './index';
import type { WorksheetsState } from './worksheets';
import { goesOnAs, keepSortFilter } from './after-save';
import type { Selection, Tab } from './types';
import { defaultSheetName, STICKY_COL_KEY, STICKY_KEY } from './defaults';
import { getLocale, t } from '../i18n';
import { clampSheetZoom, setSheetZoom, setWrapCellsPreference } from '../settings';
import { safeStorageSet } from '../storage';
import { resolveWrap, resolveZoom } from './view-layers';
import { rowHeightsAt } from '../../core/workbook/row-heights';
import { colWidthsAt, deleteColWidths, insertColWidths } from './col-widths';
import { refusesAxisMove, refusesInsertedCells } from './merged-cells';
import { planAxisMove } from './axis-move';
import { broughtFormats, type CopiedCells, formatIn, pastedCells, styleOps } from './entered';
import { insertedLinks } from './links';
import { deletionSnapshots, formulaRewrites, type StructuralRewrites } from './structural-rewrites';
import {
  filterAfterRowBlocksDeleted,
  shiftFilter,
  shiftHiddenRows,
  validateFilter,
  type SheetFilter,
} from '../../core/workbook/filter';

/**
 * Structural operations on RSF spreadsheet documents — row/column insert and
 * delete, pasted-range insertion, RSF conversion, save-baseline tracking, and
 * the view-only wrap/zoom/sticky-first-row settings. A few of these methods
 * (`applyWrap`, `appendAutoWrap`) are also called back into by `AppState`
 * itself, from the cell-edit and undo/redo paths that stay there.
 *
 * `insertRows`/`deleteRows`/`insertCols`/`deleteCols` additionally accept a
 * still-unsaved, freshly created CSV document (`Tab.neverSaved`) — see
 * `pushCsvStructure` (#479). That path never touches the RSF machinery: it
 * rebuilds the whole CSV document from its current values, since there is no
 * on-disk byte layout to protect yet. `deleteRows`/`deleteRowBlocks` also
 * accept any other CSV document: they delete whole rows and keep every other
 * byte of the file (`deleteCsvRows`).
 */
export class StructuralOpsState {
  constructor(
    private readonly state: AppState,
    private readonly worksheets: WorksheetsState,
    /** `EditingState.pushSteps`: one undoable entry built in steps. */
    private readonly pushSteps: (
      tab: Tab,
      label: string,
      sheetId: string | undefined,
      steps: Array<() => Operation[]>,
    ) => boolean,
  ) {}

  /**
   * Insert empty rows. Formula references in the whole sheet are adjusted
   * consistently; the structural change plus every formula rewrite form one
   * atomic history entry.
   */
  insertRows(tab: Tab, index: number, count: number): boolean {
    const doc = tab.doc;
    if (isCsv(doc)) {
      return count > 0 && this.insertCsvRows(tab, { at: index, count });
    }
    if (!isWorkbook(doc) || count < 1) {
      return false;
    }
    const rewrites = formulaRewrites(doc, 'row', 'insert', index, count);
    const sheetId = doc.activeSheetId;
    const entry: HistoryEntry = {
      label: 'history.insertRows',
      sheetId,
      ops: [
        ...this.worksheets.filterShiftOpsFor(doc, 'row', 'insert', index, count),
        ...rewrites.ahead,
        {
          type: 'rows',
          action: 'insert',
          index,
          count,
          data: Array.from({ length: count }, () => []),
          sheetId,
        },
        rewrites.active,
        ...rewrites.others,
      ],
    };
    return this.state.pushEntry(tab, entry);
  }

  /**
   * Insert rows into a CSV where it stands and keep every other byte of its
   * file (knowledge/domains/csv-preservation-guarantee.md). False, changing
   * nothing, where that cannot be done (`makeRowsReady`). A filter moves with
   * its rows, as in a workbook; an active sort is cleared. `changes` to cells
   * above the new rows join the step. A new CSV, which is in no file yet, is
   * written anew, and gets the columns that the values need too.
   */
  insertCsvRows(
    tab: Tab,
    insertion: RowInsertion,
    changes: CellChange[] = [],
    label = 'history.insertRows',
  ): boolean {
    const before = tab.doc;
    if (isCsv(before) && tab.neverSaved) {
      return this.pushCsvStructure(tab, before, this.grownMatrix(before, insertion, changes), label);
    }
    const made = isCsv(before) ? runAtOnce(makeRowsReady(before, insertion)) : null;
    if (!made || !isCsv(before)) {
      return false;
    }
    const { doc, records } = made;
    doc.filter = before.filter;
    doc.sort = before.sort;
    goesOnAs(before, doc);
    tab.history.tableGrown(before, doc, records[0], records.length);
    tab.doc = doc;
    const { at, count } = insertion;
    let filter: { before: SheetFilter; after: SheetFilter | null } | undefined;
    if (doc.filter !== null) {
      const shifted = shiftFilter(doc.filter, 'row', 'insert', at, count);
      const after = shifted && validateFilter(shifted.filter, doc.rowCount + count, doc.columnCount);
      if (after) {
        const hidden = this.worksheets.hiddenRows(tab) ?? new Set<number>();
        this.worksheets.seedHiddenRows(after, shiftHiddenRows(hidden, 'insert', at, count));
      }
      filter = { before: doc.filter, after };
    }
    return this.state.pushEntry(tab, {
      label,
      ops: [
        { type: 'csvRows', action: 'restore', records, ...(filter ? { filter } : {}) },
        ...(changes.length > 0 ? [{ type: 'cells' as const, changes }] : []),
      ],
    });
  }

  /** Delete rows (never all of them). Referencing formulas get #REF! or clamped ranges. */
  deleteRows(tab: Tab, index: number, count: number): boolean {
    const doc = tab.doc;
    if (isCsv(doc)) {
      if (
        count < 1 ||
        index < 0 ||
        index + count > doc.rowCount ||
        count >= doc.rowCount // the last remaining rows cannot be deleted
      ) {
        return false;
      }
      if (!tab.neverSaved) {
        return this.deleteCsvRows(tab, doc, [{ index, count }]);
      }
      const rows = this.csvMatrix(doc);
      rows.splice(index, count);
      return this.pushCsvStructure(tab, doc, rows, 'history.deleteRows');
    }
    if (!isWorkbook(doc) || count < 1 || index < 0 || index + count > doc.rowCount) {
      return false;
    }
    if (count >= doc.rowCount) {
      return false; // the last remaining rows cannot be deleted
    }
    return this.state.pushEntry(tab, {
      label: 'history.deleteRows',
      sheetId: doc.activeSheetId,
      ops: [
        ...this.worksheets.filterShiftOpsFor(doc, 'row', 'delete', index, count),
        ...this.deleteRowsOps(doc, index, count),
      ],
    });
  }

  /**
   * Delete several separate blocks of rows as one undoable step — the rows
   * a filter leaves visible inside a selection, so the hidden rows between
   * them stay. Blocks are disjoint `{ index, count }`; they are deleted from
   * the bottom up, each with its own formula rewrites against the sheet as
   * the blocks below it left it, and the filter's range shrinks by every
   * deleted row while the rows it hid stay hidden.
   */
  deleteRowBlocks(tab: Tab, blocks: ReadonlyArray<{ index: number; count: number }>): boolean {
    const doc = tab.doc;
    const ordered = [...blocks].filter((b) => b.count > 0).sort((a, b) => b.index - a.index);
    const total = ordered.reduce((sum, b) => sum + b.count, 0);
    if (ordered.length === 0 || total >= doc.rowCount) {
      return false; // the last remaining rows cannot be deleted
    }
    if (ordered.some((b) => b.index < 0 || b.index + b.count > doc.rowCount)) {
      return false;
    }
    if (ordered.length === 1) {
      return this.deleteRows(tab, ordered[0].index, ordered[0].count);
    }
    if (isCsv(doc)) {
      if (!tab.neverSaved) {
        return this.deleteCsvRows(tab, doc, ordered);
      }
      const rows = this.csvMatrix(doc);
      for (const block of ordered) {
        rows.splice(block.index, block.count);
      }
      return this.pushCsvStructure(tab, doc, rows, 'history.deleteRows');
    }
    if (!isWorkbook(doc)) {
      return false;
    }
    const sheetId = doc.activeSheetId;
    return this.pushSteps(
      tab,
      'history.deleteRows',
      sheetId,
      ordered.map((block) => () => [
        ...this.worksheets.filterShiftOpsFor(doc, 'row', 'delete', block.index, block.count),
        ...this.deleteRowsOps(doc, block.index, block.count),
      ]),
    );
  }

  /**
   * Delete whole rows of a CSV file that has a file behind it, keeping every
   * other byte (knowledge/domains/csv-preservation-guarantee.md): one `csvRows` entry,
   * whatever the number of blocks. False, changing nothing, when the
   * deletion is refused (`checkRowDeletion`); the command checks first and
   * says why. A filter moves with its rows, as in a workbook.
   */
  private deleteCsvRows(
    tab: Tab,
    doc: LosslessDocument,
    blocks: ReadonlyArray<{ index: number; count: number }>,
  ): boolean {
    const rows: number[] = [];
    for (const block of blocks) {
      for (let row = block.index; row < block.index + block.count; row++) rows.push(row);
    }
    const check = doc.checkRowDeletion(rows);
    if (!check.ok) {
      return false;
    }
    // The filter's range moves with its rows, and the rows it hid stay hidden.
    let filter: { before: SheetFilter; after: SheetFilter | null } | undefined;
    if (doc.filter !== null) {
      const hidden = this.worksheets.hiddenRows(tab) ?? new Set<number>();
      const moved = filterAfterRowBlocksDeleted(doc.filter, hidden, blocks, doc.rowCount, doc.columnCount);
      if (moved) {
        this.worksheets.seedHiddenRows(moved.filter, moved.hidden);
      }
      filter = { before: doc.filter, after: moved?.filter ?? null };
    }
    return this.state.pushEntry(tab, {
      label: 'history.deleteRows',
      ops: [{ type: 'csvRows', action: 'delete', records: check.records, ...(filter ? { filter } : {}) }],
    });
  }

  /** The operations deleting rows `index..index+count-1` of the active sheet as it is now (no filter op). */
  private deleteRowsOps(doc: RsfDocument, index: number, count: number): Operation[] {
    const data: string[][] = [];
    for (let r = index; r < index + count; r++) {
      const row: string[] = [];
      for (let c = 0; c < doc.columnCount; c++) {
        row.push(doc.getValue(r, c));
      }
      data.push(row);
    }
    const rewrites = formulaRewrites(doc, 'row', 'delete', index, count);
    const sheetId = doc.activeSheetId;
    return [
      ...deletionSnapshots(doc, 'row', index, count),
      ...rewrites.ahead,
      {
        type: 'rows',
        action: 'delete',
        index,
        count,
        data,
        sheetId,
        heights: rowHeightsAt(doc.activeSheet.rowHeights, index, count),
      },
      rewrites.active,
      ...rewrites.others,
    ];
  }

  insertCols(tab: Tab, index: number, count: number): boolean {
    const doc = tab.doc;
    if (isCsv(doc)) {
      if (!tab.neverSaved || count < 1) {
        return false;
      }
      const rows = this.csvMatrix(doc);
      for (const row of rows) {
        row.splice(index, 0, ...Array.from({ length: count }, () => ''));
      }
      return this.pushCsvStructure(tab, doc, rows, 'history.insertCols', {
        before: tab.colWidths.slice(),
        after: insertColWidths(tab.colWidths, index, count),
      });
    }
    if (!isWorkbook(doc) || count < 1) {
      return false;
    }
    const rewrites = formulaRewrites(doc, 'col', 'insert', index, count);
    const sheetId = doc.activeSheetId;
    const entry: HistoryEntry = {
      label: 'history.insertCols',
      sheetId,
      ops: [
        ...this.worksheets.filterShiftOpsFor(doc, 'col', 'insert', index, count),
        ...rewrites.ahead,
        {
          type: 'cols',
          action: 'insert',
          index,
          count,
          data: Array.from({ length: count }, () => []),
          sheetId,
        },
        rewrites.active,
        ...rewrites.others,
      ],
    };
    return this.state.pushEntry(tab, entry);
  }

  deleteCols(tab: Tab, index: number, count: number): boolean {
    const doc = tab.doc;
    if (isCsv(doc)) {
      if (
        !tab.neverSaved ||
        count < 1 ||
        index < 0 ||
        index + count > doc.columnCount ||
        count >= doc.columnCount
      ) {
        return false;
      }
      const rows = this.csvMatrix(doc);
      for (const row of rows) {
        row.splice(index, count);
      }
      return this.pushCsvStructure(tab, doc, rows, 'history.deleteCols', {
        before: tab.colWidths.slice(),
        after: deleteColWidths(tab.colWidths, index, count),
      });
    }
    if (!isWorkbook(doc) || count < 1 || index < 0 || index + count > doc.columnCount) {
      return false;
    }
    if (count >= doc.columnCount) {
      return false;
    }
    const data: string[][] = Array.from({ length: count }, (_, i) => {
      const col: string[] = [];
      for (let r = 0; r < doc.rowCount; r++) {
        col.push(doc.getValue(r, index + i));
      }
      return col;
    });
    const rewrites = formulaRewrites(doc, 'col', 'delete', index, count);
    const sheetId = doc.activeSheetId;
    const entry: HistoryEntry = {
      label: 'history.deleteCols',
      sheetId,
      ops: [
        ...this.worksheets.filterShiftOpsFor(doc, 'col', 'delete', index, count),
        ...deletionSnapshots(doc, 'col', index, count),
        ...rewrites.ahead,
        {
          type: 'cols',
          action: 'delete',
          index,
          count,
          data,
          sheetId,
          widths: colWidthsAt(tab.colWidths, index, count),
        },
        rewrites.active,
        ...rewrites.others,
      ],
    };
    return this.state.pushEntry(tab, entry);
  }

  /**
   * Move `count` whole rows/columns from `from` to the boundary `to` as one
   * undoable reorder; see `planAxisMove` for how it is recorded.
   */
  moveAxis(tab: Tab, axis: 'row' | 'col', from: number, count: number, to: number): boolean {
    const doc = tab.doc;
    if (!isWorkbook(doc) || refusesAxisMove(this.state, tab, axis, from, count, to)) {
      return false;
    }
    const entry = planAxisMove(doc, tab.colWidths, this.state.filterClearOpsFor(doc), axis, from, count, to);
    return entry !== null && this.state.pushEntry(tab, entry);
  }

  /**
   * Insert a copied rectangular range at `at`, shifting existing cells by
   * inserting whole rows (`down`) or whole columns (`right`) across the sheet.
   * Whole-axis insertion keeps every formula consistent: references are
   * adjusted by the same rules as Insert Rows/Columns, and relative references
   * in the inserted formulas shift by the offset from the copy origin (like a
   * paste). The structural insertion, all formula rewrites, and the inserted
   * values, with the copied `links` and number formats, form one atomic, singly-undoable history entry.
   */
  insertCopiedCells(
    tab: Tab,
    at: Selection,
    { matrix, origin, links, looks }: CopiedCells,
    direction: 'down' | 'right',
  ): boolean {
    const doc = tab.doc;
    if (!isWorkbook(doc) || !matrix.length || refusesInsertedCells(this.state, tab, at, matrix, direction)) {
      return false;
    }
    const height = matrix.length;
    const width = matrix[0].length;
    const sheetId = doc.activeSheetId;
    const ops: Operation[] = [...this.state.filterClearOpsFor(doc)];
    const insert = (type: 'rows' | 'cols', index: number, count: number): void => {
      const data = Array.from({ length: count }, () => []);
      if (count > 0) ops.push({ type, action: 'insert', index, count, data, sheetId });
    };
    let rewrites: StructuralRewrites;
    if (direction === 'down') {
      rewrites = formulaRewrites(doc, 'row', 'insert', at.row, height);
      ops.push(...rewrites.ahead);
      insert('rows', at.row, height);
      insert('cols', doc.columnCount, at.col + width - doc.columnCount);
    } else {
      rewrites = formulaRewrites(doc, 'col', 'insert', at.col, width);
      ops.push(...rewrites.ahead);
      insert('cols', at.col, width);
      insert('rows', doc.rowCount, at.row + height - doc.rowCount);
    }
    ops.push(...rewrites.others);
    const deltaRow = origin ? at.row - origin.row : 0;
    const deltaCol = origin ? at.col - origin.col : 0;
    const inputs: CellChange[] = [];
    for (let i = 0; i < height; i++) {
      for (let j = 0; j < width; j++) {
        let value = matrix[i][j];
        if (value === '') {
          continue; // freshly inserted cells are already empty
        }
        if (origin && isFormula(value) && (deltaRow !== 0 || deltaCol !== 0)) {
          value = shiftFormulaRefs(value, deltaRow, deltaCol);
        }
        inputs.push({ row: at.row + i, col: at.col + j, before: '', after: value });
      }
    }
    const { changes, styles } = looks
      ? {
          changes: inputs,
          styles: broughtFormats(doc, inputs, formatIn(looks, { top: at.row, left: at.col }), true),
        }
      : pastedCells(doc, inputs, true);
    ops.push(rewrites.active, { type: 'cells', changes, sheetId }, ...styleOps(styles, sheetId));
    if (links && links.length > 0) {
      ops.push(
        ...insertedLinks(doc.activeSheet, direction === 'down' ? 'row' : 'col', matrix, at, links, ops),
      );
    }
    const applied = this.state.pushEntry(tab, { label: 'history.insertCells', sheetId, ops }, changes);
    if (applied) {
      this.state.setSelection(
        tab,
        { row: at.row, col: at.col },
        { row: at.row + height - 1, col: at.col + width - 1 },
      );
    }
    return applied;
  }

  /** True when any cell in the given rows (or columns) is non-empty. */
  hasContent(tab: Tab, axis: 'row' | 'col', index: number, count: number): boolean {
    const doc = tab.doc;
    for (let i = index; i < index + count; i++) {
      const limit = axis === 'row' ? doc.fieldCount(i) : doc.rowCount;
      for (let j = 0; j < limit; j++) {
        const value = axis === 'row' ? doc.getValue(i, j) : doc.getValue(j, i);
        if (value !== '') {
          return true;
        }
      }
    }
    return false;
  }

  /** {@link csvMatrix} with `insertion` and the `changes` made, as wide as they need it. */
  private grownMatrix(
    doc: LosslessDocument,
    { at, count, values }: RowInsertion,
    changes: readonly CellChange[],
  ): string[][] {
    const now = this.csvMatrix(doc);
    const added = Array.from({ length: count }, (_, n) => [...(values?.(n) ?? [])]);
    for (const { row, col, after } of changes) {
      now[row][col] = after ?? doc.getOriginalValue(row, col);
    }
    const rows = [...now.slice(0, at), ...added, ...now.slice(at)];
    const width = rows.reduce((most, row) => Math.max(most, row.length), doc.columnCount);
    return rows.map((row) => Array.from({ length: width }, (_, col) => row[col] ?? ''));
  }

  /** The full current values of a CSV document as a row-major matrix, rectangular at `columnCount`. */
  private csvMatrix(doc: LosslessDocument): string[][] {
    const rows: string[][] = [];
    for (let r = 0; r < doc.rowCount; r++) {
      const row: string[] = [];
      for (let c = 0; c < doc.columnCount; c++) {
        row.push(doc.getValue(r, c));
      }
      rows.push(row);
    }
    return rows;
  }

  /**
   * Re-encode `rows` as CSV bytes (the document's own delimiter/encoding/BOM,
   * `\n` line endings — matching how `newCsvDocument` seeds a blank CSV) and
   * push the whole-document swap as one undoable `csvStructure` entry. The
   * blank cells a structural edit introduces are always representable, so the
   * encode cannot fail in practice; a failure just aborts the edit rather than
   * committing something unrepresentable.
   */
  private pushCsvStructure(
    tab: Tab,
    before: LosslessDocument,
    rows: string[][],
    label: string,
    colWidths?: { before: number[]; after: number[] },
  ): boolean {
    const result = encodeCsvExport(rows, before.delimiter, {
      encoding: before.encoding,
      bom: before.hasBom,
      lineEnding: 'lf',
      delimiter: 'keep',
      quoteStyle: 'minimal',
    });
    if (!result.ok) {
      return false;
    }
    // The rebuilt table starts unsorted and unfiltered. Undo brings the old
    // table back with its filter but, as in a workbook, not its sort.
    before.sort = null;
    const after = LosslessDocument.fromBytes(result.bytes, {
      encoding: before.encoding,
      delimiter: before.delimiter,
    });
    // The values typed so far are no edits any more, but still in no file.
    after.markUnsaved();
    return this.state.pushEntry(tab, {
      label,
      ops: [{ type: 'csvStructure', before, after, ...(colWidths ? { colWidths } : {}) }],
    });
  }

  /**
   * Convert a CSV tab to an RSF spreadsheet document (explicit, user
   * confirmed). The tab is renamed to `.rsf` and detached from the original
   * file, on this device or on Google Drive, so the `.csv` can never be
   * silently overwritten. The new document is in no file yet, so it counts as
   * unsaved, whatever the user does next. The undo history is cleared (the
   * conversion itself is not undoable; the original file stays untouched).
   */
  convertToRsf(tab: Tab, prebuilt?: RsfDocument): RsfDocument | null {
    if (!isCsv(tab.doc)) {
      return isWorkbook(tab.doc) ? (tab.doc as RsfDocument) : null;
    }
    const base = tableFileBaseName(tab.name);
    const name = `${base}${RSF_EXTENSION}`;
    // `prebuilt` comes from the time-sliced conversion of large documents
    // (identical content, collected with progress instead of one long loop).
    const doc = workbookOfTable(tab, tab.doc, name, prebuilt);
    doc.markUnsaved();
    tab.doc = doc;
    tab.name = name;
    tab.handle = null;
    tab.diskStamp = null;
    tab.drive = null;
    tab.fileSize = null;
    tab.lastSave = null;
    tab.isUnconfirmed = false;
    tab.history.clear();
    tab.rsfSaveExplained = false;
    this.state.clampSelection(tab);
    this.state.emit('tabs');
    return doc;
  }

  /**
   * Explicit `Convert to RSF…`: build a new RSF spreadsheet from a CSV tab's
   * current (edited) values and open it in a new active tab. The source CSV
   * tab, its unsaved edits, its file handle, and the file on disk are all left
   * untouched — this never converts in place. The new document is marked
   * unsaved (it exists only in memory until saved). Returns the new document,
   * or null when the tab is not a CSV.
   */
  convertToRsfNewTab(tab: Tab, prebuilt?: RsfDocument): RsfDocument | null {
    if (!isCsv(tab.doc)) {
      return null;
    }
    const base = tableFileBaseName(tab.name);
    const name = `${base}${RSF_EXTENSION}`;
    const doc = workbookOfTable(tab, tab.doc, name, prebuilt);
    doc.markUnsaved();
    this.state.addTab(name, doc, null);
    return doc;
  }

  /**
   * Turn wrapping on/off for the active tab. Purely visual: it never changes
   * document content, CSV bytes, or the dirty state. A worksheet remembers the
   * choice (the narrowest level, so it wins) for persistence with the next
   * save. For a CSV table, which has nowhere to keep it, it becomes the
   * last-used value, which the next CSV table opens with.
   */
  setWrapCells(wrap: boolean): void {
    const tab = this.state.activeTab;
    if (!(tab && isWorkbook(tab.doc))) {
      setWrapCellsPreference(wrap);
    }
    if (!tab) {
      this.state.emit('view');
      return;
    }
    this.applyWrap(tab, wrap);
    this.state.emit('view');
  }

  /**
   * Set a tab's (and its active worksheet's) wrap state without emitting.
   * Also called back into by `AppState.applyOp` when undo/redo replays a
   * recorded `wrap` operation.
   */
  applyWrap(tab: Tab, wrap: boolean, sheetId?: string): void {
    if (isWorkbook(tab.doc)) {
      tab.doc.setDisplayWrapOn(sheetId, wrap);
      // Only the *active* worksheet's state is what the grid renders.
      if (sheetId === undefined || sheetId === tab.doc.activeSheetId) {
        tab.wrapCells = wrap;
      }
      return;
    }
    tab.wrapCells = wrap;
  }

  /**
   * Re-resolve every open tab's zoom and wrap, after a browser- or file-level
   * setting changed (File > Settings…). Does not emit. A plain CSV tab has no
   * worksheet level, so it takes the browser setting (or the last-used value).
   */
  reapplyViewSettings(): void {
    for (const tab of this.state.tabs) {
      tab.zoom = resolveZoom(tab.doc).value;
      tab.wrapCells = resolveWrap(tab.doc).value;
    }
  }

  /**
   * Number of formula cells whose evaluated value an edit will inspect when
   * deciding whether wrapping must be turned on. Literal (non-formula) values
   * are free to check — the committed text *is* what is displayed — so this
   * bound only applies to formulas, whose result must actually be computed.
   * Beyond it the automatic enable is simply not triggered; wrapping remains
   * available from the View menu.
   */
  private static readonly AUTO_WRAP_FORMULA_SCAN_LIMIT = 20_000;

  /**
   * The cells of `changes` whose text has a line break now, up to the first
   * `most` of them.
   *
   * The decision is made on the **displayed** value, never on formula source:
   * `="a\nb"` is a formula whose *result* contains a line break, while
   * `=CONCAT(A1,"\n")` written as source text with an escape sequence is
   * not a line break at all. Literal values are checked directly; formula
   * cells are evaluated (bounded by
   * {@link StructuralOpsState.AUTO_WRAP_FORMULA_SCAN_LIMIT}).
   */
  private withLineBreaks(
    { doc }: Tab,
    changes: readonly CellChange[],
    sheetId: string | undefined,
    most: number,
  ): CellChange[] {
    let formulasScanned = 0;
    const found: CellChange[] = [];
    for (const change of changes) {
      const { row, col, after } = change;
      if (after === null) {
        continue; // a revert to the original CSV value cannot introduce one
      }
      let shown = after;
      if (isFormula(after)) {
        if (formulasScanned >= StructuralOpsState.AUTO_WRAP_FORMULA_SCAN_LIMIT) {
          continue;
        }
        formulasScanned += 1;
        shown =
          isWorkbook(doc) && sheetId !== undefined
            ? doc.getSheetDisplayValue(sheetId, row, col)
            : doc.getDisplayValue(row, col);
      }
      if (shown.includes('\n') && found.push(change) >= most) {
        break;
      }
    }
    return found;
  }

  /**
   * Show every line of text that `changes` brought a line break to: a cell
   * of a worksheet wraps its text from then on, and a CSV table, whose cells
   * have no look of their own, wraps as a whole, which is announced politely.
   * It is applied and appended to `ops`, so the edit and the display change
   * undo together as one operation.
   *
   * Call *after* the cell changes have been applied, so the values inspected
   * are the committed ones. Called back into by `AppState.editCell`/
   * `bulkEdit`/`pushEntry`, which stay on `AppState` because they also drive
   * plain cell edits, not just structural ones.
   */
  appendAutoWrap(tab: Tab, changes: readonly CellChange[], ops: Operation[], sheetId?: string): void {
    const { doc } = tab;
    if (tab.wrapCells || changes.length === 0) {
      return; // already wrapping: nothing to turn on
    }
    if (!isWorkbook(doc)) {
      if (this.withLineBreaks(tab, changes, sheetId, 1).length > 0) {
        ops.push({ type: 'wrap', before: false, after: true });
        this.applyWrap(tab, true);
        this.state.announce?.(t('notify.wrapEnabled'));
      }
      return;
    }
    const sheet = sheetId === undefined ? doc.activeSheet : doc.sheetById(sheetId);
    // Markdown/JSON/YAML/text worksheets are edited as documents, not cells:
    // their line breaks are content and "Wrap Long Rows" means nothing there.
    if (sheet?.kind !== 'grid') {
      return;
    }
    const looks = this.withLineBreaks(tab, changes, sheetId, Infinity).flatMap(({ row, col }) => {
      const before = sheet.getStyle(row, col);
      return before?.wrap === undefined && !before?.shrink
        ? [{ row, col, before, after: applyCellStylePatch(before, { wrap: true }) }]
        : [];
    });
    if (looks.length > 0) {
      ops.push({ type: 'styles', changes: looks, sheetId: sheet.id });
      for (const { row, col, after } of looks) sheet.setStyle(row, col, after);
    }
  }

  /**
   * Set the active tab's spreadsheet zoom (clamped percent). Purely visual:
   * it never changes document content, CSV bytes, or the dirty state. The
   * chosen zoom also becomes the last-used value (the fallback when no level
   * specifies one), and an RSF worksheet remembers it — the narrowest level,
   * so it wins — for persistence with the next save.
   */
  setTabZoom(tab: Tab, zoom: number): void {
    const z = clampSheetZoom(zoom);
    // A text worksheet's zoom is its own, not the grid's last-used value.
    if (!(isWorkbook(tab.doc) && tab.doc.activeSheet.kind !== 'grid')) {
      setSheetZoom(z);
    }
    if (isWorkbook(tab.doc)) {
      tab.doc.displayZoom = z;
      tab.xlsx?.zoomed.add(tab.doc.activeSheetId);
    }
    if (tab.zoom !== z) {
      tab.zoom = z;
      this.state.emit('view');
    }
  }

  setStickyFirstRow(sticky: boolean): void {
    this.clearActiveFreeze();
    this.state.stickyFirstRow = sticky;
    safeStorageSet(STICKY_KEY, sticky ? '1' : '0');
    this.state.emit('view');
  }

  setStickyFirstColumn(sticky: boolean): void {
    this.clearActiveFreeze();
    this.state.stickyFirstColumn = sticky;
    safeStorageSet(STICKY_COL_KEY, sticky ? '1' : '0');
    this.state.emit('view');
  }

  setTabFreeze(tab: Tab, freeze: FreezePanes | null): void {
    const next =
      freeze && (freeze.rows > 0 || freeze.cols > 0) ? { rows: freeze.rows, cols: freeze.cols } : null;
    tab.freeze = next;
    this.state.emit('view');
  }

  /** The sticky first row/column toggles replace the active tab's freeze-at-selection. */
  private clearActiveFreeze(): void {
    const tab = this.state.activeTab;
    if (tab) {
      tab.freeze = null;
    }
  }
}

/** The CSV table of `tab` as a workbook that shows it as before: sorted, filtered, and wrapped when it was. */
function workbookOfTable(
  tab: Tab,
  from: LosslessDocument,
  name: string,
  prebuilt?: RsfDocument,
): RsfDocument {
  const doc = prebuilt ?? RsfDocument.fromLossless(from, name, defaultSheetName(), getLocale());
  keepSortFilter(from, doc);
  if (tab.wrapCells) doc.displayWrap = true;
  doc.name = name;
  return doc;
}
