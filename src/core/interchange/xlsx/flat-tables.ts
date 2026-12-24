// SPDX-License-Identifier: MIT
/**
 * Tables the format cannot have as tables (a header with a blank cell, merged
 * cells inside): their cells get the look the table gives them as their own.
 */
import type { CellStyle } from '../../workbook/cell-style';
import { hiddenLines } from '../../workbook/hidden-lines';
import {
  type CellLook,
  type SheetTable,
  type ShownLines,
  tableIndex,
  tablePainter,
} from '../../workbook/sheet-tables';
import { styleOver } from '../../workbook/table-look';
import type { Worksheet } from '../../workbook/worksheet';

export class FlatTables {
  private readonly looks = new Map<SheetTable, CellLook>();
  /** A cell's own style over what its table gives it, once for each pair, since formats are found by the style. */
  private readonly made = new Map<CellStyle, Map<CellStyle, CellStyle | null>>();

  /** `filtered`: the rows of `sheet` its filter hides. */
  constructor(
    private readonly tables: readonly SheetTable[],
    sheet: Worksheet,
    filtered: ReadonlySet<number>,
  ) {
    const lines = (hidden: Iterable<number>): ShownLines => ({ hidden: new Set(hidden), order: null });
    const rows = lines([...filtered, ...hiddenLines(sheet.hiddenRows)]);
    const cols = lines(hiddenLines(sheet.hiddenCols));
    tables.forEach((table) => this.looks.set(table, tablePainter(table, rows, cols)));
  }

  /** How the cell looks whose own style is `own`. */
  styleAt(row: number, col: number, own: CellStyle | null): CellStyle | null {
    const table = this.tables.length === 0 ? null : tableIndex(this.tables).at(row, col);
    const base = table && this.looks.get(table)!(row, col);
    if (!base || !own) {
      return own ?? base;
    }
    const known = this.made.get(base) ?? new Map<CellStyle, CellStyle | null>();
    this.made.set(base, known);
    let style = known.get(own);
    if (style === undefined) {
      style = styleOver(base, own);
      known.set(own, style);
    }
    return style;
  }
}
