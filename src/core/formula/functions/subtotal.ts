// SPDX-License-Identifier: MIT
/**
 * `SUBTOTAL`: an aggregation over the rows on screen, which leaves out what
 * other subtotals already count, and `AGGREGATE`, which is told what to
 * leave out.
 *
 * Which cells those are is the workbook's to say (`FnArg.leftOut`). What
 * is done with the others is what the function of that name does with a
 * range, so `SUBTOTAL(9, A1:A5)` is `SUM(A1:A5)` until a row is hidden.
 */
import { type FormulaValue, makeGrid } from '../value';
import { AGGREGATE_FUNCTIONS } from './aggregate';
import {
  type FnArg,
  type FnContext,
  type FnResult,
  functionGroup,
  type FunctionDef,
  type GridResult,
  type Leaving,
} from './contract';
import { DISTRIBUTION_FUNCTIONS } from './distribution';
import { gridWithErrors, numberOf, VALUE_ERR } from './helpers';
import { MATH_FUNCTIONS } from './math';
import { STATISTICS_FUNCTIONS } from './statistics';

const { defs, def } = functionGroup();

const named = (name: string): FunctionDef =>
  [...AGGREGATE_FUNCTIONS, ...MATH_FUNCTIONS, ...STATISTICS_FUNCTIONS, ...DISTRIBUTION_FUNCTIONS].find(
    (fn) => fn.name === name,
  )!;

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
].map(named);
/** Functions 12 and 13, which only `AGGREGATE` has. */
const MORE = ['MEDIAN', 'MODE.SNGL'].map(named);
/** From 14 on, which take an argument after the cells. */
const WITH_ARGUMENT = [
  'LARGE',
  'SMALL',
  'PERCENTILE.INC',
  'QUARTILE.INC',
  'PERCENTILE.EXC',
  'QUARTILE.EXC',
].map(named);

/** Added to a function's number to leave out the rows a person hid as well. */
const BY_HAND = 100;

/** What is not counted: kinds of cells, and errors. */
interface LeavingOut extends Leaving {
  readonly errors: boolean;
}

/** The cells of an argument that are counted, as one column. */
function countedCells(arg: FnArg, leaving: LeavingOut): GridResult {
  const all = gridWithErrors(arg);
  const leftOut = all.ok ? (arg.leftOut?.(leaving) ?? null) : null;
  if (!all.ok || (!leftOut && !leaving.errors)) {
    return all;
  }
  const counted: FormulaValue[][] = [];
  all.grid.cells.forEach((line, row) =>
    line.forEach((value, col) => {
      if (!leftOut?.(row, col) && !(leaving.errors && value.type === 'error')) {
        counted.push([value]);
      }
    }),
  );
  return { ok: true, grid: makeGrid(counted) };
}

/** `arg` as the range of the cells counted. */
function countedRange(arg: FnArg, leaving: LeavingOut): FnArg {
  let counted: GridResult | null = null;
  const lazyGrid = (): GridResult => (counted ??= countedCells(arg, leaving));
  return {
    value: () => VALUE_ERR,
    grid: lazyGrid,
    lazyGrid,
    isRange: () => true,
    isOmitted: () => false,
  };
}

/** `fn` over the cells counted of references; anything else has none. */
function overReferences(
  fn: FunctionDef | undefined,
  args: readonly FnArg[],
  leaving: LeavingOut,
  ctx: FnContext,
): FnResult {
  const missing = args.map((arg) => arg.area?.() ?? null).find((area) => !area?.ok);
  if (!fn || missing !== undefined) {
    return missing?.ok === false ? missing.error : VALUE_ERR;
  }
  return fn.call(
    args.map((arg) => countedRange(arg, leaving)),
    ctx,
  );
}

def({
  name: 'SUBTOTAL',
  minArgs: 2,
  maxArgs: Infinity,
  signature: 'SUBTOTAL(function_num, range1, …)',
  example: '=SUBTOTAL(109, A2:A20)',
  category: 'math',
  subtotal: true,
  call: (args, ctx) => {
    const asked = numberOf(args[0]);
    if (!asked.ok) {
      return asked.error;
    }
    const number = Math.trunc(asked.n);
    const byHand = number > BY_HAND;
    const leaving = { filtered: true, byHand, subtotals: true, errors: false };
    return overReferences(SUBTOTALS[number - (byHand ? BY_HAND : 0) - 1], args.slice(1), leaving, ctx);
  },
});

def({
  name: 'AGGREGATE',
  minArgs: 3,
  maxArgs: Infinity,
  signature: 'AGGREGATE(function_num, options, range1, …)',
  example: '=AGGREGATE(9, 6, A2:A20)',
  category: 'math',
  subtotal: true,
  call: (args, ctx) => {
    const asked = numberOf(args[0]);
    if (!asked.ok) {
      return asked.error;
    }
    const chosen = args[1].isOmitted() ? { ok: true as const, n: 0 } : numberOf(args[1]);
    if (!chosen.ok) {
      return chosen.error;
    }
    // Options 0 to 3 leave out subtotals; 1 and 3 hidden rows too, 2 and 3
    // errors. 4 to 7 are the same with subtotals counted.
    const option = Math.trunc(chosen.n);
    if (option < 0 || option > 7) {
      return VALUE_ERR;
    }
    const hidden = option % 2 === 1;
    const leaving = {
      filtered: hidden,
      byHand: hidden,
      subtotals: option < 4,
      errors: option % 4 >= 2,
    };
    const number = Math.trunc(asked.n);
    const withArgument = WITH_ARGUMENT[number - 14];
    if (!withArgument) {
      return overReferences([...SUBTOTALS, ...MORE][number - 1], args.slice(2), leaving, ctx);
    }
    // These take a computed array as well.
    return args.length === 4 ? withArgument.call([countedRange(args[2], leaving), args[3]], ctx) : VALUE_ERR;
  },
});

export const SUBTOTAL_FUNCTIONS: readonly FunctionDef[] = defs;
