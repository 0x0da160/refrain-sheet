// SPDX-License-Identifier: MIT
import type { NotifyPort, EditDialogsPort } from '../ports/ui-port';
import { isCsv, isWorkbook } from '../../core/editor-document';
import type { CellRange } from '../../core/clipboard';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { isFormula, shiftFormulaRefs } from '../../core/formula';
import { bringPictures } from '../../core/workbook/cell-pictures';
import type { CellChange, HistoryEntry } from '../../core/workbook/history';
import { mergeIndex } from '../../core/workbook/merged-cells';
import type { RsfDocument } from '../../core/rsf/document';
import type { SheetLinks } from '../../core/workbook/sheet/links';
import { forEachIndexSliced } from '../../core/scheduler';
import type { AppState, Selection, Tab } from '../state';
import {
  broughtFormats,
  type CellLooks,
  type CopiedCells,
  formatIn,
  pastedCells,
  styleOps,
} from '../state/entered';
import { linkOps, linksAfterPaste } from '../state/links';
import { isOneCell } from '../state/merged-cells';
import { growTable } from '../state/table-growth';
import { t } from '../i18n';
import type { ConvertReason } from '../commands';
import { csvCellChange, growOps, LARGE_OP_CELLS, pct, waitsForEditing, withBusy } from './shared';
import { tellAfterPaste } from './cell-hints';
import { rowsToAdd } from './csv/row-insertion';
import { FillCommands } from './fill';
import { InsertCopiedCommands } from './insert-copied';
import { readShown } from './long-read';

/** What a paste is given of {@link CopiedCells}. */
export type PastedCells = [
  matrix: string[][],
  origin: Selection | null,
  links?: SheetLinks | null,
  looks?: CellLooks,
];

/** One paste: what is pasted into which cells, but for the rows a filter hides. */
interface Paste {
  matrix: string[][];
  origin: Selection | null;
  links: SheetLinks | null;
  looks: CellLooks | undefined;
  at: Selection;
  height: number;
  width: number;
  hidden: Set<number> | null;
}

/** The rows and columns a paste goes to. */
const areaOf = ({ at, height, width }: Pick<Paste, 'at' | 'height' | 'width'>): CellRange => ({
  top: at.row,
  left: at.col,
  bottom: at.row + height - 1,
  right: at.col + width - 1,
});

/**
 * Whether a CSV takes a paste without being converted: it gets the rows that
 * are missing, and as a new one, which is in no file yet, the columns too.
 */
const canTake = (tab: Tab, doc: LosslessDocument, paste: Parameters<typeof areaOf>[0]): boolean =>
  (tab.neverSaved && doc.jsonl === null) || rowsToAdd(doc, areaOf(paste)) !== null;

/**
 * Paste, Insert Copied …, Fill Down / drag-fill, and Flash Fill — the
 * paste/fill/flash-fill command group.
 */
export class PasteFillCommands {
  /** Fill Down, drag-fill (AutoFill), and Flash Fill. */
  readonly fill: FillCommands;

  /** Edit > Insert Copied Cells / Rows / Columns. */
  readonly insertCopied: InsertCopiedCommands;

  constructor(
    readonly state: AppState,
    readonly ui: NotifyPort & EditDialogsPort,
    readonly ensureRsf: (tab: Tab, reason: ConvertReason) => Promise<RsfDocument | null>,
    readonly getCopied: () => Promise<CopiedCells | null>,
  ) {
    this.fill = new FillCommands(this);
    this.insertCopied = new InsertCopiedCommands(this);
  }

