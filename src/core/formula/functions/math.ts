// SPDX-License-Identifier: MIT
/**
 * Math and rounding functions.
 */
import { numberValue, type ValueGrid } from '../value';
import {
  collectNumbers,
  DIV0_ERR,
  NUM_ERR,
  numberOf,
  optionalNumber,
  roundTo,
  sameShape,
  scannedGrid,
  VALUE_ERR,
} from './helpers';
import { EACH, functionGroup, type FunctionDef } from './contract';
import { sumOfProducts } from './whole-columns';

const { defs, def } = functionGroup();

// ----- Priority A: math and rounding -----

for (const [name, mode] of [
  ['ROUND', 'half'],
  ['ROUNDUP', 'up'],
  ['ROUNDDOWN', 'down'],
] as const) {
  def({
    name,
    minArgs: 1,
    maxArgs: 2,
    signature: `${name}(number, num_digits)`,
    example: `=${name}(A1, 2)`,
    category: 'math',
    perCell: EACH,
    call: (args) => {
      const n = numberOf(args[0]);
      if (!n.ok) {
        return n.error;
      }
      const digits = optionalNumber(args, 1, 0);
      if (!digits.ok) {
        return digits.error;
      }
      const result = roundTo(n.n, digits.n, mode);
      return result === null ? NUM_ERR : numberValue(result);
    },
  });
}

def({
  name: 'ABS',
  minArgs: 1,
  maxArgs: 1,
  signature: 'ABS(number)',
  example: '=ABS(A1)',
  category: 'math',
  perCell: EACH,
  call: (args) => {
    const n = numberOf(args[0]);
    return n.ok ? numberValue(Math.abs(n.n)) : n.error;
  },
});

def({
  name: 'MOD',
  minArgs: 2,
  maxArgs: 2,
  signature: 'MOD(number, divisor)',
  example: '=MOD(A1, 3)',
  category: 'math',
  perCell: EACH,
  call: (args) => {
    const a = numberOf(args[0]);
    if (!a.ok) {
      return a.error;
    }
    const b = numberOf(args[1]);
    if (!b.ok) {
      return b.error;
    }
    if (b.n === 0) {
      return DIV0_ERR;
    }
    // Spreadsheet MOD takes the sign of the divisor, unlike JavaScript's `%`
    // which takes the sign of the dividend: MOD(-3, 2) is 1, not -1.
    return numberValue(a.n - b.n * Math.floor(a.n / b.n));
  },
});

def({
  name: 'PRODUCT',
  minArgs: 1,
  maxArgs: Infinity,
  signature: 'PRODUCT(number1, …)',
  example: '=PRODUCT(A1:A5)',
  category: 'math',
  ofNumbers: true,
  call: (args) => {
    const numbers: number[] = [];
    for (const arg of args) {
      const err = collectNumbers(arg, numbers);
      if (err) {
        return err;
      }
    }
    // No number at all is 0, as it is for SUM, MIN and MAX.
    return numberValue(numbers.length === 0 ? 0 : numbers.reduce((a, b) => a * b, 1));
  },
});

def({
  name: 'SUMPRODUCT',
  minArgs: 1,
  maxArgs: Infinity,
  signature: 'SUMPRODUCT(array1, [array2], …)',
  example: '=SUMPRODUCT(B1:B5, C1:C5)',
  category: 'math',
  call: (args) => {
    const grids: ValueGrid[] = [];
    for (const arg of args) {
      const g = scannedGrid(arg);
      if (!g.ok) {
        return g.error;
      }
      // Every array must line up cell for cell; a mismatch is refused rather
      // than truncated or recycled.
      if (grids.length > 0 && !sameShape(grids[0], g.grid)) {
        return VALUE_ERR;
      }
      grids.push(g.grid);
    }
    const sum = sumOfProducts(grids);
    if (sum) {
      return sum;
    }
    const { rows, cols } = grids[0];
    let total = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let product = 1;
        for (const grid of grids) {
          const v = grid.cells[r][c];
          if (v.type === 'error') {
            return v;
          }
          // Anything but a number counts as 0, TRUE and FALSE too: a condition
          // is multiplied in, or turned into numbers with --(A1:A5="x").
          product *= v.type === 'number' ? v.value : 0;
        }
        total += product;
      }
    }
    return numberValue(total);
  },
});

export const MATH_FUNCTIONS: readonly FunctionDef[] = defs;
