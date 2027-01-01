// SPDX-License-Identifier: MIT
import { runAtOnce } from '../../core/paced-work';
import { LosslessDocument } from '../../core/csv/lossless-document';
import { makeRowsReady, type RowInsertion } from '../../core/csv/row-insertion';
import { isCsv } from '../../core/editor-document';
import { encodeCsvExport } from '../../core/interchange/csv-export';
import {
  filterAfterRowBlocksDeleted,
  shiftFilter,
  shiftHiddenRows,
  validateFilter,
  type SheetFilter,
} from '../../core/workbook/filter';
import type { CellChange } from '../../core/workbook/history';
import type { AppState } from './index';
import { goesOnAs } from './after-save';
import type { Tab } from './types';
import type { WorksheetsState } from './worksheets';

/**
 * Rows and columns of a CSV table. In a file that exists, whole rows are
 * inserted and deleted where they stand and every other byte of it is kept.
 * A new table is in no file yet (`Tab.neverSaved`, #479), so it has no bytes
 * to protect and is written anew from its current values ({@link rebuild}).
 */
export class CsvStructureState {
  constructor(
    private readonly state: AppState,
    private readonly worksheets: WorksheetsState,
  ) {}

  /**
   * Insert rows into a CSV where it stands and keep every other byte of its
   * file (knowledge/domains/csv-preservation-guarantee.md). False, changing
   * nothing, where that cannot be done (`makeRowsReady`). A filter moves with
   * its rows, as in a workbook; an active sort is cleared. `changes` to cells
   * above the new rows join the step. A new CSV, which is in no file yet, is
   * written anew, and gets the columns that the values need too.
   */
  insertRows(
    tab: Tab,
    insertion: RowInsertion,
    changes: CellChange[] = [],
    label = 'history.insertRows',
  ): boolean {
    const before = tab.doc;
    if (isCsv(before) && tab.neverSaved) {
      return this.rebuild(tab, before, this.grown(before, insertion, changes), label);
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

  /**
   * Delete whole rows of a CSV file that has a file behind it, keeping every
   * other byte (knowledge/domains/csv-preservation-guarantee.md): one `csvRows` entry,
   * whatever the number of blocks. False, changing nothing, when the
   * deletion is refused (`checkRowDeletion`); the command checks first and
   * says why. A filter moves with its rows, as in a workbook.
   */
  deleteRows(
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

  /** {@link valuesOf} with `insertion` and the `changes` made, as wide as they need it. */
  private grown(
    doc: LosslessDocument,
    { at, count, values }: RowInsertion,
    changes: readonly CellChange[],
  ): string[][] {
    const now = this.valuesOf(doc);
    const added = Array.from({ length: count }, (_, n) => [...(values?.(n) ?? [])]);
    for (const { row, col, after } of changes) {
      now[row][col] = after ?? doc.getOriginalValue(row, col);
    }
    const rows = [...now.slice(0, at), ...added, ...now.slice(at)];
    const width = rows.reduce((most, row) => Math.max(most, row.length), doc.columnCount);
    return rows.map((row) => Array.from({ length: width }, (_, col) => row[col] ?? ''));
  }

  /** The full current values of a CSV document as a row-major matrix, rectangular at `columnCount`. */
  valuesOf(doc: LosslessDocument): string[][] {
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
  rebuild(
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
}
