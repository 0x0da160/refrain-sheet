// SPDX-License-Identifier: MIT
/**
 * Logical and error-handling functions.
 */
import { cellAt, overCells } from '../spread';
import { booleanValue, coerceToBoolean, type FormulaValue } from '../value';
import { gridOf, gridOrScalar, isReference, VALUE_ERR, wholeOf } from './helpers';
import { EACH, functionGroup, type FunctionDef, isGrid } from './contract';

const { defs, def } = functionGroup();

// ----- Priority A: logical and error handling -----

for (const name of ['AND', 'OR', 'XOR'] as const) {
  def({
    name,
    minArgs: 1,
    maxArgs: Infinity,
    signature: `${name}(logical1, …)`,
    example: `=${name}(A1>0, B1<10)`,
    category: 'logical',
    call: (args) => {
      let trues = 0;
      let falses = 0;
      for (const arg of args) {
        const read = gridOf(arg);
        if (!read.ok) {
          return read.error;
        }
        const { rows, cols, cells } = read.grid;
        // Text and blanks in cells and in an array are passed over, as in
        // conventional spreadsheets; a value of the formula's own has to be
        // true or false.
        const passedOver = rows !== 1 || cols !== 1 || isReference(arg);
        for (const v of cells.flat()) {
          if (v.type === 'error') {
            return v;
          }
          if (passedOver && (v.type === 'empty' || v.type === 'string')) {
            continue;
          }
          const b = coerceToBoolean(v);
          if (b === null) {
            return VALUE_ERR;
          }
          trues += b ? 1 : 0;
          falses += b ? 0 : 1;
        }
      }
      if (trues + falses === 0) {
        return VALUE_ERR;
      }
      // XOR is true for an odd number of true ones.
      return booleanValue(name === 'AND' ? falses === 0 : name === 'OR' ? trues > 0 : trues % 2 === 1);
    },
  });
}

def({
  name: 'NOT',
  minArgs: 1,
  maxArgs: 1,
  signature: 'NOT(logical)',
  example: '=NOT(A1>10)',
  category: 'logical',
  perCell: EACH,
  call: (args) => {
    const v = args[0].value();
    if (v.type === 'error') {
      return v;
    }
    const b = coerceToBoolean(v);
    return b === null ? VALUE_ERR : booleanValue(!b);
  },
});

for (const [name, replaces] of [
  ['IFERROR', (value: FormulaValue) => value.type === 'error'],
  ['IFNA', (value: FormulaValue) => value.type === 'error' && value.code === '#N/A'],
] as const) {
  def({
    name,
    minArgs: 2,
    maxArgs: 2,
    signature: `${name}(value, value_if_${name === 'IFNA' ? 'na' : 'error'})`,
    example: name === 'IFNA' ? '=IFNA(VLOOKUP(A1, B1:D10, 3, FALSE), "none")' : '=IFERROR(A1/B1, 0)',
    category: 'logical',
    dynamic: true,
    call: (args) => {
      // The first argument is read as a grid so that an erroring dynamic array
      // is caught too, and the fallback is evaluated only when needed.
      const read = gridOf(args[0]);
      const tried = read.ok ? gridOrScalar(read.grid) : read.error;
      if (!isGrid(tried)) {
        return replaces(tried) ? wholeOf(args[1]) : tried;
      }
      // For an array, any error anywhere is replaced cell by cell, so a single
      // bad row does not discard the whole result.
      const fallback = wholeOf(args[1]);
      return overCells([tried, fallback], (row, col) => {
        const value = cellAt(tried, row, col);
        return replaces(value) ? cellAt(fallback, row, col) : value;
      });
    },
  });
}

export const LOGICAL_FUNCTIONS: readonly FunctionDef[] = defs;
