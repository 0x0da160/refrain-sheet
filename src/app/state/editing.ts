// SPDX-License-Identifier: MIT
/**
 * Cell edits, prebuilt history entries, CSV reverts, and undo/redo: the one
 * path through which document content changes. Every user-visible mutation
 * becomes exactly one `HistoryEntry` (knowledge/architecture/invariants.md,
 * "Atomic history"), guarded by {@link WriteGuards} before anything is
 * applied, and a committed line break turns wrapping on inside the same entry.
 */
import { LosslessDocument } from '../../core/csv/lossless-document';
import { isCsv, isWorkbook } from '../../core/editor-document';
import { enteredFormats } from '../../core/workbook/entered-format';
import { filtersEqual } from '../../core/workbook/filter';
import { sameRules } from '../../core/workbook/rules/area';
import { objectListsEqual } from '../../core/workbook/sheet/objects';
import { spansEqual } from '../../core/workbook/hidden-lines';
import { groupsEqual } from '../../core/workbook/line-groups';
import { mergesEqual } from '../../core/workbook/merged-cells';
import { pageSetupsEqual } from '../../core/workbook/page-setup';
import { printAreasEqual } from '../../core/workbook/print-area';
import { linksEqual } from '../../core/workbook/sheet/links';
import { tablesEqual } from '../../core/workbook/sheet/tables';
import { pivotBlocksEqual } from '../../core/pivot/block';
import { pivotLinksEqual } from '../../core/pivot';
import {
  type CellChange,
  type HistoryEntry,
  isWorkbookWide,
  type Operation,
  type SheetOperation,
} from '../../core/workbook/history';
import type { RsfDocument } from '../../core/rsf/document';
import { growForSpills } from '../../core/workbook/spill-growth';
import { undoneEntry } from '../../core/workbook/undone-entry';
import type { AppState } from './index';
import { applySwapOp } from './swap-op';
import type { StructuralOpsState } from './structural-ops';
import type { Tab } from './types';
import type { WorksheetsState } from './worksheets';
import { deleteColWidths, insertColWidths } from './col-widths';
import { leaveHidden } from './hidden-lines';
import { emptiedLinks, formulaLinkLooks } from './links';
import { setPivotLinkOn } from './pivot-links';
import { announceBroken, brokenRule } from './validations';
import type { WriteGuards } from './write-guards';

/**
 * `entry` with every change to a worksheet naming the one it is made to: the
 * active one, when its command did not say. Without the name, undoing it
 * after another worksheet was selected would change that one instead.
 */
function onActiveSheet({ doc }: Tab, entry: HistoryEntry): HistoryEntry {
  if (!isWorkbook(doc)) {
    return entry;
  }
  const sheetId = doc.activeSheetId;
  const names = (op: Operation): boolean => isWorkbookWide(op) || op.sheetId !== undefined;
  return entry.ops.every(names)
    ? entry
    : {
        ...entry,
        sheetId: entry.sheetId ?? sheetId,
        ops: entry.ops.map((op) => (names(op) ? op : { ...op, sheetId })),
      };
}

/** Whether `op` does anything: an entry may carry operations that turned out to change nothing. */
function changesSomething(op: Operation): boolean {
  if (op.type === 'cells' || op.type === 'styles' || op.type === 'comments') {
    return op.changes.length > 0;
  }
  if (op.type === 'filter') {
    return !filtersEqual(op.before, op.after);
  }
  if (op.type === 'wrap' || op.type === 'names') {
    return op.before !== op.after;
  }
  if (op.type === 'validations') {
    return !sameRules(op.before, op.after);
  }
  if (op.type === 'conditionalFormats') {
    return !sameRules(op.before, op.after);
  }
  if (op.type === 'sparklines') {
    return !sameRules(op.before, op.after);
  }
  if (op.type === 'objects') {
    return !objectListsEqual(op.before, op.after);
  }
  if (op.type === 'printArea') {
    return !printAreasEqual(op.before, op.after);
  }
  if (op.type === 'pageSetup') {
    return !pageSetupsEqual(op.before, op.after);
  }
  if (op.type === 'merges') {
    return !mergesEqual(op.before, op.after);
  }
  if (op.type === 'links') {
    return !linksEqual(op.before, op.after);
  }
  if (op.type === 'tables') {
    return !tablesEqual(op.before, op.after);
  }
  if (op.type === 'pivotBlocks') {
    return !pivotBlocksEqual(op.before, op.after);
  }
  if (op.type === 'hiddenLines') {
    return !spansEqual(op.before, op.after);
  }
  if (op.type === 'lineGroups') {
    return !groupsEqual(op.before, op.after);
  }
  if (op.type === 'pivot') {
    return !pivotLinksEqual(op.before, op.after);
  }
  if (op.type === 'sheets' || op.type === 'csvStructure') {
    return true;
  }
  if (op.type === 'csvRows') {
    return op.records.length > 0;
  }
  return op.count > 0;
}

