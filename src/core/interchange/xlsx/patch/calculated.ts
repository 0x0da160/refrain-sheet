// SPDX-License-Identifier: MIT
/**
 * The formula a column of a table has in all of its rows, as the file keeps it
 * with the table (`Sales[[#This Row],[Qty]]*2`). A cell that gets that formula
 * is written with it, and not with the cells it stands for.
 */
import { isFormula } from '../../../formula';
import { readArea } from '../area';
import { type CellMap, setCell } from '../edit-collect';
import { translatePlain } from '../formula-fill';
import type { XlsxPackage } from '../package';
import type { FormulaScope } from '../read/formula';
import { child, childrenOf } from '../xml';

/** Those of `cells`, the changed ones of the worksheet at `path`, that hold the formula of their column in a table. */
export function calculatedFormulas(
  pack: XlsxPackage,
  path: string,
  scope: FormulaScope,
  cells: CellMap<string>,
): CellMap<string> {
  const found: CellMap<string> = new Map();
  for (const part of cells.size > 0 ? pack.partsOfType(path, 'table') : []) {
    const root = pack.xml(part);
    const area = root && readArea(root.attrs.ref);
    if (!area) {
      continue;
    }
    childrenOf(child(root, 'tableColumns'), 'tableColumn').forEach((column, i) => {
      const own = child(column, 'calculatedColumnFormula');
      const formula = own && own.attrs.array === undefined ? own.text : '';
      const col = area.left + i;
      for (const [row, line] of formula === '' ? [] : cells) {
        const input = line.get(col);
        if (row < area.top || row > area.bottom || input === undefined || !isFormula(input)) {
          continue;
        }
        const read = translatePlain(formula, scope, row, col);
        if (read.ok && read.src === input) setCell(found, row, col, formula);
      }
    });
  }
  return found;
}
