// SPDX-License-Identifier: MIT
/**
 * Logical and error-handling functions.
 */
import {
  booleanValue,
  coerceToBoolean,
  errorValue,
  type FormulaValue,
  makeGrid,
  valuesEqual,
} from '../value';
import { collectValues, NA_ERR, VALUE_ERR } from './helpers';
import { functionGroup, type FunctionDef } from './contract';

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
      // The fallback is evaluated only when needed, and the first argument is
      // read as a grid so that an erroring dynamic array is caught too.
      const g = args[0].grid();
      if (!g.ok) {
        return replaces(g.error) ? args[1].value() : g.error;
      }
      if (g.grid.rows === 1 && g.grid.cols === 1) {
        const v = g.grid.cells[0][0];
        return replaces(v) ? args[1].value() : v;
      }
      // For an array, any error anywhere is replaced cell by cell, so a single
      // bad row does not discard the whole result.
      const fallback = args[1].value();
      const cells = g.grid.cells.map((row) => row.map((v) => (replaces(v) ? fallback : v)));
      return makeGrid(cells);
    },
  });
}

// ----- Choosing among several cases -----

/** A call whose arguments do not come in the pairs the function reads. */
const ARG_COUNT_ERR = errorValue('#ERROR!');

def({
  name: 'IFS',
  minArgs: 2,
  maxArgs: Infinity,
  signature: 'IFS(condition1, value1, [condition2, value2], …)',
  example: '=IFS(A1>=80, "A", A1>=60, "B", TRUE, "C")',
  category: 'logical',
  call: (args) => {
    if (args.length % 2 !== 0) {
      return ARG_COUNT_ERR;
    }
    // Conditions are read in order and stop at the first true one; no value
    // but the chosen one is evaluated, exactly as IF leaves its other branch.
    for (let i = 0; i < args.length; i += 2) {
      const cond = args[i].value();
      if (cond.type === 'error') {
        return cond;
      }
      const truthy = coerceToBoolean(cond);
      if (truthy === null) {
        return VALUE_ERR;
      }
      if (truthy) {
        return args[i + 1].value();
      }
    }
    return NA_ERR;
  },
});

def({
  name: 'SWITCH',
  minArgs: 3,
  maxArgs: Infinity,
  signature: 'SWITCH(expression, value1, result1, [value2, result2], …, [default])',
  example: '=SWITCH(A1, 1, "Mon", 2, "Tue", "other")',
  category: 'logical',
  call: (args) => {
    const subject = args[0].value();
    if (subject.type === 'error') {
      return subject;
    }
    // Matching is the lookups' equality (`valuesEqual`): text ignores case,
    // a number never equals text, and a blank equals "".
    let i = 1;
    for (; i + 1 < args.length; i += 2) {
      const candidate = args[i].value();
      if (candidate.type === 'error') {
        return candidate;
      }
      if (valuesEqual(subject, candidate)) {
        return args[i + 1].value();
      }
    }
    // An argument left over after the pairs is the default.
    return i < args.length ? args[i].value() : NA_ERR;
  },
});

export const LOGICAL_FUNCTIONS: readonly FunctionDef[] = defs;