  /**
   * Paste a rectangular matrix as one atomic, undoable operation, preserving
   * the copied shape. The paste starts at the selected range's top-left cell
   * (the active cell when only one cell is selected). When a
   * larger destination range is selected and each of its dimensions is an
   * exact multiple of the source's, the source pattern repeats to fill the
   * whole selected destination (documented behavior; otherwise the range is
   * pasted once at the range's top-left cell). A CSV gets the rows it needs at
   * its end and keeps every other byte; one that is in no file yet gets columns
   * too, and any other has to be converted for them. `origin` is
   * set for app-internal pastes so relative formula references adjust like a
   * conventional spreadsheet (per tiled offset when the pattern repeats).
   * One merged cell is a destination like any single cell, and one copied
   * value repeated over merged cells goes only where it shows. With `links`,
   * the ones of the cells copied in this app, the destination has these
   * afterwards; without, it keeps its own. The `looks` of cells copied in
   * this app give cells without a number format theirs; text from elsewhere
   * is taken as if it had been typed (`state/entered.ts`).
   */
  async applyPaste(tab: Tab, ...[matrix, origin, links = null, looks]: PastedCells): Promise<boolean> {
    if (!tab.selection || matrix.length === 0 || matrix[0].length === 0) {
      return false;
    }
    const srcH = matrix.length;
    const srcW = matrix[0].length;
    // A selected range anchors the paste at its top-left corner, wherever
    // the active cell sits inside it. Pattern-repeat: fill a larger selected
    // destination when its dimensions are exact multiples of the source's.
    let at = tab.selection;
    let height = srcH;
    let width = srcW;
    const dest = this.state.selectedRange(tab);
    if (dest) {
      at = { row: dest.top, col: dest.left };
      const destRows = dest.bottom - dest.top + 1;
      const destCols = dest.right - dest.left + 1;
      if (
        !isOneCell(tab, dest) &&
        (destRows > srcH || destCols > srcW) &&
        destRows % srcH === 0 &&
        destCols % srcW === 0 &&
        destRows >= srcH &&
        destCols >= srcW
      ) {
        height = destRows;
        width = destCols;
      }
    }
    const containsFormula = matrix.some((row) => row.some((v) => isFormula(v)));

    if (isCsv(tab.doc)) {
      const fits = canTake(tab, tab.doc, { at, height, width });
      if (!fits || containsFormula) {
        const converted = await this.ensureRsf(tab, !fits ? 'paste' : 'formula');
        if (!converted) {
          if (!fits) {
            return false;
          }
          // Formula paste declined: paste as plain literals below.
        }
      }
    }

    if (containsFormula && isWorkbook(tab.doc)) {
      this.bringPictures(tab.doc, matrix);
    }

    // Rows hidden by an active filter are never modified by a paste: the
    // change list skips them (documented, notified below when it happens).
    const hidden = this.state.hiddenRows(tab);

    // Small pastes apply synchronously; large ones build their change list in
    // cooperative time slices behind a percentage progress label (the mutation
    // itself is then applied atomically, so an abandoned scan changes nothing).
    const paste: Paste = { matrix, origin, links, looks, at, height, width, hidden };
    if (height * width <= LARGE_OP_CELLS) {
      const changes: CellChange[] = [];
      for (let i = 0; i < height; i++) {
        this.buildPasteRowChanges(tab.doc, paste, i, changes);
      }
      return this.applyPasteChanges(tab, paste, changes);
    }
    return withBusy(this.ui, t('loading.pasting'), async () => {
      const changes = await readShown(this.state, tab, (doc, isChanged) =>
        this.scanPaste(tab, doc, paste, isChanged),
      );
      return changes !== null && this.applyPasteChanges(tab, paste, changes);
    });
  }

  /** The changes of a large paste, collected in slices. Null when stopped, or when its cells are gone from a CSV. */
  private async scanPaste(
    tab: Tab,
    doc: Tab['doc'],
    paste: Paste,
    shouldStop: () => boolean,
  ): Promise<CellChange[] | null> {
    const { height, width } = paste;
    if (isCsv(doc) && !canTake(tab, doc, paste)) {
      return null;
    }
    paste.hidden = this.state.hiddenRows(tab);
    const totalCells = height * width;
    const changes: CellChange[] = [];
    const completed = await forEachIndexSliced(
      height,
      (i) => this.buildPasteRowChanges(doc, paste, i, changes),
      {
        onProgress: (done, total) =>
          this.ui.setBusy(
            t('loading.pastingCells', {
              done: (done * width).toLocaleString('en-US'),
              total: totalCells.toLocaleString('en-US'),
              pct: pct(done, total),
            }),
            pct(done, total),
          ),
        shouldStop,
      },
    );
    return completed ? changes : null;
  }

  /** Take over the pictures of copied cells, which may come from another file that is open. */
  bringPictures(doc: RsfDocument, matrix: string[][]): void {
    const books = this.state.tabs.map((tab) => tab.doc).filter(isWorkbook);
    bringPictures(doc, matrix, books);
  }

  /** Collect the changes for one destination row of a (possibly tiled) paste. */
  private buildPasteRowChanges(
    doc: Tab['doc'],
    { matrix, origin, at, width, hidden }: Paste,
    i: number,
    changes: CellChange[],
  ): void {
    const srcH = matrix.length;
    const srcW = matrix[0].length;
    const row = at.row + i;
    if (hidden?.has(row)) {
      return; // filtered-out rows are never modified by a paste
    }
    if (isCsv(doc)) {
      if (row >= doc.rowCount) {
        return; // a row that is added with what it holds
      }
      for (let j = 0; j < width; j++) {
        const col = at.col + j;
        const value = matrix[i % srcH][j % srcW];
        if (value !== doc.getValue(row, col)) {
          changes.push(csvCellChange(doc, row, col, value));
        }
      }
      return;
    }
    const merges = mergeIndex(srcH === 1 && srcW === 1 ? doc.activeSheet.merges : []);
    for (let j = 0; j < width; j++) {
      const col = at.col + j;
      if (merges.covers(row, col)) {
        continue;
      }
      let value = matrix[i % srcH][j % srcW];
      if (origin && isFormula(value)) {
        // Each cell shifts by its offset from its own tiled source cell.
        const deltaRow = row - (origin.row + (i % srcH));
        const deltaCol = col - (origin.col + (j % srcW));
        if (deltaRow !== 0 || deltaCol !== 0) {
          value = shiftFormulaRefs(value, deltaRow, deltaCol);
        }
      }
      const before = doc.getValue(row, col);
      if (before === value) {
        continue;
      }
      changes.push({ row, col, before, after: value });
    }
  }

