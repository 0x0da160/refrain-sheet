// SPDX-License-Identifier: MIT
import type { CellStyle } from './cell/style';
import type { CellConditionalFormat } from './conditional/rule';
import type { CellValidation } from './validation/rule';
import type { SheetSparklines } from './sparkline/rule';
import type { SheetFilter } from './filter';
import type { LosslessDocument } from '../csv/lossless-document';
import type { PrintArea } from '../print-layout';
import type { PageSetup } from './page-setup';
import type { HiddenSpans } from './hidden-lines';
import type { LineGroups } from './line-groups';
import type { MergedRange } from './merged-cells';
import type { SheetLinks } from './sheet/links';
import type { SheetTables } from './sheet/tables';
import { pivotLinksEqual, type PivotLink } from '../pivot';
import type { PivotBlocks } from '../pivot/block';
import type { SheetOrganization } from './sheet/folders';
import type { SheetObject } from './sheet/objects';
import type { WorkbookName } from './names';
import type { Worksheet } from './worksheet';

/**
 * One cell change inside a history operation. For CSV documents `null`
 * means "no edit" (the cell shows its original value); for RSF documents
 * values are always strings (the cell input).
 */
export interface CellChange {
  row: number;
  col: number;
  before: string | null;
  after: string | null;
  /** The bytes a CSV file has for `before`, when that is a value Undo brought back from before a save. */
  beforeBytes?: Uint8Array;
}

/** One cell's style change inside a history operation (RSF documents only). */
export interface StyleChange {
  row: number;
  col: number;
  before: CellStyle | null;
  after: CellStyle | null;
}

/** One cell's comment change inside a history operation (RSF documents only). */
export interface CommentChange {
  row: number;
  col: number;
  before: string | null;
  after: string | null;
}

/**
 * One atomic sub-operation of a history entry. Structural operations
 * (row/column insertion and deletion) and filter-state changes exist only for
 * RSF spreadsheet documents; `data` carries the affected row/column contents
 * so deletion is undoable. Column data is column-major. A `filter` operation
 * swaps the document's whole filter state (never cell values), so applying and
 * clearing filters undo/redo exactly like any other document operation.
 */
/**
 * Worksheet-lifecycle operations. These act on the **workbook** rather than on
 * any one worksheet's cells, so adding, deleting, renaming, duplicating, and
 * reordering a worksheet undo and redo exactly like every other operation.
 * A deleted (or duplicated) worksheet is carried in the entry itself, which is
 * what makes the removal reversible without re-reading the file.
 */
export type SheetOperation =
  /** Insert a worksheet at `index` (undo removes it). Also used by duplicate. */
  | { action: 'add'; sheet: Worksheet; index: number }
  /** Remove the worksheet at `index` (undo inserts `sheet` back there). */
  | { action: 'remove'; sheet: Worksheet; index: number }
  | { action: 'rename'; sheetId: string; before: string; after: string }
  | { action: 'move'; sheetId: string; from: number; to: number }
  /** Set or clear (`undefined`) a worksheet's tab color, or the picture behind its cells. */
  | {
      action: 'tabColor' | 'background';
      sheetId: string;
      before: string | undefined;
      after: string | undefined;
    }
  /** Hide a worksheet from the strip (`hidden`), or show it again. */
  | { action: 'visibility'; sheetId: string; before: boolean; after: boolean }
  /** Swap the sheet folders, the worksheet order, and each worksheet's folder. */
  | { action: 'organize'; before: SheetOrganization; after: SheetOrganization };

