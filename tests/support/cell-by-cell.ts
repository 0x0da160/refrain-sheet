// SPDX-License-Identifier: MIT
import { errorValue, type EvalContext } from '../../src/core/formula';
import type { RsfDocument } from '../../src/core/rsf/document';
import type { Worksheet } from '../../src/core/workbook/worksheet';

/** A context that reads the workbook's cells but offers no typed columns. */
export function cellByCell(doc: RsfDocument, sheet: Worksheet): EvalContext {
  return {
    getCell: (row, col) => doc.evaluateInSheet(sheet, row, col),
    rowCount: sheet.rowCount,
    columnCount: sheet.columnCount,
    getSheetCell: (name, row, col) => {
      const target = doc.sheetByName(name);
      return target ? doc.evaluateInSheet(target, row, col) : errorValue('#REF!');
    },
    getSheetBounds: (name) => {
      const target = doc.sheetByName(name);
      return target ? { rowCount: target.rowCount, columnCount: target.columnCount } : null;
    },
  };
}
