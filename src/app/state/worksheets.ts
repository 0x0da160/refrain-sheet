// SPDX-License-Identifier: MIT
import { embedChartData } from '../../core/workbook/sheet-charts';
import { activeSheetOf, isCsv, isWorkbook, workbookOf } from '../../core/editor-document';
import {
  conditionalFormatRangesEqual,
  type CellConditionalFormat,
} from '../../core/workbook/conditional-format';
import {
  findValidation,
  replacesValidation,
  validationRangesEqual,
  type CellValidation,
} from '../../core/workbook/data-validation';
import {
  computeHiddenRows,
  filtersEqual,
  shiftFilter,
  shiftHiddenRows,
  validateFilter,
  type SheetFilter,
} from '../../core/workbook/filter';
import { filterSourceOf } from './filter-source';
import {
  formulaReferencesSheet,
  invalidateSheetRefsInFormula,
  renameSheetInFormula,
} from '../../core/formula';
import type { CellChange, HistoryEntry, Operation } from '../../core/workbook/history';
import {
  MAX_WORKSHEETS,
  NEW_DOC_COLS,
  NEW_DOC_ROWS,
  type RsfDocument,
} from '../../core/workbook/rsf-document';
import { computeSortOrder, sortsEqual, type SheetSort } from '../../core/workbook/sort';
import type { Worksheet } from '../../core/workbook/worksheet';
import { PAPER_COLUMNS, PAPER_ROWS, PAPER_SQUARE } from '../../core/workbook/grid-paper';
import type { AppState } from './index';
import type { Tab } from './types';
import { decidedBySheet, resolveWrap, resolveZoom } from './view-layers';

type SheetOps = (sheet: Worksheet) => Operation[];

/**
 * Row filtering and worksheet lifecycle operations on RSF spreadsheet
 * documents/workbooks — hidden-row computation, filter set/clear, and
 * worksheet add/rename/duplicate/delete/reorder/activate. Extracted from
 * `AppState` as a cohesive slice (see issue #180, following the composition
 * pattern `StructuralOpsState` established in issue #179) — `AppState` still
 * exposes the same public methods, delegating to an instance of this class.
 * `activateSheet` and `adoptActiveSheetView` are also called back into by
 * `AppState` itself, from the undo/redo and sheet-op replay paths that stay
 * there.
 */
export class WorksheetsState {
  constructor(private readonly state: AppState) {}

  /**
   * Hidden-row snapshots per filter object. A filter's hidden set is computed
   * when the filter is applied/edited/restored (documented snapshot
   * semantics: editing cells afterwards does not re-evaluate the filter —
   * Data > Reapply Filter does). Filter objects are
   * immutable, so a WeakMap keyed by them caches undo/redo restores for free
   * and releases the sets with their filters.
   */
  private readonly hiddenRowsCache = new WeakMap<SheetFilter, Set<number>>();

  /**
   * The hidden data rows of a tab's active filter, or null when nothing is
   * filtered. Computed once per filter object (snapshot semantics — see
   * {@link hiddenRowsCache}); the filter-apply command seeds this with its
   * time-sliced result via {@link seedHiddenRows} so large filters never
   * compute twice.
   */
  hiddenRows(tab: Tab): Set<number> | null {
    const doc = tab.doc;
    if (doc.filter === null) {
      return null;
    }
    let hidden = this.hiddenRowsCache.get(doc.filter);
    if (!hidden) {
      hidden = computeHiddenRows(doc.filter, filterSourceOf(doc));
      this.hiddenRowsCache.set(doc.filter, hidden);
    }
    return hidden;
  }

  /** Pre-store a filter's hidden-row set (computed with slicing/progress). */
  seedHiddenRows(filter: SheetFilter, hidden: Set<number>): void {
    this.hiddenRowsCache.set(filter, hidden);
  }

  /** True when a row is hidden by the tab's active filter. */
  isRowHidden(tab: Tab, row: number): boolean {
    return this.hiddenRows(tab)?.has(row) ?? false;
  }