/**
 * One atomic sub-operation of a history entry. The `rows`/`cols`/`filter`/
 * `sheets` structural operations exist only for RSF spreadsheet documents;
 * `data` carries the affected row/column contents so deletion is undoable.
 * Column data is column-major. A `filter` operation swaps a worksheet's whole
 * filter state (never cell values), so applying and clearing filters undo/redo
 * exactly like any other document operation.
 *
 * `csvRows` deletes whole rows of a plain CSV document that has a file
 * behind it, byte for byte (see the operation below). `csvStructure` is the
 * other structural operation for plain CSV documents: columns added to a
 * table and deleted from it (`src/core/csv/column-change.ts`), and any row or
 * column change on a still-unsaved, freshly created CSV tab
 * (`Tab.neverSaved`), which has no on-disk byte layout to protect. It
 * swaps the whole document object rather than editing it in place — cheaper
 * than replaying edits, and consistent with `sheets`' `add`/`remove`, which
 * also carry a live document object for undo/redo to swap back in.
 *
 * `sheetId` scopes a cell/structural/filter operation to one worksheet of the
 * workbook. It lets a single entry carry changes across several worksheets —
 * which is exactly what renaming or deleting a worksheet needs, since that
 * rewrites cross-sheet formulas wherever they live. When absent (plain CSV
 * documents, and entries recorded before a workbook existed) the operation
 * applies to the active worksheet.
 */
