// SPDX-License-Identifier: MIT
/**
 * Insert > Table…: draw a block of cells as a table, or change or remove the
 * one the active cell is in. A table is only a look over its cells
 * (`src/core/workbook/sheet-tables.ts`), so none of this changes what they
 * hold or how they are formatted themselves.
 */
import { autoAlign } from '../../core/auto-align';
import type { CellRange } from '../../core/clipboard';
import type { Operation } from '../../core/workbook/history';
import type { RsfDocument } from '../../core/workbook/rsf-document';
import {
  MAX_SHEET_TABLES,
  type SheetTable,
  type SheetTables,
  tableIndex,
  tablesEqual,
  tidyTables,
} from '../../core/workbook/sheet-tables';
import { filledBlock, filledPart, filterWithTable, tableProblem } from '../../core/workbook/table-edit';
import type { ConvertReason } from '../commands';
import { t } from '../i18n';
import type { AppState, Tab } from '../state';
import { isOneCell, shownCell } from '../state/merged-cells';
import type { NotifyPort, RangeDialogsPort } from '../ui-port';

export class TableCommands {
  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & RangeDialogsPort,
    private readonly ensureRsf: (tab: Tab, reason: ConvertReason) => Promise<RsfDocument | null>,
  ) {}

  /** Ask for the cells and the look of the table at the active cell, or of a new one, and make it so. */
  async edit(tab: Tab): Promise<boolean> {
    if (!tab.selection) {
      return false;
    }
    const doc = await this.ensureRsf(tab, 'table');
    if (!doc) {
      return false;
    }
    const sheet = doc.activeSheet;
    const { tables, rowCount: rows, columnCount: cols } = sheet;
    const { row, col } = shownCell(tab, tab.selection);
    const known = tableIndex(tables).at(row, col);
    if (!known && tables.length >= MAX_SHEET_TABLES) {
      this.ui.notify(t('notify.tooManyTables', { max: MAX_SHEET_TABLES }), 'warn');
      return false;
    }
    const others = tables.filter((table) => table !== known);
    const table = known ?? this.newTable(tab, doc);
    const result = await this.ui.chooseTable({ table, isNew: known === null, others, rows, cols });
    if (!result || tab.doc !== doc || doc.activeSheet !== sheet || sheet.tables !== tables) {
      return false; // closed, or the tables are no longer the ones it was opened for
    }
    const now = result.action === 'set' ? result.table : null;
    if (now && tableProblem(now, others, rows, cols) !== null) {
      return false;
    }
    return this.put(tab, doc, known, now);
  }

  /** Have the active worksheet hold `now` in place of `known`; either is null for none. */
  private put(tab: Tab, doc: RsfDocument, known: SheetTable | null, now: SheetTable | null): boolean {
    const { id: sheetId, tables, filter, rowCount, columnCount } = doc.activeSheet;
    const others = tables.filter((table) => table !== known);
    const after: SheetTables = tidyTables(now ? [...others, now] : others, rowCount, columnCount);
    if (tablesEqual(tables, after)) {
      return false;
    }
    const filterNow = filterWithTable(filter, known, now, rowCount, columnCount);
    const ops: Operation[] = [
      ...(filterNow === filter
        ? []
        : [{ type: 'filter' as const, before: filter, after: filterNow, sheetId }]),
      { type: 'tables', before: tables, after, sheetId },
    ];
    const label = known === null ? 'history.addTable' : now ? 'history.changeTable' : 'history.removeTable';
    return this.state.pushEntry(tab, { label, sheetId, ops });
  }

  /** What a new table would be: over the selected cells, or over the filled ones around a single one. */
  private newTable(tab: Tab, doc: RsfDocument): SheetTable {
    const { tables, rowCount: rows, columnCount: cols } = doc.activeSheet;
    const taken = tableIndex(tables);
    const filled = (row: number, col: number): boolean =>
      doc.getValue(row, col) !== '' && taken.at(row, col) === null;
    const selected = this.state.selectedRange(tab)!;
    const range =
      tab.selectionKind !== 'cell'
        ? filledPart(filled, selected)
        : isOneCell(tab, selected)
          ? filledBlock(filled, { row: selected.top, col: selected.left }, rows, cols)
          : selected;
    return {
      ...range,
      header: namesColumns(doc, range),
      totals: false,
      rowBands: true,
      columnBands: false,
      firstColumn: false,
      lastColumn: false,
      look: null,
    };
  }
}

/** Whether the first row of `range` looks like the names of its columns: texts only, with something under them. */
function namesColumns(doc: RsfDocument, { top, left, bottom, right }: CellRange): boolean {
  let named = 0;
  for (let col = left; col <= right; col++) {
    if (doc.getValue(top, col) === '') continue;
    if (autoAlign(doc.evaluateCell(top, col)) !== 'left') return false;
    named += 1;
  }
  return named > 0 && bottom > top;
}