export class EditingState {
  constructor(
    private readonly state: AppState,
    private readonly guards: WriteGuards,
    private readonly structuralOps: StructuralOpsState,
    private readonly worksheetsState: WorksheetsState,
  ) {}

  /** Set one cell's value as a single undoable operation. */
  editCell(tab: Tab, row: number, col: number, value: string, label = 'history.editCell'): boolean {
    const retry = (): void => void this.editCell(tab, row, col, value, label);
    if (
      this.guards.refuseReadOnlyWrite(tab, retry) ||
      this.guards.refuseLockedSheetWrite(tab, retry, undefined, [{ row, col }])
    ) {
      return false;
    }
    if (isCsv(tab.doc)) {
      const field = tab.doc.getField(row, col);
      if (!field || this.guards.refuseSortedWrite(tab, [{ row, col }])) {
        return false;
      }
      const before = tab.doc.isEdited(row, col) ? tab.doc.getValue(row, col) : null;
      const after = value === field.value ? null : value;
      if (before === after || this.guards.withoutJsonlKeys(tab, [{ row }]).length === 0) {
        return false;
      }
      const changes = [{ row, col, before, after }];
      this.applyChange(tab, changes[0], 'after');
      // A committed line break turns wrapping on, in the same history entry.
      const ops: Operation[] = [{ type: 'cells', changes }];
      this.structuralOps.appendAutoWrap(tab, changes, ops);
      this.record(tab, { label, ops });
      this.state.emit('doc');
      return true;
    }
    if (row < 0 || row >= tab.doc.rowCount || col < 0 || col >= tab.doc.columnCount) {
      return false;
    }
    const before = tab.doc.getValue(row, col);
    if (before === value) {
      return false;
    }
    if (
      this.guards.refusePaperWrite(tab) ||
      this.guards.refuseSpillWrite(tab, [{ row, col }]) ||
      this.guards.refuseSortedWrite(tab, [{ row, col }]) ||
      this.guards.refuseMergedWrite(tab, [{ row, col, before, after: value }])
    ) {
      return false;
    }
    const sheetId = tab.doc.activeSheetId;
    const changes = [{ row, col, before, after: value }];
    const ops = this.withLinksOf(tab, [{ type: 'cells', changes, sheetId }]);
    const wasDirty = tab.doc.isDirty;
    this.applyEntry(tab, { label, ops }, 'after');
    this.structuralOps.appendAutoWrap(tab, changes, ops, sheetId);
    this.appendDateFormats(tab, changes, ops, sheetId);
    if (this.breaksRule(tab, ops, wasDirty)) {
      return false;
    }
    this.makeRoom(tab, ops);
    this.record(tab, { label, ops, sheetId });
    this.state.emit('doc');
    return true;
  }

  /** Add the rows and columns that results of formulas need after `ops`, which are made already, to these. */
  private makeRoom(tab: Tab, ops: Operation[]): void {
    if (isWorkbook(tab.doc)) {
      ops.push(
        ...growForSpills(tab.doc, (op, direction) =>
          this.applyEntry(tab, { label: '', ops: [op] }, direction),
        ),
      );
    }
  }

  /** Add an entry, already applied, to the tab's history. */
  private record(tab: Tab, entry: HistoryEntry): void {
    tab.history.push(isCsv(tab.doc) ? Object.assign(entry, { savesBefore: tab.doc.savesBefore }) : entry);
  }