  /**
   * Set (or clear, with null) the document's filter as one atomic, undoable
   * history entry. Never touches cell values. On a CSV document the filter
   * is never saved, so it is set directly, like a sort: not undoable and the
   * file stays unchanged. Returns false when the filter is unchanged.
   */
  setFilter(tab: Tab, filter: SheetFilter | null): boolean {
    const doc = tab.doc;
    if (filtersEqual(doc.filter, filter)) {
      return false;
    }
    if (isCsv(doc)) {
      doc.filter = filter;
      this.state.emit('doc');
      return true;
    }
    const entry: HistoryEntry = {
      label: 'history.filter',
      ops: [{ type: 'filter', before: doc.filter, after: filter }],
    };
    return this.state.pushEntry(tab, entry);
  }

  /**
   * A filter-clearing operation to prepend to a structural entry that moves
   * rows or columns around (a drag-move, inserting copied cells) as part of
   * the same atomic entry: the stored range would otherwise silently drift
   * against the moved rows. Undo restores structure *and* filter together.
   */
  filterClearOpsFor(doc: RsfDocument): Operation[] {
    return this.filterClearOps(doc);
  }

  /**
   * The filter operation to prepend to a row/column insertion or deletion at
   * `index`: the range and its criteria move with the cells (see
   * `shiftFilter`), rows inserted inside the range join it, and the rows it
   * hid stay hidden — the snapshot moves with them rather than being
   * evaluated again. Criteria on a deleted column are dropped, and the
   * remaining ones are then evaluated afresh. When nothing of the filter can
   * remain (its header row, every data row or every column deleted, or the
   * range would grow past its bound), the filter is cleared instead.
   */
  filterShiftOpsFor(
    doc: RsfDocument,
    axis: 'row' | 'col',
    action: 'insert' | 'delete',
    index: number,
    count: number,
  ): Operation[] {
    const filter = doc.filter;
    if (filter === null) {
      return [];
    }
    const delta = action === 'insert' ? count : -count;
    const rows = doc.rowCount + (axis === 'row' ? delta : 0);
    const cols = doc.columnCount + (axis === 'col' ? delta : 0);
    const shifted = shiftFilter(filter, axis, action, index, count);
    const after = shifted ? validateFilter(shifted.filter, rows, cols) : null;
    if (after !== null && shifted !== null && !shifted.dropped) {
      const hidden = this.hiddenRowsCache.get(filter) ?? computeHiddenRows(filter, filterSourceOf(doc));
      this.hiddenRowsCache.set(
        after,
        axis === 'row' ? shiftHiddenRows(hidden, action, index, count) : hidden,
      );
    }
    return [{ type: 'filter', before: filter, after, sheetId: doc.activeSheetId }];
  }

  private filterClearOps(doc: RsfDocument): Operation[] {
    return doc.filter !== null
      ? [{ type: 'filter', before: doc.filter, after: null, sheetId: doc.activeSheetId }]
      : [];
  }

  /**
   * Display-order snapshots per sort object (mirrors {@link hiddenRowsCache}):
   * computed once when the sort is applied/edited, seeded by the time-sliced
   * apply command via {@link seedSortOrder} so large sorts never compute
   * twice. Sort objects are immutable, so a WeakMap keyed by them releases the
   * order array with its sort.
   */
  private readonly sortOrderCache = new WeakMap<SheetSort, number[]>();

  /**
   * The active sort's display order for a tab — `order[slot]` is the document
   * row to render/edit at display position `slot` — or null when nothing is
   * sorted. See {@link computeSortOrder} for the mapping rules (identity
   * outside the sort's range, and for rows an active filter hides).
   */
  sortOrder(tab: Tab): number[] | null {
    const doc = tab.doc;
    if (doc.sort === null) {
      return null;
    }
    let order = this.sortOrderCache.get(doc.sort);
    if (!order) {
      order = computeSortOrder(doc.sort, doc.rowCount, this.hiddenRows(tab), (r, c) =>
        doc.getDisplayValue(r, c),
      );
      this.sortOrderCache.set(doc.sort, order);
    }
    return order;
  }

  /** Pre-store a sort's display order (computed with slicing/progress). */
  seedSortOrder(sort: SheetSort, order: number[]): void {
    this.sortOrderCache.set(sort, order);
  }

  /**
   * Translate a display slot to the document row whose content belongs
   * there. Identity when the tab has no active sort.
   */
  docRow(tab: Tab, row: number): number {
    return this.sortOrder(tab)?.[row] ?? row;
  }

