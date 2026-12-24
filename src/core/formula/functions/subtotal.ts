// SPDX-License-Identifier: MIT
/**
 * `SUBTOTAL`: an aggregation over the rows on screen, which leaves out what
 * other subtotals already count.
 *
 * Which cells are left out is the workbook's to say (`FnArg.leftOut`). What
 * is done with the others is what the function of that name does with a
 * range, so `SUBTOTAL(9, A1:A5)` is `SUM(A1:A5)` until a row is hidden.
 */
import { type FormulaValue, makeGrid } from '../value';
import { AGGREGATE_FUNCTIONS } from './aggregate';
import { functionGroup, type FnArg, type FnResult, type FunctionDef, type GridResult } from './contract';
import { gridOf, numberOf, VALUE_ERR } from './helpers';
import { MATH_FUNCTIONS } from './math';
import { STATISTICS_FUNCTIONS } from './statistics';

const { defs, def } = functionGroup();

/** The functions a subtotal can apply, by number from 1. */
const SUBTOTALS = [
  'AVERAGE',
  'COUNT',
  'COUNTA',
  'MAX',
  'MIN',
  'PRODUCT',
  'STDEV.S',
  'STDEV.P',
  'SUM',
  'VAR.S',
  'VAR.P',
].map((name) =>
  [...AGGREGATE_FUNCTIONS, ...MATH_FUNCTIONS, ...STATISTICS_FUNCTIONS].find((fn) => fn.name === name),
);

/** Added to a function's number to leave out the rows a person hid as well. */
const BY_HAND = 100;

/** The cells of a reference a subtotal counts, as one column. */
function countedCells(arg: FnArg, byHand: boolean): GridResult {
  const named = arg.area?.();
  if (!named) {
    return { ok: false, error: VALUE_ERR };
  }
  if (!named.ok) {
    return named;
  }
  const all = gridOf(arg);
  const leftOut = all.ok ? arg.leftOut?.(byHand) : null;
  if (!all.ok || !leftOut) {
    return all;
  }
  const counted: FormulaValue[][] = [];
  all.grid.cells.forEach((line, row) =>
    line.forEach((value, col) => {
      if (!leftOut(row, col)) {
        counted.push([value]);
      }
    }),
  );
  return { ok: true, grid: makeGrid(counted) };
}

/** `arg` as the range of the cells counted. */
function countedRange(arg: FnArg, byHand: boolean): FnArg {
  let counted: GridResult | null = null;
  return {
    value: () => VALUE_ERR,
    grid: () => (counted ??= countedCells(arg, byHand)),
    isRange: () => true,
    isOmitted: () => false,
  };
}

def({
  name: 'SUBTOTAL',
  minArgs: 2,
  maxArgs: Infinity,
  signature: 'SUBTOTAL(function_num, range1, …)',
  example: '=SUBTOTAL(109, A2:A20)',
  category: 'math',
  subtotal: true,
  call: (args, ctx): FnResult => {
    const asked = numberOf(args[0]);
    if (!asked.ok) {
      return asked.error;
    }
    const number = Math.trunc(asked.n);
    const byHand = number > BY_HAND;
    const fn = SUBTOTALS[number - (byHand ? BY_HAND : 0) - 1];
    return fn
      ? fn.call(
          args.slice(1).map((arg) => countedRange(arg, byHand)),
          ctx,
        )
      : VALUE_ERR;
  },
});

export const SUBTOTAL_FUNCTIONS: readonly FunctionDef[] = defs;