  /** Apply several cell changes as one atomic, singly-undoable operation. */
  bulkEdit(tab: Tab, changes: CellChange[], label: string): boolean {
    let effective = changes.filter((c) => c.before !== c.after);
    if (effective.length === 0) {
      return false;
    }
    const retry = (): void => void this.bulkEdit(tab, changes, label);
    if (
      this.guards.refuseReadOnlyWrite(tab, retry) ||
      this.guards.refuseLockedSheetWrite(tab, retry, undefined, effective) ||
      this.guards.refusePaperWrite(tab) ||
      this.guards.refuseSpillWrite(tab, effective) ||
      this.guards.refuseMergedWrite(tab, effective) ||
      this.guards.refuseSortedWrite(tab, effective)
    ) {
      return false;
    }
    effective = this.guards.withoutJsonlKeys(tab, effective);
    if (effective.length === 0) {
      return false;
    }
    const sheetId = isWorkbook(tab.doc) ? tab.doc.activeSheetId : undefined;
    const edit: Operation = { type: 'cells', changes: effective, ...(sheetId ? { sheetId } : {}) };
    const ops = this.withLinksOf(tab, [edit]);
    const wasDirty = tab.doc.isDirty;
    this.applyEntry(tab, { label, ops }, 'after');
    this.structuralOps.appendAutoWrap(tab, effective, ops, sheetId);
    this.appendDateFormats(tab, effective, ops, sheetId);
    if (this.breaksRule(tab, ops, wasDirty)) {
      return false;
    }
    this.makeRoom(tab, ops);
    this.record(tab, { label, ops, ...(sheetId ? { sheetId } : {}) });
    this.state.emit('doc');
    return true;
  }

  /**
   * Push and apply a prebuilt multi-op entry atomically. `entered` are the
   * cells that hold what the person typed, pasted or filled afterwards: dates
   * among them get their formats ({@link appendDateFormats}).
   */
  pushEntry(tab: Tab, prebuilt: HistoryEntry, entered: readonly CellChange[] = []): boolean {
    const entry = onActiveSheet(tab, prebuilt);
    if (!entry.ops.some(changesSomething)) {
      return false;
    }
    const retry = (): void => void this.pushEntry(tab, entry, entered);
    if (this.guards.refuseReadOnlyWrite(tab, retry) || this.refusesOps(tab, entry.ops, retry)) {
      return false;
    }
    for (const op of entry.ops) {
      if (op.type === 'cells') {
        op.changes = this.guards.withoutJsonlKeys(tab, op.changes);
      }
    }
    if (entry.ops.every((op) => op.type === 'cells' && op.changes.length === 0)) {
      return false;
    }
    entry.ops = this.withLinksOf(tab, entry.ops);
    // Applied before the entry is recorded so the automatic wrap enable — which
    // is decided from the *committed* values — can join the same entry and
    // therefore undo together with the edit that caused it.
    const wasDirty = tab.doc.isDirty;
    this.applyEntry(tab, entry, 'after');
    for (const op of entry.ops) {
      if (op.type === 'cells' && !op.following && op.changes.length > 0) {
        this.structuralOps.appendAutoWrap(tab, op.changes, entry.ops, op.sheetId);
        break;
      }
    }
    this.appendDateFormats(tab, entered, entry.ops, entry.sheetId);
    if (this.breaksRule(tab, entry.ops, wasDirty)) {
      return false;
    }
    this.makeRoom(tab, entry.ops);
    this.record(tab, entry);
    this.state.clampSelection(tab);
    this.state.emit('doc');
    return true;
  }

  /**
   * Push one entry built in steps: each step's operations are built against
   * the document as the earlier steps left it, and applied before the next
   * step is built. Used where one user action is several structural changes
   * whose formula rewrites compound (deleting the visible rows of a filtered
   * range, block by block). The steps undo and redo together; a step a guard
   * refuses rolls back the ones already applied and changes nothing.
   */
  pushSteps(tab: Tab, label: string, onSheet: string | undefined, steps: Array<() => Operation[]>): boolean {
    const retry = (): void => void this.pushSteps(tab, label, onSheet, steps);
    if (this.guards.refuseReadOnlyWrite(tab, retry)) {
      return false;
    }
    const ops: Operation[] = [];
    const wasDirty = tab.doc.isDirty;
    let sheetId = onSheet;
    for (const step of steps) {
      const entry = onActiveSheet(tab, { label, sheetId, ops: step() });
      const stepOps = entry.ops;
      sheetId = entry.sheetId;
      if (this.refusesOps(tab, stepOps, retry)) {
        this.applyEntry(tab, { label, sheetId, ops }, 'before');
        return false;
      }
      this.applyEntry(tab, { label, sheetId, ops: stepOps }, 'after');
      ops.push(...stepOps);
      if (this.breaksRule(tab, stepOps, wasDirty, ops)) {
        return false;
      }
    }
    if (ops.length === 0) {
      return false;
    }
    this.makeRoom(tab, ops);
    this.record(tab, { label, sheetId, ops });
    this.state.clampSelection(tab);
    this.state.emit('doc');
    return true;
  }

