// SPDX-License-Identifier: MIT
/**
 * Aggregation, counting, and conditional aggregation (`SUMIFS` and friends).
 */
import { columnOf } from '../column-grid';
import { type ColumnScan, scanColumns } from '../columnar';
import { type Criterion, matchesCriterion, parseCriterion } from '../criteria';
import { addCells, Tally, tallyOf } from '../tally';
import { toNumber } from '../text-number';
import {
  type ColumnData,
  errorValue,
  type FormulaValue,
  MAX_CRITERIA_PAIRS,
  numberValue,
  type ValueGrid,
} from '../value';
import { functionGroup, type FunctionDef, type FnArg, type FnResult } from './contract';
import { DIV0_ERR, gridWithErrors, isReference, NUM_ERR, readNow, sameShape, VALUE_ERR } from './helpers';

const { defs, def } = functionGroup();

// ---------------------------------------------------------------------------
// Conditional aggregation
// ---------------------------------------------------------------------------

/**
 * Parse and validate the `criteria_range, criterion` pairs shared by
 * `COUNTIFS`, `SUMIFS`, and `AVERAGEIFS`. Every criteria range must have the
 * same shape as `shape` (the sum/average range, or the first criteria range
 * for `COUNTIFS`); a mismatch is `#VALUE!` rather than a silently misaligned
 * scan.
 */
type PairList = { ok: true; pairs: CriteriaPair[] } | { ok: false; error: FormulaValue };

/** A range to scan: its grid, and its typed column when it has one (see `../columnar.ts`). */
interface ScanRange {
  grid: ValueGrid;
  column: ColumnData | null;
}

type CriteriaPair = ScanRange & { criterion: Criterion };

/**
 * Read a range argument for a scan, now: its typed column when it is one long
 * worksheet column, otherwise its cells — at the same point, and so in the
 * same order across arguments, as a plain `grid()` call reads them.
 */
function scanRangeOf(arg: FnArg): { ok: true; range: ScanRange } | { ok: false; error: FormulaValue } {
  const g = readNow(gridWithErrors(arg));
  return g.ok ? { ok: true, range: { grid: g.grid, column: columnOf(g.grid) } } : g;
}

function readCriteriaPairs(args: readonly FnArg[], from: number, shape: ValueGrid | null): PairList {
  const count = args.length - from;
  if (count <= 0 || count % 2 !== 0) {
    return { ok: false, error: errorValue('#ERROR!') };
  }
  if (count / 2 > MAX_CRITERIA_PAIRS) {
    return { ok: false, error: NUM_ERR };
  }
  const pairs: CriteriaPair[] = [];
  let reference = shape;
  for (let i = from; i < args.length; i += 2) {
    const g = scanRangeOf(args[i]);
    if (!g.ok) {
      return { ok: false, error: g.error };
    }
    reference ??= g.range.grid;
    if (!sameShape(g.range.grid, reference)) {
      return { ok: false, error: VALUE_ERR };
    }
    const criterionValue = args[i + 1].value();
    if (criterionValue.type === 'error') {
      return { ok: false, error: criterionValue };
    }
    const parsed = parseCriterion(criterionValue);
    if (!parsed.ok) {
      return { ok: false, error: VALUE_ERR };
    }
    pairs.push({ ...g.range, criterion: parsed.criterion });
  }
  return { ok: true, pairs };
}

/**
 * Visit every position of the criteria shape, calling `hit` for positions that
 * satisfy every criterion, until it returns an error.
 */
function scanCriteria(
  pairs: readonly CriteriaPair[],
  hit: (row: number, col: number) => FormulaValue | null,
): FormulaValue | null {
  const shape = pairs[0].grid;
  for (let r = 0; r < shape.rows; r++) {
    for (let c = 0; c < shape.cols; c++) {
      if (pairs.every((pair) => matchesCriterion(pair.grid.cells[r][c], pair.criterion))) {
        const err = hit(r, c);
        if (err) {
          return err;
        }
      }
    }
  }
  return null;
}

/**
 * Count the positions satisfying every criterion and tally `values` there:
 * over typed columns when every range has one, cell by cell otherwise. The
 * two compute the same thing (see `../columnar.ts`).
 */