  /**
   * Inverse of {@link sortOrder}, per sort object (same lifetime as
   * `sortOrderCache`): the display slot a document row occupies.
   */
  private readonly sortSlotCache = new WeakMap<SheetSort, number[]>();

  /**
   * Translate a document row to the display slot its content currently
   * occupies. Identity when the tab has no active sort — the inverse of
   * {@link docRow}, used by keyboard navigation and hit-testing to walk the
   * grid in display order while every mutation still addresses document rows.
   */
  sortSlot(tab: Tab, row: number): number {
    const doc = tab.doc;
    if (doc.sort === null) {
      return row;
    }
    const sort = doc.sort;
    let inverse = this.sortSlotCache.get(sort);
    if (!inverse) {
      const order = this.sortOrder(tab) ?? [];
      inverse = new Array(order.length);
      for (let slot = 0; slot < order.length; slot++) {
        inverse[order[slot]] = slot;
      }
      this.sortSlotCache.set(sort, inverse);
    }
    return inverse[row] ?? row;
  }

  /**
   * Set (or clear, with null) the active worksheet's sort. Session-only view
   * state — like the current selection — so this is a direct mutation, not an
   * undoable history entry: it never touches cell values, never marks the
   * document dirty, and is never written to the saved container (nor to a
   * CSV file). Returns false when the sort is unchanged.
   */
  setSort(tab: Tab, sort: SheetSort | null): boolean {
    const doc = tab.doc;
    if (sortsEqual(doc.sort, sort)) {
      return false;
    }
    if (isCsv(doc)) {
      doc.sort = sort;
    } else {
      doc.activeSheet.sort = sort;
    }
    this.state.emit('doc');
    return true;
  }

  /**
   * Apply (add or replace) a data-validation rule on the active worksheet,
   * as one undoable history entry (rules are saved in the file). An existing
   * rule on the exact same range (or, for a column rule, on the same
   * columns) is replaced; other rules are left as-is, so several ranges can
   * each carry their own rule at once.
   */
  setValidation(tab: Tab, validation: CellValidation): boolean {
    const sheet = activeSheetOf(tab.doc);
    if (!sheet) {
      return false;
    }
    const next = sheet.validations.filter((v) => !replacesValidation(validation, v));
    next.push(validation);
    return this.replaceValidations(tab, sheet.id, sheet.validations, next, 'history.setValidation');
  }

  /** Clear the data-validation rule covering exactly `range`, if one exists (undoable). */
  clearValidation(tab: Tab, range: Pick<CellValidation, 'top' | 'left' | 'bottom' | 'right'>): boolean {
    const sheet = activeSheetOf(tab.doc);
    if (!sheet) {
      return false;
    }
    const next = sheet.validations.filter((v) => !validationRangesEqual(v, range));
    if (next.length === sheet.validations.length) {
      return false;
    }
    return this.replaceValidations(tab, sheet.id, sheet.validations, next, 'history.clearValidation');
  }

  private replaceValidations(
    tab: Tab,
    sheetId: string,
    before: readonly CellValidation[],
    after: readonly CellValidation[],
    label: string,
  ): boolean {
    return this.state.pushEntry(tab, {
      label,
      sheetId,
      ops: [{ type: 'validations', before, after, sheetId }],
    });
  }