  /**
   * Whether a rule of data validation refuses what `ops`, which are made
   * already, have left in a cell. Then the user is told, and `made` (all that
   * was done) is taken back, so the file has unsaved changes only if it had
   * some (`wasDirty`). A rule that only warns has its message shown.
   */
  private breaksRule(tab: Tab, ops: Operation[], wasDirty: boolean, made = ops): boolean {
    const broken = brokenRule(tab, ops);
    if (broken) {
      announceBroken(this.state, broken);
    }
    const isRefused = broken !== null && broken.own.reaction === undefined;
    if (isRefused) {
      this.applyEntry(tab, { label: '', ops: made }, 'before');
      if (!wasDirty && isWorkbook(tab.doc)) {
        tab.doc.markSaved();
      }
      this.state.valueRefused?.();
    }
    return isRefused;
  }

  /**
   * The per-operation write guards of a prebuilt entry: a worksheet's lock
   * (per `op.sheetId`), grid paper, spills and the sorted range. True (after
   * telling the user) when any refuses.
   */
  private refusesOps(tab: Tab, ops: Operation[], retry: () => void): boolean {
    // A worksheet's lock blocks its own cell/structural/filter/wrap changes,
    // checked per operation (`op.sheetId`, defaulting to the active
    // worksheet) so an entry that also touches other, unlocked worksheets —
    // e.g. renaming a worksheet rewrites formulas across the whole workbook —
    // is not refused wholesale. `sheets` (worksheet lifecycle: add/remove/
    // rename/move), `names`, `csvStructure` and `csvRows` act on the workbook or a
    // plain CSV document rather than one worksheet's content, so they are exempt.
    // Values can go into the cells left open on a locked worksheet, with the
    // looks and links they bring along, but looks alone cannot.
    const made = ops.filter(changesSomething);
    const isValues = made.every(({ type }) => type === 'cells' || type === 'styles' || type === 'links');
    const written = (id?: string): CellChange[] =>
      isValues ? made.flatMap((op) => (op.type === 'cells' && op.sheetId === id ? op.changes : [])) : [];
    for (const op of made) {
      if (isWorkbookWide(op)) {
        continue;
      }
      const values = written(op.sheetId);
      const cells = op.type === 'styles' && values.length > 0 ? op.changes : values;
      if (this.guards.refuseLockedSheetWrite(tab, retry, op.sheetId, cells)) {
        return true;
      }
    }
    // Structural operations (row/column insert and delete) move a spill's
    // anchor rather than writing into it, so only the cell writes are checked,
    // and not those after one: they name cells by where they are by then.
    // Nor are merged cells looked up for these, or after a change of the
    // merged cells: what makes such an entry has looked at them itself.
    let moved = false;
    let placed = false;
    for (const op of ops) {
      moved ||= (op.type === 'rows' || op.type === 'cols') && !growsAtEnd(tab, op);
      placed ||= moved || op.type === 'merges';
      if (
        (op.type === 'cells' || op.type === 'styles') &&
        op.changes.length > 0 &&
        this.guards.refusePaperWrite(tab, op.sheetId)
      ) {
        return true;
      }
      if (
        op.type === 'cells' &&
        ((!moved && this.guards.refuseSpillWrite(tab, op.changes, op.sheetId)) ||
          (!placed && this.guards.refuseMergedWrite(tab, op.changes, op.sheetId)) ||
          this.guards.refuseSortedWrite(tab, op.changes))
      ) {
        return true;
      }
    }
    return false;
  }

  revertCell(tab: Tab, row: number, col: number): boolean {
    if (!isCsv(tab.doc) || !tab.doc.isEdited(row, col)) {
      return false;
    }
    return this.editCell(tab, row, col, tab.doc.getOriginalValue(row, col), 'history.revertCell');
  }