function tallyMatches(pairs: readonly CriteriaPair[], values: ScanRange | null): ColumnScan {
  const columns: Array<{ column: ColumnData; criterion: Criterion }> = [];
  for (const pair of pairs) {
    if (pair.column) {
      columns.push({ column: pair.column, criterion: pair.criterion });
    }
  }
  if (columns.length === pairs.length && (!values || values.column)) {
    return scanColumns(columns, values ? values.column : null);
  }
  let hits = 0;
  let total = 0;
  let numbers = 0;
  let low = Infinity;
  let high = -Infinity;
  const error = scanCriteria(pairs, (r, c) => {
    hits += 1;
    if (!values) {
      return null;
    }
    const v = values.grid.cells[r][c];
    if (v.type === 'error') {
      return v;
    }
    // Text, blanks, TRUE and FALSE contribute nothing, as for SUM.
    if (v.type === 'number') {
      total += v.value;
      numbers += 1;
      low = v.value < low ? v.value : low;
      high = v.value > high ? v.value : high;
    }
    return null;
  });
  return error ? { error } : { error: null, hits, total, numbers, low, high };
}

/** `COUNTIF` / `COUNTIFS`: how many positions satisfy every criterion. */
function countMatches(args: readonly FnArg[]): FnResult {
  const pairs = readCriteriaPairs(args, 0, null);
  if (!pairs.ok) {
    return pairs.error;
  }
  const found = tallyMatches(pairs.pairs, null);
  return found.error ?? numberValue(found.hits);
}

/** `SUMIF` / `AVERAGEIF`: one criteria range, one criterion, one value range. */
function singleCriteriaAggregate(args: readonly FnArg[], mode: Mode): FnResult {
  const criteria = scanRangeOf(args[0]);
  if (!criteria.ok) {
    return criteria.error;
  }
  const criterionValue = args[1].value();
  if (criterionValue.type === 'error') {
    return criterionValue;
  }
  const parsed = parseCriterion(criterionValue);
  if (!parsed.ok) {
    return VALUE_ERR;
  }
  let values = criteria.range;
  if (args.length >= 3 && !args[2].isOmitted()) {
    const g = scanRangeOf(args[2]);
    if (!g.ok) {
      return g.error;
    }
    if (!sameShape(g.range.grid, criteria.range.grid)) {
      return VALUE_ERR;
    }
    values = g.range;
  }
  return reduceMatches([{ ...criteria.range, criterion: parsed.criterion }], values, mode);
}

type Mode = 'sum' | 'average' | 'max' | 'min';

/** What the numbers of `values` at every matching position come to. */
function reduceMatches(pairs: readonly CriteriaPair[], values: ScanRange, mode: Mode): FnResult {
  const found = tallyMatches(pairs, values);
  if (found.error) {
    return found.error;
  }
  const { total, numbers, low, high } = found;
  switch (mode) {
    case 'sum':
      return numberValue(total);
    case 'average':
      return numbers === 0 ? DIV0_ERR : numberValue(total / numbers);
    case 'max':
    case 'min':
      return numberValue(numbers === 0 ? 0 : mode === 'max' ? high : low);
  }
}

// ----- Pre-existing aggregation (behaviour preserved exactly) -----

for (const name of ['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT'] as const) {
  def({
    name,
    // Zero arguments has always been accepted here (`=SUM()` is 0), and
    // changing that would break existing workbooks for no gain.
    minArgs: 0,
    maxArgs: Infinity,
    signature: `${name}(value, …)`,
    example: name === 'AVERAGE' ? '=AVERAGE(B1:B20)' : `=${name}(A1:A10)`,
    category: 'math',
    call: (args) => {
      const tally = new Tally();
      for (const arg of args) {
        const err = addArgument(tally, arg, name === 'COUNT');
        if (err) {
          return err;
        }
      }
      const { sum, count, low, high } = tally;
      switch (name) {
        case 'SUM':
          return numberValue(sum);
        case 'AVERAGE':
          return count === 0 ? DIV0_ERR : numberValue(sum / count);
        case 'MIN':
          return numberValue(count === 0 ? 0 : low);
        case 'MAX':
          return numberValue(count === 0 ? 0 : high);
        case 'COUNT':
          return numberValue(count);
      }
    },
  });
}

/**
 * Take in the numbers of one argument, as `collectNumbers` finds them,
 * or give the error in it. `COUNT` takes the same numbers and passes over what
 * the others stop at: an error, and text that is not a number.
 * `COUNT(SEARCH("x", A1:A9))` counts the cells with an x.
 */