  /** Apply prepared paste changes atomically (CSV bulk edit / RSF entry with grid growth). */
  private applyPasteChanges(tab: Tab, paste: Paste, inputs: CellChange[]): boolean {
    if (waitsForEditing(this.state, tab, () => void this.applyPasteChanges(tab, paste, inputs))) {
      return false;
    }
    const { matrix, links, looks, at, height, width, hidden } = paste;
    const doc = tab.doc;
    let applied: boolean;
    if (isCsv(doc)) {
      applied = this.pasteIntoCsv(tab, doc, paste, inputs);
    } else {
      // RSF: the grid may grow to fit the paste (atomically undoable).
      const ops = growOps(doc, { bottom: at.row + height - 1, right: at.col + width - 1 });
      const { changes, styles } = looks
        ? {
            changes: inputs,
            styles: broughtFormats(doc, inputs, formatIn(looks, { top: at.row, left: at.col })),
          }
        : pastedCells(doc, inputs);
      ops.push({ type: 'cells', changes }, ...styleOps(styles));
      if (links) {
        const area = areaOf(paste);
        const block = { height: matrix.length, width: matrix[0].length };
        ops.push(...linkOps(doc.activeSheet, linksAfterPaste(doc.activeSheet, area, links, block, hidden)));
      }
      const entry: HistoryEntry = { label: 'history.paste', ops };
      applied = this.state.pushEntry(tab, entry, changes);
      if (applied) growTable(this.state, tab, changes);
    }
    if (applied) {
      this.state.setSelection(tab, at, { row: at.row + height - 1, col: at.col + width - 1 });
      this.notifyHiddenRowsSkipped(at.row, at.row + height - 1, hidden);
      if (!looks) tellAfterPaste(this.state, this.ui, tab, inputs);
    }
    return applied;
  }

  /** Makes the `changes` of a paste to a CSV, which gets the rows that it needs at its end. */
  private pasteIntoCsv(tab: Tab, doc: LosslessDocument, paste: Paste, changes: CellChange[]): boolean {
    const { matrix, at, height, width } = paste;
    if (rowsToAdd(doc, areaOf(paste)) === 0) {
      return this.state.bulkEdit(tab, changes, 'history.paste');
    }
    const inTable = doc.rowCount - at.row;
    const values = (n: number): string[] => {
      const row = matrix[(inTable + n) % matrix.length];
      return Array.from({ length: at.col + width }, (_, col) =>
        col < at.col ? '' : row[(col - at.col) % row.length],
      );
    };
    const insertion = { at: doc.rowCount, count: Math.max(0, height - inTable), values };
    return (
      canTake(tab, doc, paste) && this.state.csvStructure.insertRows(tab, insertion, changes, 'history.paste')
    );
  }

  /** Tell the user when an operation left filtered-out (hidden) rows untouched. */
  notifyHiddenRowsSkipped(top: number, bottom: number, hidden: Set<number> | null): void {
    if (!hidden || hidden.size === 0) {
      return;
    }
    let skipped = 0;
    for (let r = top; r <= bottom; r++) {
      if (hidden.has(r)) {
        skipped += 1;
      }
    }
    if (skipped > 0) {
      this.ui.notify(t('notify.hiddenRowsSkipped', { n: skipped }), 'info');
    }
  }

  /**
   * Edit > Insert Copied > Insert Copied Cells…: insert the most recently
   * copied range at the selection, shifting existing cells right (whole
   * columns) or down (whole rows).
   */
  insertCopiedCells(tab: Tab): Promise<boolean> {
    return this.insertCopied.insertCopiedCells(tab);
  }

  /** Edit > Insert Copied > Insert Copied Rows / Insert Copied Columns. */
  insertCopiedAxis(tab: Tab, axis: 'rows' | 'cols'): Promise<boolean> {
    return this.insertCopied.insertCopiedAxis(tab, axis);
  }

  /**
   * Fill Down: the top row of the current selection is copied into the rows
   * below it (within the selection).
   */
  fillDown(tab: Tab): Promise<boolean> {
    return this.fill.fillDown(tab);
  }

  /** Fill a source range into a destination range that extends it downward and/or rightward. */
  applyFill(tab: Tab, source: CellRange, dest: CellRange): Promise<boolean> {
    return this.fill.applyFill(tab, source, dest);
  }

  /**
   * Flash Fill: infer a deterministic text transformation of nearby source
   * columns from the examples the user already typed into the target column,
   * preview it, and — only after explicit confirmation — apply it as one
   * atomic, undoable operation.
   */
  flashFill(tab: Tab): Promise<boolean> {
    return this.fill.flashFill(tab);
  }
}