export type Operation =
  /** `following`: formulas that only follow the cells they point at, so nothing new is shown by them. */
  | { type: 'cells'; changes: CellChange[]; sheetId?: string; following?: true }
  /**
   * A change to one or more cells' visual style (bold/italic/underline,
   * colors, borders). Purely presentational, like `filter`: it never touches
   * cell values or formula results, but the workbook is marked as having
   * unsaved changes because styles are persisted in the saved container.
   */
  | { type: 'styles'; changes: StyleChange[]; sheetId?: string }
  /**
   * A change to one or more cells' comment text. Persisted in the saved
   * container (body version 11+), so — unlike the styles it's modeled
   * after — setting or clearing a comment marks the document dirty and is
   * undoable, exactly like any other document mutation.
   */
  | { type: 'comments'; changes: CommentChange[]; sheetId?: string }
  | {
      type: 'rows';
      action: 'insert' | 'delete';
      index: number;
      count: number;
      data: string[][];
      sheetId?: string;
      /** The deleted rows' heights (0 = default), restored on undo like a column's width. */
      heights?: number[];
    }
  | {
      type: 'cols';
      action: 'insert' | 'delete';
      index: number;
      count: number;
      data: string[][];
      sheetId?: string;
      /**
       * The deleted columns' display widths (0 = default), so undoing a
       * delete brings the columns back at the width they had. Column widths
       * are view state, not data: they never mark the document dirty.
       */
      widths?: number[];
    }
  | { type: 'filter'; before: SheetFilter | null; after: SheetFilter | null; sheetId?: string }
  /**
   * Swap a worksheet's whole data-validation rule list. A structural entry
   * also carries one, with `before` and `after` both the list as it was,
   * placed ahead of the row/column operation: a no-op on redo (the structural
   * operation shifts the rules itself), and on undo it restores rules the
   * deletion shrank or removed.
   */
  | {
      type: 'validations';
      before: readonly CellValidation[];
      after: readonly CellValidation[];
      sheetId?: string;
    }
  /**
   * Swap a worksheet's whole conditional-formatting rule list. Like
   * `validations`, a structural entry carries a snapshot ahead of a deletion
   * or move, so undo puts back rules the deletion shrank or removed.
   */
  | {
      type: 'conditionalFormats';
      before: readonly CellConditionalFormat[];
      after: readonly CellConditionalFormat[];
      sheetId?: string;
    }
  /** Swap a worksheet's whole list of sparklines. Like `validations`, a structural entry carries a snapshot. */
  | { type: 'sparklines'; before: SheetSparklines; after: SheetSparklines; sheetId?: string }
  /**
   * Swap a worksheet's whole object list (shapes; see `src/core/workbook/sheet/objects.ts`).
   * Like `validations`, a structural entry carries a snapshot (`before` and
   * `after` the list as it was) ahead of a deletion or move, so undo puts
   * back objects the deletion moved.
   */
  | {
      type: 'objects';
      before: readonly SheetObject[];
      after: readonly SheetObject[];
      sheetId?: string;
    }
  /**
   * Set or clear a worksheet's print area. Like `validations`, a structural
   * entry carries a snapshot ahead of a deletion or move, so undo puts back
   * an area the deletion shrank or removed.
   */
  | { type: 'printArea'; before: PrintArea | null; after: PrintArea | null; sheetId?: string }
  /**
   * Set how a worksheet's pages are made. Like `validations`, a structural
   * entry carries a snapshot ahead of a deletion or move, so undo puts back
   * the repeated rows and the page breaks the deletion took away.
   */
  | { type: 'pageSetup'; before: PageSetup | null; after: PageSetup | null; sheetId?: string }
  /**
   * Swap a worksheet's whole list of merged cells. Like `validations`, a
   * structural entry carries a snapshot ahead of a deletion or move, so undo
   * puts back blocks the deletion shrank or removed.
   */
  | { type: 'merges'; before: readonly MergedRange[]; after: readonly MergedRange[]; sheetId?: string }
  /**
   * Swap a worksheet's whole list of links. Like `validations`, a structural
   * entry carries one ahead of a deletion or move, so undo puts back links
   * the deletion removed; it also writes the places the links lead to anew.
   */
  | { type: 'links'; before: SheetLinks; after: SheetLinks; sheetId?: string }
  /**
   * Swap a worksheet's whole list of tables. Like `validations`, a structural
   * entry carries a snapshot ahead of a deletion or move, so undo puts back
   * tables the deletion shrank or removed.
   */
  | { type: 'tables'; before: SheetTables; after: SheetTables; sheetId?: string }
  /** Swap what a worksheet knows of the pivot tables in its cells, like its tables. */
  | { type: 'pivotBlocks'; before: PivotBlocks; after: PivotBlocks; sheetId?: string }
  /**
   * Swap the rows or columns a person hid on a worksheet. Like `validations`,
   * a structural entry carries a snapshot ahead of a deletion or move, so
   * undo hides the rows or columns it brings back again.
   */
  | {
      type: 'hiddenLines';
      axis: 'row' | 'col';
      before: HiddenSpans;
      after: HiddenSpans;
      sheetId?: string;
    }
  /** Swap the groups of a worksheet's rows or columns, like the lines a person hid. */
  | { type: 'lineGroups'; axis: 'row' | 'col'; before: LineGroups; after: LineGroups; sheetId?: string }
  /**
   * Delete or restore whole rows of a plain CSV document, keeping every
   * other byte of the file (knowledge/domains/csv-preservation-guarantee.md). `records`
   * are record numbers in the file as opened, ascending, so the operation
   * stays valid whatever the visible row numbers become. `delete` deletes
   * them when applied and restores them when undone; `restore` (Discard All
   * Edits) is the reverse. A CSV filter is view state, outside history, so
   * the filter before and after rides along: it is put back only when it is
   * still the one this operation left, and cleared otherwise, since its rows
   * would no longer match. An active sort is cleared both ways.
   */
  | {
      type: 'csvRows';
      action: 'delete' | 'restore';
      records: Uint32Array;
      filter?: { before: SheetFilter | null; after: SheetFilter | null };
    }
  /** Whole-document swap: other columns in a CSV file, or a structural edit on a still-unsaved new one (see above). */
  | {
      type: 'csvStructure';
      before: LosslessDocument;
      after: LosslessDocument;
      /** Column widths before/after, when the swap inserted or deleted columns. */
      colWidths?: { before: number[]; after: number[] };
    }
  /**
   * A change to the "wrap long rows" display setting, carried inside the entry
   * of the edit that caused it (an edit committing a line break turns wrapping
   * on automatically). Purely presentational — it never touches cell data,
   * CSV bytes, or the dirty state — but it belongs in history so undoing the
   * edit also restores how the sheet was displayed before it.
   */
  | { type: 'wrap'; before: boolean; after: boolean; sheetId?: string }
  /**
   * A pivot table sheet's link to its source and settings (see `PivotLink`).
   * It is set in the same entry as the summary it describes, so undoing or
   * redoing an update brings back the settings that match the values shown.
   * Session state only: it is never saved in the file.
   */
  | { type: 'pivot'; sheetId: string; before: PivotLink | null; after: PivotLink | null }
  /** Swap the workbook's whole list of defined names. */
  | { type: 'names'; before: readonly WorkbookName[]; after: readonly WorkbookName[] }
  | { type: 'sheets'; op: SheetOperation };

