// SPDX-License-Identifier: MIT
/**
 * The size of a range, a cell's address as text, and choosing among values
 * and ranges by number.
 */
import { columnLabel, MAX_REF_COLUMN, MAX_REF_ROW, quoteSheetName } from '../refs';
import { numberValue } from '../value';
import { type FunctionDef, functionGroup } from './contract';
import { gridOf, gridOrScalar, numberOf, VALUE_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = functionGroup();

for (const name of ['ROWS', 'COLUMNS'] as const) {
  const rows = name === 'ROWS';
  def({
    name,
    minArgs: 1,
    maxArgs: 1,
    signature: `${name}(array)`,
    example: `=${name}(A1:C10)`,
    category: 'lookup',
    call: (args) => {
      // The size of a reference is known without reading its cells.
      const where = args[0].area?.();
      if (where) {
        if (!where.ok) {
          return where.error;
        }
        const { top, bottom, left, right } = where.area;
        return numberValue(rows ? bottom - top + 1 : right - left + 1);
      }
      const read = gridOf(args[0]);
      return read.ok ? numberValue(rows ? read.grid.rows : read.grid.cols) : read.error;
    },
  });
}

def({
  name: 'CHOOSE',
  minArgs: 2,
  maxArgs: Infinity,
  signature: 'CHOOSE(index_num, value1, [value2], …)',
  example: '=CHOOSE(A1, "low", "middle", "high")',
  category: 'lookup',
  dynamic: true,
  spreadsOver: (argument) => argument > 0,
  call: (args) => {
    const index = numberOf(args[0]);
    if (!index.ok) {
      return index.error;
    }
    // Only the chosen argument is evaluated, as for IF.
    const chosen = args[Math.trunc(index.n)];
    if (index.n < 1 || !chosen) {
      return VALUE_ERR;
    }
    const read = gridOf(chosen);
    return read.ok ? gridOrScalar(read.grid) : read.error;
  },
});

const texts = valueFunctionGroup();

texts.def({
  name: 'ADDRESS',
  signature: 'ADDRESS(row_num, column_num, [abs_num], [a1], [sheet_text])',
  example: '=ADDRESS(2, 3)',
  category: 'lookup',
  takes: ['number', 'number', 'number?', 'boolean?', 'text?'],
  apply: (rowNumber, colNumber, fixed = 1, a1 = true, sheet = undefined) => {
    const [row, col, kind] = [Math.trunc(rowNumber), Math.trunc(colNumber), Math.trunc(fixed)];
    if (row < 1 || row > MAX_REF_ROW + 1 || col < 1 || col > MAX_REF_COLUMN + 1 || kind < 1 || kind > 4) {
      return VALUE_ERR;
    }
    // 1 fixes both, 2 the row, 3 the column, 4 neither.
    const fixedRow = kind <= 2;
    const fixedCol = kind % 2 === 1;
    const cell = a1
      ? `${fixedCol ? '$' : ''}${columnLabel(col - 1)}${fixedRow ? '$' : ''}${row}`
      : `R${fixedRow ? row : `[${row}]`}C${fixedCol ? col : `[${col}]`}`;
    return sheet === undefined ? cell : `${sheet === '' ? '' : quoteSheetName(sheet)}!${cell}`;
  },
});

export const REFERENCE_FUNCTIONS: readonly FunctionDef[] = [...defs, ...texts.defs];