  /**
   * Discard All Edits: back to the file as opened or last saved. Every
   * edited value goes back to the file's, deleted rows come back and rows
   * that Undo brought back from before the save go again, as one undoable step
   * (with any edits made in them before they were deleted). This
   * renumbers the rows below, so an active filter and sort are cleared, as a
   * row deletion clears a sort. Once columns were added or deleted, the
   * file is shown as it was read.
   */
  revertAll(tab: Tab): boolean {
    const doc = tab.doc;
    if (!isCsv(doc)) {
      return false;
    }
    if (doc.columns !== null) {
      doc.sort = null; // Undo brings the filter back but, as in a workbook, not the sort
      const { bytes: file, encoding, delimiter } = doc;
      const after = LosslessDocument.fromBytes(file, { encoding, delimiter });
      const colWidths = { before: tab.colWidths.slice(), after: [] };
      return this.pushEntry(tab, {
        label: 'history.revertAll',
        ops: [{ type: 'csvStructure', before: doc, after, colWidths }],
      });
    }
    const revertEdits = (): CellChange[] =>
      doc.listEdits().map(({ row, col, value }) => ({ row, col, before: value, after: null }));
    if (doc.deletedRowCount === 0 && doc.restoredRowCount === 0) {
      return this.bulkEdit(tab, revertEdits(), 'history.revertAll');
    }
    // A cell in a sorted range cannot be written, as for any edit.
    if (this.guards.refuseSortedWrite(tab, revertEdits())) {
      return false;
    }
    const filter = doc.filter !== null ? { filter: { before: doc.filter, after: null } } : {};
    // The rows come back first, so the values reverted after them include
    // the edits made in rows before they were deleted. Undo runs in reverse.
    return this.pushSteps(tab, 'history.revertAll', undefined, [
      () => [
        { type: 'csvRows', action: 'restore', records: doc.deletedRecords(), ...filter },
        { type: 'csvRows', action: 'delete', records: doc.restoredRecords() },
      ],
      () => {
        const changes = revertEdits();
        return changes.length > 0 ? [{ type: 'cells', changes }] : [];
      },
    ]);
  }

  undo(tab: Tab): HistoryEntry | null {
    const { doc } = tab;
    // Saving into an `.xlsx` file follows every change since the last save, undone ones from before it too.
    const entry = tab.history.undo(tab.xlsx && isWorkbook(doc) ? (own) => undoneEntry(own, doc) : undefined);
    if (!entry) {
      return null;
    }
    this.applyEntry(tab, entry, 'before');
    this.state.clampSelection(tab);
    this.state.emit('doc');
    return entry;
  }

  redo(tab: Tab): HistoryEntry | null {
    const entry = tab.history.redo();
    if (!entry) {
      return null;
    }
    this.applyEntry(tab, entry, 'after');
    this.state.clampSelection(tab);
    this.state.emit('doc');
    return entry;
  }

  /** `ops` with what they do to the links of the cells they empty, and to the look of formulas that are links. */
  private withLinksOf(tab: Tab, ops: Operation[]): Operation[] {
    const links = [...emptiedLinks(tab, ops), ...formulaLinkLooks(tab, ops)];
    return links.length > 0 ? [...ops, ...links] : ops;
  }

  /**
   * Give the cells of a worksheet that now hold a date or a time the number
   * format of it (see `entered-format.ts`), as a part of the same entry.
   */
  private appendDateFormats(
    tab: Tab,
    cells: readonly CellChange[],
    ops: Operation[],
    sheetId: string | undefined,
  ): void {
    const { doc } = tab;
    const sheet = isWorkbook(doc) ? (sheetId === undefined ? doc.activeSheet : doc.sheetById(sheetId)) : null;
    if (!isWorkbook(doc) || sheet?.kind !== 'grid') {
      return;
    }
    const changes = enteredFormats(doc, sheet, cells);
    if (changes.length > 0) {
      const op: Operation = { type: 'styles', changes, sheetId };
      ops.push(op);
      this.applyOp(tab, op, 'after');
    }
  }