/** Whether `op` is made to the workbook, or to a whole CSV document, and not to one worksheet. */
export const isWorkbookWide = (
  op: Operation,
): op is Extract<Operation, { type: 'sheets' | 'names' | 'csvStructure' | 'csvRows' }> =>
  op.type === 'sheets' || op.type === 'names' || op.type === 'csvStructure' || op.type === 'csvRows';

export interface HistoryEntry {
  /** i18n key describing the operation (for menus / tooltips). */
  label: string;
  /** Applied in order on redo, inverted in reverse order on undo. */
  ops: Operation[];
  /**
   * Worksheet to activate when this entry is undone or redone, so the change
   * is always visible where it happened rather than silently altering a
   * worksheet the user is not looking at.
   */
  sheetId?: string;
  /**
   * On a CSV document: how many saves that rewrote cells came before the
   * entry was made. A `null` value in it means the value the file had then,
   * which Undo asks for when a save has rewritten the cell since
   * (`LosslessDocument.restoreOriginal`).
   */
  savesBefore?: number;
  /** This is the undoing of an entry made before the last save (`undone-entry.ts`), not something done. */
  undone?: true;
}

/** Convenience constructor for the common single-op cell-change entry. */
export function cellsEntry(label: string, changes: CellChange[]): HistoryEntry {
  return { label, ops: [{ type: 'cells', changes }] };
}

function isEmpty(entry: HistoryEntry): boolean {
  return entry.ops.every((op) => {
    if (op.type === 'cells' || op.type === 'styles' || op.type === 'comments') {
      return op.changes.length === 0;
    }
    if (op.type === 'filter' || op.type === 'wrap') {
      return op.before === op.after;
    }
    if (
      op.type === 'validations' ||
      op.type === 'conditionalFormats' ||
      op.type === 'sparklines' ||
      op.type === 'objects' ||
      op.type === 'printArea' ||
      op.type === 'pageSetup' ||
      op.type === 'merges' ||
      op.type === 'links' ||
      op.type === 'tables' ||
      op.type === 'pivotBlocks' ||
      op.type === 'hiddenLines' ||
      op.type === 'lineGroups' ||
      op.type === 'names'
    ) {
      return op.before === op.after;
    }
    if (op.type === 'sheets' || op.type === 'csvStructure') {
      // A worksheet lifecycle change or a CSV structural swap is always a real change.
      return false;
    }
    if (op.type === 'pivot') {
      return pivotLinksEqual(op.before, op.after);
    }
    if (op.type === 'csvRows') {
      return op.records.length === 0;
    }
    return op.count === 0;
  });
}

/** Steps from before a save are kept until they hold this many changed cells together; then the oldest go. */
const KEPT_CELLS = 500_000;

/** About how many cells `entry` keeps in memory. */
function cellsIn({ ops }: HistoryEntry): number {
  let cells = 0;
  for (const op of ops) {
    if (op.type === 'cells' || op.type === 'styles' || op.type === 'comments') {
      cells += op.changes.length;
    } else if (op.type === 'rows' || op.type === 'cols') {
      cells += op.data.reduce((total, line) => total + line.length, 0);
    } else if (op.type === 'csvRows') {
      cells += op.records.length;
    }
  }
  return cells;
}

const swapsDocument = ({ ops }: HistoryEntry): boolean => ops.some(({ type }) => type === 'csvStructure');

/**
 * Undo/redo stacks over document operations. Multi-cell operations such as
 * Replace All, range paste, or a row deletion with its formula-reference
 * rewrites are pushed as a single entry, so one Undo undoes the whole
 * operation atomically. A save keeps them, so Undo reaches past it.
 */
export class History {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  /**
   * What leads from the file as last saved to the document as it is: each
   * entry `did` since then, or, for one made before the save and undone since,
   * what its undoing did.
   */
  private sinceSave: Array<{ entry: HistoryEntry; did: HistoryEntry }> = [];
  /**
   * Entries undone and not redone since. Kept apart from the stacks, so an
   * entry cleared from history still reads as done, while one undone
   * before a new edit dropped it from the redo stack stays undone for good.
   */
  private readonly undone = new WeakSet<HistoryEntry>();