  /** The rule covering exactly `range` on the active worksheet, or null. */
  validationForRange(
    tab: Tab,
    range: Pick<CellValidation, 'top' | 'left' | 'bottom' | 'right'>,
  ): CellValidation | null {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return null;
    }
    return doc.activeSheet.validations.find((v) => validationRangesEqual(v, range)) ?? null;
  }

  /** The rule applying to one cell on the active worksheet, or null. */
  validationAt(tab: Tab, row: number, col: number): CellValidation | null {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return null;
    }
    return findValidation(doc.activeSheet.validations, row, col);
  }

  /**
   * Apply (add or replace) a conditional-formatting rule for its exact range.
   * Session-only view state, not an undoable history entry and never saved
   * to the container — see {@link Worksheet.conditionalFormats}.
   */
  setConditionalFormat(tab: Tab, format: CellConditionalFormat): boolean {
    const sheet = activeSheetOf(tab.doc);
    if (!sheet) {
      return false;
    }
    const next = sheet.conditionalFormats.filter((cf) => !conditionalFormatRangesEqual(cf, format));
    next.push(format);
    sheet.conditionalFormats = next;
    this.state.emit('doc');
    return true;
  }

  /** Clear the conditional-formatting rule covering exactly `range`, if one exists. */
  clearConditionalFormat(
    tab: Tab,
    range: Pick<CellConditionalFormat, 'top' | 'left' | 'bottom' | 'right'>,
  ): boolean {
    const sheet = activeSheetOf(tab.doc);
    if (!sheet) {
      return false;
    }
    const next = sheet.conditionalFormats.filter((cf) => !conditionalFormatRangesEqual(cf, range));
    if (next.length === sheet.conditionalFormats.length) {
      return false;
    }
    sheet.conditionalFormats = next;
    this.state.emit('doc');
    return true;
  }

  /** The rule covering exactly `range` on the active worksheet, or null. */
  conditionalFormatForRange(
    tab: Tab,
    range: Pick<CellConditionalFormat, 'top' | 'left' | 'bottom' | 'right'>,
  ): CellConditionalFormat | null {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return null;
    }
    return doc.activeSheet.conditionalFormats.find((cf) => conditionalFormatRangesEqual(cf, range)) ?? null;
  }

  /** The comment on one cell of the active worksheet, or null. */
  commentAt(tab: Tab, row: number, col: number): string | null {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return null;
    }
    return doc.activeSheet.getComment(row, col);
  }

  /** The active tab's workbook, or null when it is not an RSF document. */
  activeWorkbook(): RsfDocument | null {
    const tab = this.state.activeTab;
    return workbookOf(tab?.doc);
  }

  /**
   * Snapshot the active worksheet's live view (selection, column widths)
   * into the worksheet, so switching away and back restores where you were.
   * Widths, and zoom/wrap unless they are inherited from the file or browser
   * level, are also written to the worksheet's persisted display settings,
   * which is what makes them per-worksheet in the saved file.
   */
  saveSheetView(tab: Tab, doc: RsfDocument): void {
    const view = doc.activeSheet.view;
    view.selection = tab.selection;
    view.anchor = tab.anchor;
    view.selectionKind = tab.selectionKind;
    view.colWidths = tab.colWidths.slice();
    view.freeze = tab.freeze;
    doc.activeSheet.displayColWidths = tab.colWidths.slice();
    // A zoom/wrap inherited from the file or browser level is not copied
    // into the worksheet, so it keeps following that level.
    if (decidedBySheet(resolveZoom(doc).source)) {
      doc.activeSheet.displayZoom = tab.zoom;
    }
    if (decidedBySheet(resolveWrap(doc).source)) {
      doc.activeSheet.displayWrap = tab.wrapCells;
    }
  }

  /**
   * Load the (now) active worksheet's remembered view into the tab. Called
   * back into by `AppState.applySheetOp` when undo/redo replays a worksheet
   * add/remove.
   */
  adoptActiveSheetView(tab: Tab, doc: RsfDocument): void {
    const sheet = doc.activeSheet;
    const view = sheet.view;
    tab.selection = view.selection ?? (sheet.rowCount > 0 ? { row: 0, col: 0 } : null);
    tab.anchor = view.anchor;
    tab.selectionKind = view.selectionKind;
    // Zoom and wrap are layered (worksheet > file > browser); the worksheet
    // level is written when it changes, so it is simply re-resolved here.
    tab.zoom = resolveZoom(doc).value;
    tab.colWidths = view.colWidths.length > 0 ? view.colWidths.slice() : sheet.displayColWidths.slice();
    tab.wrapCells = resolveWrap(doc).value;
    tab.freeze = view.freeze;
    tab.tabEntryCol = null;
    this.state.clampSelection(tab);
  }

  /**
   * Switch worksheets, preserving each worksheet's own view state. Called
   * back into by `AppState.applyEntry`/`applySheetOp` when undo/redo replays
   * a worksheet switch or add/remove.
   */
  activateSheet(tab: Tab, doc: RsfDocument, sheetId: string): void {
    if (doc.activeSheetId === sheetId) {
      return;
    }
    this.saveSheetView(tab, doc);
    if (doc.setActiveSheetId(sheetId)) {
      this.adoptActiveSheetView(tab, doc);
    }
  }

  /**
   * Activate a worksheet of the active workbook. Switching worksheets is a
   * view change, not a document edit: it is remembered in the container on the
   * next save but never marks the workbook dirty and is not undoable.
   */
  setActiveSheet(tab: Tab, sheetId: string): boolean {
    const doc = tab.doc;
    if (!isWorkbook(doc) || doc.activeSheetId === sheetId || !doc.sheetById(sheetId)) {
      return false;
    }
    this.activateSheet(tab, doc, sheetId);
    this.state.emit('sheets');
    return true;
  }

  /**
   * Toggle a worksheet's lock (Sheet ▸ Lock Sheet, or its tab context menu).
   * A plain, non-cryptographic protection flag — no password — that blocks
   * that worksheet's own cell edits and structural changes (see
   * `AppState`'s `refuseLockedSheetWrite`); every other worksheet in the
   * workbook stays editable. Like {@link setActiveSheet}, this is a direct
   * action, not undoable — but unlike it, the flag is persisted in the saved
   * container, so toggling it marks the workbook as having unsaved changes
   * (see `RsfDocument.setLockedOn`).
   */
  setSheetLocked(tab: Tab, sheetId: string, locked: boolean): boolean {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return false;
    }
    const sheet = doc.sheetById(sheetId);
    if (!sheet || sheet.locked === locked) {
      return false;
    }
    doc.setLockedOn(sheetId, locked);
    this.state.emit('sheets');
    return true;
  }

  /**
   * Add a new empty worksheet after the active one, as one atomic, undoable
   * operation, and activate it. `name` must already be validated and unique
   * (see the command layer).
   */
  addSheet(tab: Tab, name: string): Worksheet | null {
    return this.addBuilt(tab, 'history.addSheet', (doc) =>
      doc.createWorksheet(name, NEW_DOC_ROWS, NEW_DOC_COLS),
    );
  }

  /**
   * Add a new worksheet holding `rows` (row-major values; formulas stay
   * formulas) after the active one, as one atomic, undoable operation, and
   * activate it. The sheet is at least as large as a new empty one. `name`
   * must already be validated and unique (see the command layer); `extra` adds to the step.
   */
  addSheetFromValues(tab: Tab, name: string, rows: string[][], extra?: SheetOps): Worksheet | null {
    const doc = tab.doc;
    if (!isWorkbook(doc) || doc.sheetCount >= MAX_WORKSHEETS) {
      return null;
    }
    const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
    const padded = rows.slice();
    while (padded.length < NEW_DOC_ROWS) {
      padded.push([]);
    }
    const sheet = doc.createWorksheetFromValues(name, padded, Math.max(width, NEW_DOC_COLS));
    const index = doc.sheetIndex(doc.activeSheetId) + 1;
    this.saveSheetView(tab, doc);
    const applied = this.state.pushEntry(tab, {
      label: 'history.addSheet',
      ops: [{ type: 'sheets', op: { action: 'add', sheet, index } }, ...(extra?.(sheet) ?? [])],
    });
    if (!applied) {
      return null;
    }
    this.state.emit('sheets');
    return sheet;
  }

  /**
   * Add a new worksheet holding one empty Markdown, JSON, YAML or plain-text
   * document after the active one, as one atomic, undoable operation, and
   * activate it. `name` must already be validated and unique (see the
   * command layer). A document worksheet's lifecycle (undo, rename,
   * duplicate, delete, reorder) is the same `sheets` operation every other
   * worksheet uses; only its content model differs (see `Worksheet.kind`).
   * `text` is the document's content, empty by default.
   */
  addDocumentSheet(
    tab: Tab,
    kind: 'markdown' | 'json' | 'yaml' | 'text',
    name: string,
    text = '',
  ): Worksheet | null {
    const label = {
      markdown: 'history.addMarkdownSheet',
      json: 'history.addJsonSheet',
      yaml: 'history.addYamlSheet',
      text: 'history.addTextSheet',
    }[kind];
    return this.addBuilt(tab, label, (doc) =>
      kind === 'markdown'
        ? doc.createMarkdownWorksheet(name, text)
        : kind === 'json'
          ? doc.createJsonWorksheet(name, text)
          : kind === 'yaml'
            ? doc.createYamlWorksheet(name, text)
            : doc.createTextWorksheet(name, text),
    );
  }

  /** Add a new, empty grid-paper sheet (see `grid-paper.ts`) after the active one, like {@link addSheet}. */
  addPaperSheet(tab: Tab, name: string): Worksheet | null {
    return this.addBuilt(tab, 'history.addSheet', (doc) => {
      const sheet = doc.createWorksheet(name, PAPER_ROWS, PAPER_COLUMNS);
      sheet.paper = PAPER_SQUARE;
      return sheet;
    });
  }

  /** Insert the worksheet `build` makes after the active one as one undoable step, and activate it. */
  private addBuilt(tab: Tab, label: string, build: (doc: RsfDocument) => Worksheet): Worksheet | null {
    const doc = tab.doc;
    if (!isWorkbook(doc) || doc.sheetCount >= MAX_WORKSHEETS) {
      return null;
    }
    const sheet = build(doc);
    const index = doc.sheetIndex(doc.activeSheetId) + 1;
    // The view is saved before the entry runs, because applying it activates
    // the new worksheet and would otherwise capture the wrong sheet's view.
    this.saveSheetView(tab, doc);
    const applied = this.state.pushEntry(tab, {
      label,
      ops: [{ type: 'sheets', op: { action: 'add', sheet, index } }],
    });
    if (!applied) {
      return null;
    }
    this.state.emit('sheets');
    return sheet;
  }

  /**
   * Duplicate a worksheet (deep copy, inserted immediately after the source)
   * as one atomic, undoable operation, and activate the copy. Formulas are
   * copied verbatim: worksheet-qualified references keep pointing at the
   * worksheets they name, and unqualified references stay relative to the copy
   * (the documented, tested policy — see knowledge/formats/rsf/index.md).
   */
  duplicateSheet(tab: Tab, sourceId: string, name: string, prebuilt?: Worksheet): Worksheet | null {
    const doc = tab.doc;
    if (!isWorkbook(doc) || doc.sheetCount >= MAX_WORKSHEETS) {
      return null;
    }
    // `prebuilt` comes from the time-sliced duplication of large worksheets
    // (identical content, collected with progress instead of one long loop).
    const copy = prebuilt ?? doc.duplicateWorksheet(sourceId, name);
    if (!copy) {
      return null;
    }
    const index = doc.sheetIndex(sourceId) + 1;
    this.saveSheetView(tab, doc);
    const applied = this.state.pushEntry(tab, {
      label: 'history.duplicateSheet',
      ops: [{ type: 'sheets', op: { action: 'add', sheet: copy, index } }],
    });
    if (!applied) {
      return null;
    }
    this.state.emit('sheets');
    return copy;
  }

  /**
   * Rename a worksheet and update every formula that referenced it, across the
   * whole workbook, as one atomic, undoable operation. Quoting is recomputed
   * for the new name, and no formula changes what it computes.
   */
  renameSheet(tab: Tab, sheetId: string, name: string): boolean {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return false;
    }
    const sheet = doc.sheetById(sheetId);
    if (!sheet || sheet.name === name) {
      return false;
    }
    const before = sheet.name;
    const ops: Operation[] = [{ type: 'sheets', op: { action: 'rename', sheetId, before, after: name } }];
    // Redo renames first, then rewrites the references; undo replays these in
    // reverse, restoring the references before restoring the old name.
    for (const target of doc.sheets) {
      const changes: CellChange[] = [];
      for (const { row, col, src } of target.listFormulaCells()) {
        const after = renameSheetInFormula(src, before, name);
        if (after !== src) {
          changes.push({ row, col, before: src, after });
        }
      }
      if (changes.length > 0) {
        ops.push({ type: 'cells', changes, sheetId: target.id });
      }
    }
    const applied = this.state.pushEntry(tab, { label: 'history.renameSheet', ops });
    if (applied) {
      this.state.emit('sheets');
    }
    return applied;
  }

  /**
   * Set (a lowercase `#rrggbb`) or clear (`undefined`) a worksheet's tab
   * color as one undoable operation. Purely presentational: no cell, formula,
   * or other worksheet changes, so it is allowed on a locked worksheet too,
   * like renaming it.
   */
  setSheetTabColor(tab: Tab, sheetId: string, color: string | undefined): boolean {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return false;
    }
    const sheet = doc.sheetById(sheetId);
    if (!sheet || sheet.tabColor === color) {
      return false;
    }
    const applied = this.state.pushEntry(tab, {
      label: 'history.tabColor',
      ops: [{ type: 'sheets', op: { action: 'tabColor', sheetId, before: sheet.tabColor, after: color } }],
    });
    if (applied) {
      this.state.emit('sheets');
    }
    return applied;
  }

  /**
   * Delete a worksheet as one atomic, undoable operation. Every formula in the
   * remaining worksheets that referenced it becomes the explicit #REF! error —
   * references are never silently redirected to another worksheet. A workbook
   * always keeps at least one worksheet, so deleting the last one is refused.
   */
  deleteSheet(tab: Tab, sheetId: string): boolean {
    const doc = tab.doc;
    return isWorkbook(doc) && this.deleteSheets(tab, doc, [sheetId], [], 'history.deleteSheet');
  }

  /**
   * Delete several worksheets, then apply `extra` (a folder deletion's
   * organize step), as one atomic, undoable operation, with the same
   * #REF! rule as {@link deleteSheet}. Refused when it would leave no
   * worksheet.
   */
  deleteSheets(
    tab: Tab,
    doc: RsfDocument,
    ids: readonly string[],
    extra: Operation[],
    label: string,
  ): boolean {
    const doomed = doc.sheets.filter((sheet) => ids.includes(sheet.id));
    if (doomed.length >= doc.sheetCount || (doomed.length === 0 && extra.length === 0)) {
      return false;
    }
    // Invalidate references first (while the worksheets still exist), then
    // remove them; undo re-inserts the worksheets before restoring the formulas.
    const ops: Operation[] = [];
    for (const target of doc.sheets) {
      if (doomed.includes(target)) {
        continue;
      }
      const changes: CellChange[] = [];
      for (const { row, col, src } of target.listFormulaCells()) {
        const after = doomed.reduce((text, sheet) => invalidateSheetRefsInFormula(text, sheet.name), src);
        if (after !== src) {
          changes.push({ row, col, before: src, after });
        }
      }
      if (changes.length > 0) {
        ops.push({ type: 'cells', changes, sheetId: target.id });
      }
    }
    // Charts showing a deleted worksheet keep its data; undo puts their ranges back.
    ops.push(...embedChartData(doc.sheets, ids, doc).map((kept) => ({ type: 'objects' as const, ...kept })));
    // Last first, so each recorded index is still right when the removals
    // replay in order, and when undo re-inserts them in reverse.
    for (const sheet of doomed.slice().reverse()) {
      ops.push({ type: 'sheets', op: { action: 'remove', sheet, index: doc.sheetIndex(sheet.id) } });
    }
    ops.push(...extra);
    this.saveSheetView(tab, doc);
    const applied = this.state.pushEntry(tab, { label, ops });
    if (applied) {
      this.state.emit('sheets');
    }
    return applied;
  }

  /** Move a worksheet to a new position as one atomic, undoable operation. */
  moveSheet(tab: Tab, sheetId: string, toIndex: number): boolean {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return false;
    }
    const from = doc.sheetIndex(sheetId);
    if (from < 0) {
      return false;
    }
    const to = Math.max(0, Math.min(doc.sheetCount - 1, toIndex));
    if (from === to) {
      return false;
    }
    const applied = this.state.pushEntry(tab, {
      label: 'history.moveSheet',
      ops: [{ type: 'sheets', op: { action: 'move', sheetId, from, to } }],
    });
    if (applied) {
      this.state.emit('sheets');
    }
    return applied;
  }

  /**
   * How many formulas across the workbook reference `sheetId`'s worksheet.
   * Used to warn — truthfully — before a deletion breaks them.
   */
  countReferencesToSheet(doc: RsfDocument, sheetId: string): number {
    const sheet = doc.sheetById(sheetId);
    if (!sheet) {
      return 0;
    }
    let count = 0;
    for (const target of doc.sheets) {
      if (target.id === sheetId) {
        continue;
      }
      for (const { src } of target.listFormulaCells()) {
        if (formulaReferencesSheet(src, sheet.name)) {
          count += 1;
        }
      }
    }
    return count;
  }
}