  private applyEntry(tab: Tab, entry: HistoryEntry, direction: 'before' | 'after'): void {
    const ops = direction === 'after' ? entry.ops : [...entry.ops].reverse();
    for (const op of ops) {
      if (op.type === 'pivot') {
        setPivotLinkOn(tab, op.sheetId, direction === 'after' ? op.after : op.before);
      } else if (op.type === 'csvRows') {
        this.applyCsvRows(tab, op, direction);
      } else {
        this.applyOp(tab, op, direction, entry.savesBefore);
      }
    }
    // Undo/redo must show the change where it happened rather than silently
    // altering a worksheet the user is not looking at.
    const doc = tab.doc;
    if (entry.sheetId !== undefined && isWorkbook(doc) && doc.sheetById(entry.sheetId)) {
      this.worksheetsState.activateSheet(tab, doc, entry.sheetId);
    }
    leaveHidden(tab, entry);
  }

  private applyOp(
    tab: Tab,
    op: Exclude<Operation, { type: 'pivot' | 'csvRows' }>,
    direction: 'before' | 'after',
    savesBefore?: number,
  ): void {
    if (op.type === 'cells') {
      const changes = direction === 'after' ? op.changes : [...op.changes].reverse();
      for (const change of changes) {
        this.applyChange(tab, change, direction, op.sheetId, savesBefore);
      }
      return;
    }
    if (op.type === 'styles') {
      if (!isWorkbook(tab.doc)) {
        return;
      }
      const changes = direction === 'after' ? op.changes : [...op.changes].reverse();
      for (const change of changes) {
        tab.doc.setCellStyleOn(
          op.sheetId,
          change.row,
          change.col,
          direction === 'before' ? change.before : change.after,
        );
      }
      return;
    }
    if (op.type === 'comments') {
      if (!isWorkbook(tab.doc)) {
        return;
      }
      const changes = direction === 'after' ? op.changes : [...op.changes].reverse();
      for (const change of changes) {
        tab.doc.setCommentOn(
          op.sheetId,
          change.row,
          change.col,
          direction === 'before' ? change.before : change.after,
        );
      }
      return;
    }
    if (op.type === 'wrap') {
      // Presentational: applies to plain CSV tabs too (as local view state),
      // and never marks anything dirty.
      this.structuralOps.applyWrap(tab, direction === 'after' ? op.after : op.before, op.sheetId);
      return;
    }
    if (op.type === 'csvStructure') {
      tab.doc = direction === 'after' ? op.after : op.before;
      if (op.colWidths) {
        tab.colWidths = (direction === 'after' ? op.colWidths.after : op.colWidths.before).slice();
      }
      return;
    }
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return;
    }
    if (op.type === 'sheets') {
      this.applySheetOp(tab, doc, op.op, direction);
      return;
    }
    if (op.type === 'rows' || op.type === 'cols') {
      this.applyAxisOp(tab, doc, op, direction);
      return;
    }
    applySwapOp(doc, op, direction);
  }

  /**
   * Delete or restore whole CSV rows (see `csvRows` in history.ts). The
   * filter moves with the rows only when it is still the one the other
   * direction left; otherwise its row numbers no longer match, so it is
   * cleared. The sort's display order is a snapshot of the old rows, so it
   * is always cleared.
   */
  private applyCsvRows(
    tab: Tab,
    op: Extract<Operation, { type: 'csvRows' }>,
    direction: 'before' | 'after',
  ): void {
    const doc = tab.doc;
    if (!isCsv(doc)) {
      return;
    }
    if ((op.action === 'delete') === (direction === 'after')) {
      doc.deleteRecords(op.records);
    } else {
      doc.restoreRecords(op.records);
    }
    const from = op.filter ? (direction === 'after' ? op.filter.before : op.filter.after) : null;
    const to = op.filter ? (direction === 'after' ? op.filter.after : op.filter.before) : null;
    doc.filter = doc.filter === from ? to : null;
    doc.sort = null;
  }

  /** Apply (or invert) a whole-row or whole-column insert/delete. */
  private applyAxisOp(
    tab: Tab,
    doc: RsfDocument,
    op: Extract<Operation, { type: 'rows' | 'cols' }>,
    direction: 'before' | 'after',
  ): void {
    const effective = direction === 'after' ? op.action : op.action === 'insert' ? 'delete' : 'insert';
    if (op.type === 'rows') {
      if (effective === 'insert') {
        doc.insertRowsOn(
          op.sheetId,
          op.index,
          op.data.length > 0 ? op.data : Array.from({ length: op.count }, () => []),
          op.heights,
        );
      } else {
        doc.deleteRowsOn(op.sheetId, op.index, op.count);
      }
    } else {
      if (effective === 'insert') {
        doc.insertColsOn(
          op.sheetId,
          op.index,
          op.data.length > 0 ? op.data : Array.from({ length: op.count }, () => []),
        );
      } else {
        doc.deleteColsOn(op.sheetId, op.index, op.count);
      }
      this.shiftColWidths(tab, doc, op, effective);
    }
  }

  /**
   * Move column widths with a column insert or delete, so a real insert
   * keeps every existing column at its own width and the new columns start
   * at the default. Undoing a delete restores the deleted columns' widths
   * (as does an insert that carries widths, e.g. the far half of a move).
   * The active worksheet's live widths are on the tab; any other worksheet
   * keeps them in its remembered view and persisted display settings.
   */
  private shiftColWidths(
    tab: Tab,
    doc: RsfDocument,
    op: Extract<Operation, { type: 'cols' }>,
    effective: 'insert' | 'delete',
  ): void {
    const shift = (widths: number[]): number[] =>
      effective === 'insert'
        ? insertColWidths(widths, op.index, op.count, op.widths)
        : deleteColWidths(widths, op.index, op.count);
    const sheet = op.sheetId === undefined ? doc.activeSheet : doc.sheetById(op.sheetId);
    if (!sheet) {
      return;
    }
    if (sheet === doc.activeSheet) {
      tab.colWidths = shift(tab.colWidths);
      return;
    }
    if (sheet.view.colWidths.length > 0) {
      sheet.view.colWidths = shift(sheet.view.colWidths);
    }
    sheet.displayColWidths = shift(sheet.displayColWidths);
  }

  /** Apply (or invert) a worksheet lifecycle operation on the workbook. */
  private applySheetOp(tab: Tab, doc: RsfDocument, op: SheetOperation, direction: 'before' | 'after'): void {
    const forward = direction === 'after';
    switch (op.action) {
      case 'add':
        if (forward) {
          doc.insertSheetAt(op.index, op.sheet);
          this.worksheetsState.activateSheet(tab, doc, op.sheet.id);
        } else {
          doc.removeSheet(op.sheet.id);
          this.worksheetsState.adoptActiveSheetView(tab, doc);
        }
        return;
      case 'remove':
        if (forward) {
          doc.removeSheet(op.sheet.id);
          this.worksheetsState.adoptActiveSheetView(tab, doc);
        } else {
          doc.insertSheetAt(op.index, op.sheet);
          this.worksheetsState.activateSheet(tab, doc, op.sheet.id);
        }
        return;
      case 'rename':
        doc.renameSheet(op.sheetId, forward ? op.after : op.before);
        return;
      case 'move':
        doc.moveSheet(op.sheetId, forward ? op.to : op.from);
        return;
      case 'tabColor':
      case 'background':
        doc.setSheetLook(op.sheetId, op.action, forward ? op.after : op.before);
        return;
      case 'visibility':
        this.worksheetsState.applyVisibility(tab, doc, op.sheetId, forward ? op.after : op.before);
        return;
      case 'organize':
        doc.applyOrganization(forward ? op.after : op.before);
        return;
    }
  }

  private applyChange(
    tab: Tab,
    change: CellChange,
    direction: 'before' | 'after',
    sheetId?: string,
    savesBefore?: number,
  ): void {
    const value = direction === 'before' ? change.before : change.after;
    const { doc } = tab;
    if (isCsv(doc)) {
      const { row, col, beforeBytes } = change;
      // An entry that is not in the history yet means the file as it is.
      const saves = savesBefore ?? doc.savesBefore;
      const own = direction === 'after' ? doc.ownBytes(row, col) : undefined;
      if (own) {
        change.beforeBytes = own;
      }
      if (value === null) {
        doc.restoreOriginal(row, col, saves);
      } else if (direction === 'before' && beforeBytes) {
        doc.restoreValue(row, col, value, beforeBytes, saves);
      } else {
        doc.setValue(row, col, value);
      }
    } else {
      doc.setCellOn(sheetId, change.row, change.col, value ?? '');
    }
  }
}

/** Whether the operation only adds rows or columns past the last ones of the active sheet, moving nothing. */
const growsAtEnd = (tab: Tab, op: Extract<Operation, { type: 'rows' | 'cols' }>): boolean =>
  op.action === 'insert' && op.index >= (op.type === 'rows' ? tab.doc.rowCount : tab.doc.columnCount);
