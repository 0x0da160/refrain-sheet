// SPDX-License-Identifier: MIT
/**
 * How each cell of a worksheet looks once its tables are drawn: the cell's
 * own style over what the table it is in makes of it. Whatever shows cells
 * (the grid, a print, a picture) asks here; what changes a cell's style goes
 * on asking the cell (`getStyle`), which a table never writes to.
 */
import { isWorkbook } from '../../core/editor-document';
import { hiddenLines } from '../../core/workbook/hidden-lines';
import {
  type CellLook,
  type SheetTable,
  type ShownLines,
  tableIndex,
  tablePainter,
} from '../../core/workbook/sheet/tables';
import { styleOver } from '../../core/workbook/table/look';
import type { Worksheet } from '../../core/workbook/worksheet';
import { hiddenLinesOn, unseenCols, unseenRows } from './hidden-lines';
import type { AppState } from './index';
import type { Tab } from './types';

interface Painted {
  rows: ShownLines;
  cols: ShownLines;
  look: CellLook;
}

/** Each table as it was last drawn: with the same lines shown, it is drawn the same. */
const painted = new WeakMap<SheetTable, Painted>();

const sameLines = (a: ShownLines, b: ShownLines): boolean => a.hidden === b.hidden && a.order === b.order;

function lookOf(table: SheetTable, rows: ShownLines, cols: ShownLines): CellLook {
  const known = painted.get(table);
  if (known && sameLines(known.rows, rows) && sameLines(known.cols, cols)) {
    return known.look;
  }
  const look = tablePainter(table, rows, cols);
  painted.set(table, { rows, cols, look });
  return look;
}

/** The look of the cells of `sheet` while `rows` and `cols` are shown. */
function lookWith(sheet: Worksheet, rows: ShownLines, cols: ShownLines): CellLook {
  const tables = tableIndex(sheet.tables);
  return (row, col) => {
    const table = tables.at(row, col);
    const own = sheet.getStyle(row, col);
    return table ? styleOver(lookOf(table, rows, cols)(row, col), own) : own;
  };
}

/** The look of the cells of the sheet a tab shows, as the grid shows them now (none for a CSV table). */
export function shownLook(state: Pick<AppState, 'hiddenRows' | 'sortOrder'>, tab: Tab): CellLook {
  const { doc } = tab;
  if (!isWorkbook(doc)) {
    return () => null;
  }
  const sheet = doc.activeSheet;
  if (sheet.tables.length === 0) {
    return (row, col) => sheet.getStyle(row, col);
  }
  return lookWith(
    sheet,
    { hidden: unseenRows(state, tab), order: state.sortOrder(tab) },
    { hidden: unseenCols(tab), order: null },
  );
}

/** The look of the cells of a worksheet that is not on screen: without the rows and columns a person hid. */
export function sheetLook(sheet: Worksheet): CellLook {
  const without = (axis: 'row' | 'col'): ShownLines => {
    const spans = hiddenLinesOn(sheet, axis);
    return { hidden: spans.length > 0 ? hiddenLines(spans) : null, order: null };
  };
  return lookWith(sheet, without('row'), without('col'));
}