  push(entry: HistoryEntry): void {
    if (isEmpty(entry)) {
      return;
    }
    this.undoStack.push(entry);
    this.redoStack = [];
    this.sinceSave.push({ entry, did: entry });
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** The entries done since the last {@link clear}, oldest first; one that was undone is not among them. */
  get entries(): readonly HistoryEntry[] {
    return this.undoStack;
  }

  /** What was done since the last save, in order: the undoing of entries made before it is among them. */
  get changesSinceSave(): HistoryEntry[] {
    return this.sinceSave.map(({ did }) => did);
  }

  /**
   * The CSV table `doc` goes on as `next`, which has `count` records more at `from` (`LosslessDocument.withRecords`):
   * what was done to it names the records from there on by the numbers they have now.
   */
  tableGrown(doc: LosslessDocument, next: LosslessDocument, from: number, count: number): void {
    const stack = [...this.undoStack, ...this.redoStack].flatMap(({ ops }) => ops);
    const since = this.undoStack.map(swapsDocument).lastIndexOf(true) + 1;
    const moved = new Set(
      [...this.undoStack.slice(since), ...this.redoStack].flatMap(({ ops }) =>
        ops.flatMap((op) => (op.type === 'csvRows' ? [op.records] : [])),
      ),
    );
    for (const records of moved) {
      records.forEach((record, i) => {
        if (record >= from) records[i] = record + count;
      });
    }
    for (const op of stack) {
      if (op.type !== 'csvStructure') continue;
      if (op.after === doc) op.after = next;
      if (op.before === doc) op.before = next;
    }
  }

  /** The entry the next Undo would undo, or null. */
  get latest(): HistoryEntry | null {
    return this.undoStack[this.undoStack.length - 1] ?? null;
  }

  /** Whether `entry` was undone and not redone since (clearing the history does not undo anything). */
  isUndone(entry: HistoryEntry): boolean {
    return this.undone.has(entry);
  }

  /**
   * Take back the latest entry. `undoing` makes what that does to the
   * document out of an entry made before the last save; it is asked before
   * anything is changed.
   */
  undo(undoing = (entry: HistoryEntry): HistoryEntry => ({ ...entry, undone: true })): HistoryEntry | null {
    const entry = this.undoStack.pop();
    if (!entry) {
      return null;
    }
    this.redoStack.push(entry);
    this.undone.add(entry);
    const last = this.sinceSave[this.sinceSave.length - 1];
    if (last?.did === entry) {
      this.sinceSave.pop();
    } else {
      this.sinceSave.push({ entry, did: undoing(entry) });
    }
    return entry;
  }

  redo(): HistoryEntry | null {
    const entry = this.redoStack.pop();
    if (!entry) {
      return null;
    }
    this.undoStack.push(entry);
    this.undone.delete(entry);
    const last = this.sinceSave[this.sinceSave.length - 1];
    if (last?.entry === entry && last.did !== entry) {
      this.sinceSave.pop();
    } else {
      this.sinceSave.push({ entry, did: entry });
    }
    return entry;
  }

  /**
   * The document was saved, as it was when the entries `done` were. Its
   * entries stay, so Undo reaches past the save, except for the oldest ones
   * when they hold very much, and for those up to a change of the columns of
   * a CSV, or the rows of a new one: that one swaps the whole document for
   * another, which has nothing to do with the file by now.
   */
  saved(done: readonly HistoryEntry[] = this.undoStack): void {
    let before = 0; // how many of the entries done now were done before the save
    while (before < done.length && done[before] === this.undoStack[before]) before++;
    this.sinceSave = [
      ...done
        .slice(before)
        .map((entry) => ({ entry, did: { ...entry, undone: true as const } }))
        .reverse(),
      ...this.undoStack.slice(before).map((entry) => ({ entry, did: entry })),
    ];
    let from = this.undoStack.length;
    for (let cells = 0; from > 0; from--) {
      const entry = this.undoStack[from - 1];
      cells += from > before ? 0 : cellsIn(entry); // what is not saved yet can all be undone
      if (cells > KEPT_CELLS || swapsDocument(entry)) break;
    }
    this.undoStack = this.undoStack.slice(from);
    const swap = this.redoStack.map(swapsDocument).lastIndexOf(true);
    this.redoStack = this.redoStack.slice(swap + 1);
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.sinceSave = [];
  }
}
