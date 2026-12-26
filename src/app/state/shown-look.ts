// SPDX-License-Identifier: MIT
/**
 * How each cell of a worksheet looks once its tables are drawn and its
 * conditional formats have their say: the cell's own style over what the
 * table it is in makes of it, and what the rules make of that. Whatever shows
 * cells (the grid, a print, a picture) asks here; what changes a cell's style
 * goes on asking the cell (`getStyle`), which neither of them ever writes to.
 */
import { type EditorDocument, isWorkbook } from '../../core/editor-document';
import type { RsfDocument } from '../../core/rsf/document';
import { cellPicture, type ShownLook, shownStyle, shownText } from '../../core/workbook/conditional/shown';
import { hiddenLines } from '../../core/workbook/hidden-lines';
import {
  type CellLook,
  type SheetTable,
  type ShownLines,
  tableIndex,
  tablePainter,
} from '../../core/workbook/sheet/tables';
import { sparklinePicture } from '../../core/workbook/sparkline/picture';
import { findSparkline } from '../../core/workbook/sparkline/rule';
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
function lookWith(doc: RsfDocument, sheet: Worksheet, rows: ShownLines, cols: ShownLines): ShownLook {
  const tables = tableIndex(sheet.tables);
  const inTables: CellLook = (row, col) => {
    const table = tables.at(row, col);
    const own = sheet.getStyle(row, col);
    return table ? styleOver(lookOf(table, rows, cols)(row, col), own) : own;
  };
  const look = sheet.tables.length > 0 ? inTables : (row: number, col: number) => sheet.getStyle(row, col);
  const shown =
    sheet.conditionalFormats.length > 0
      ? (row: number, col: number) => shownStyle(doc, sheet, row, col, look(row, col))
      : look;
  const charted: ShownLook =
    sheet.sparklines.length > 0
      ? (row, col) => {
          const own = findSparkline(sheet.sparklines, row, col);
          const style = shown(row, col);
          return own ? { ...style, sparkline: () => sparklinePicture(doc, sheet, own, row, col) } : style;
        }
      : shown;
  if (doc.images.size === 0) {
    return charted;
  }
  return (row, col) => {
    const picture = cellPicture(doc, sheet, row, col);
    const style = charted(row, col);
    return picture ? { ...style, picture } : style;
  };
}

/** The look of the cells of the sheet a tab shows, as the grid shows them now (none for a CSV table). */
export function shownLook(state: Pick<AppState, 'hiddenRows' | 'sortOrder'>, tab: Tab): ShownLook {
  const { doc } = tab;
  if (!isWorkbook(doc)) {
    return () => null;
  }
  return lookWith(
    doc,
    doc.activeSheet,
    { hidden: unseenRows(state, tab), order: state.sortOrder(tab) },
    { hidden: unseenCols(tab), order: null },
  );
}

/** The look of the cells of a worksheet that is not on screen: without the rows and columns a person hid. */
export function sheetLook(doc: RsfDocument, sheet: Worksheet): ShownLook {
  const without = (axis: 'row' | 'col'): ShownLines => {
    const spans = hiddenLinesOn(sheet, axis);
    return { hidden: spans.length > 0 ? hiddenLines(spans) : null, order: null };
  };
  return lookWith(doc, sheet, without('row'), without('col'));
}

/** The text a cell of the sheet a tab shows has on it: a rule can change its number format, or leave it out. */
export const shownValue = (doc: EditorDocument, row: number, col: number): string =>
  isWorkbook(doc) ? shownText(doc, doc.activeSheet, row, col) : doc.getDisplayValue(row, col);
