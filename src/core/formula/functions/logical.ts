// SPDX-License-Identifier: MIT
/**
 * Logical and error-handling functions.
 */
import { cellAt, overCells } from '../spread';
import { booleanValue, coerceToBoolean, type FormulaValue } from '../value';
import { collectValues, gridOf, gridOrScalar, VALUE_ERR, wholeOf } from './helpers';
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
      const values: FormulaValue[] = [];
      const err = collectValues(args, values);
      if (err) {
        return err;
      }
      let seen = 0;
      let result = name === 'AND';
      for (const v of values) {
        if (v.type === 'error') {
          return v;
        }
        // Text and blanks inside a range are ignored, as in conventional
        // spreadsheets; a bare text scalar is still a #VALUE!.
        if (v.type === 'empty') {
          continue;
        }
        const b = coerceToBoolean(v);
        if (b === null) {
          if (values.length === 1) {
            return VALUE_ERR;
          }
          continue;
        }
        seen += 1;
        // XOR is true for an odd number of true ones.
        result = name === 'AND' ? result && b : name === 'OR' ? result || b : result !== b;
      }
      return seen === 0 ? VALUE_ERR : booleanValue(result);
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
