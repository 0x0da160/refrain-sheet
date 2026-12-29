// SPDX-License-Identifier: MIT
/** What the formulas of a file may refer to, by the names the app has for the worksheets now. */
import type { RsfDocument } from '../../../rsf/document';
import type { Worksheet } from '../../../workbook/worksheet';
import type { FormulaScope, TableInfo } from '../read/formula';
import type { Book } from '../read/workbook';

export class AppScopes {
  /** The app's name for a worksheet, by the one it has in the file, and by the one it was read with. */
  private readonly byFile: ReadonlyMap<string, string>;
  private readonly byRead: ReadonlyMap<string, string>;

  constructor(
    private readonly doc: RsfDocument,
    private readonly book: Book,
    /** The app's worksheets in the order of the file's. */
    private readonly sheets: readonly Worksheet[],
  ) {
    this.byFile = new Map(book.sheets.map(({ fileName }, i) => [fileName.toLowerCase(), sheets[i].name]));
    this.byRead = new Map(book.sheets.map(({ name }, i) => [name, sheets[i].name]));
  }

  /** For formulas on `sheet`. */
  on(sheet: Worksheet): FormulaScope {
    return this.of(this.book.sheets[this.sheets.indexOf(sheet)].scope, sheet);
  }

  /** For the definitions of names: of the sheet at a place in the file, or of the whole workbook for null. */
  at(place: number | null): FormulaScope | null {
    if (place === null) {
      return this.of(this.book.scope, null);
    }
    const at = this.book.sheets.findIndex(({ index }) => index === place);
    return at < 0 ? null : this.on(this.sheets[at]);
  }

  private of(scope: FormulaScope, sheet: Worksheet | null): FormulaScope {
    const { doc, byFile, byRead } = this;
    const now = (table: TableInfo | null): TableInfo | null =>
      table && { ...table, sheet: byRead.get(table.sheet) ?? table.sheet };
    return {
      sheet: sheet?.name ?? '',
      sheetName: (name) => byFile.get(name.toLowerCase()) ?? null,
      definedName: (name) => scope.definedName(name),
      table: (name) => now(scope.table(name)),
      tableAt: (row, col) => now(scope.tableAt(row, col)),
      kept: (name, on) => doc.names.standsFor(name, sheet?.id ?? null, on),
    };
  }
}