function addArgument(tally: Tally, arg: FnArg, passErrors: boolean): FormulaValue | null {
  const g = gridWithErrors(arg);
  if (!g.ok) {
    return g.error;
  }
  const { grid } = g;
  if (grid.rows !== 1 || grid.cols !== 1 || isReference(arg)) {
    addCells(tally, grid);
    return passErrors ? null : tally.error;
  }
  const value = grid.cells[0][0];
  if (value.type === 'error' && !passErrors) {
    return value;
  }
  if (value.type === 'empty' && !arg.isOmitted()) {
    return null;
  }
  const n = toNumber(value);
  if (n !== null) {
    tally.addNumber(n);
    return null;
  }
  return passErrors ? null : VALUE_ERR;
}

// ----- Priority A: counting and conditional aggregation -----

def({
  name: 'COUNTA',
  minArgs: 1,
  maxArgs: Infinity,
  signature: 'COUNTA(value, …)',
  example: '=COUNTA(A1:A10)',
  category: 'conditional',
  call: (args) => {
    // COUNTA counts everything that is not blank — including errors, which is
    // the documented conventional behaviour (an error *is* a value).
    let n = 0;
    for (const arg of args) {
      const g = gridWithErrors(arg);
      if (!g.ok) {
        return g.error;
      }
      n += arg.isOmitted() ? g.grid.rows * g.grid.cols : tallyOf(g.grid).filled;
    }
    return numberValue(n);
  },
});

def({
  name: 'COUNTBLANK',
  minArgs: 1,
  maxArgs: 1,
  signature: 'COUNTBLANK(range)',
  example: '=COUNTBLANK(A1:A10)',
  category: 'conditional',
  call: (args) => {
    const g = gridWithErrors(args[0]);
    if (!g.ok) {
      return g.error;
    }
    // A cell holding the empty string counts as blank, matching the
    // conventional behaviour for a formula that returned "".
    const { filled, emptyTexts } = tallyOf(g.grid);
    return numberValue(g.grid.rows * g.grid.cols - filled + emptyTexts);
  },
});

def({
  name: 'COUNTIF',
  minArgs: 2,
  maxArgs: 2,
  signature: 'COUNTIF(range, criterion)',
  example: '=COUNTIF(A1:A10, ">10")',
  category: 'conditional',
  perCell: (i) => i === 1,
  call: countMatches,
});

def({
  name: 'COUNTIFS',
  minArgs: 2,
  maxArgs: Infinity,
  signature: 'COUNTIFS(range1, criterion1, …)',
  example: '=COUNTIFS(A1:A10, ">10", B1:B10, "yes")',
  category: 'conditional',
  perCell: (i) => i % 2 === 1,
  call: countMatches,
});

def({
  name: 'SUMIF',
  minArgs: 2,
  maxArgs: 3,
  signature: 'SUMIF(range, criterion, [sum_range])',
  example: '=SUMIF(A1:A10, ">10", B1:B10)',
  category: 'conditional',
  perCell: (i) => i === 1,
  call: (args) => singleCriteriaAggregate(args, 'sum'),
});

def({
  name: 'AVERAGEIF',
  minArgs: 2,
  maxArgs: 3,
  signature: 'AVERAGEIF(range, criterion, [average_range])',
  example: '=AVERAGEIF(A1:A10, ">10", B1:B10)',
  category: 'conditional',
  perCell: (i) => i === 1,
  call: (args) => singleCriteriaAggregate(args, 'average'),
});

for (const [name, mode] of [
  ['SUMIFS', 'sum'],
  ['AVERAGEIFS', 'average'],
  ['MAXIFS', 'max'],
  ['MINIFS', 'min'],
] as const) {
  def({
    name,
    minArgs: 3,
    maxArgs: Infinity,
    signature: `${name}(${mode}_range, range1, criterion1, …)`,
    example: `=${name}(C1:C10, A1:A10, ">10", B1:B10, "yes")`,
    category: 'conditional',
    perCell: (i) => i > 0 && i % 2 === 0,
    call: (args) => {
      const values = scanRangeOf(args[0]);
      if (!values.ok) {
        return values.error;
      }
      const pairs = readCriteriaPairs(args, 1, values.range.grid);
      if (!pairs.ok) {
        return pairs.error;
      }
      return reduceMatches(pairs.pairs, values.range, mode);
    },
  });
}

export const AGGREGATE_FUNCTIONS: readonly FunctionDef[] = defs;
