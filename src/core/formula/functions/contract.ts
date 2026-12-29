// SPDX-License-Identifier: MIT
/**
 * The evaluation contract between the evaluator and every worksheet function
 * (see `./index.ts`).
 */
import type { DisplayLanguageId } from '../../workbook/display-language';
import { KeptResults } from '../kept-results';
import { cellAt, overCells } from '../spread';
import { type FormulaValue, scalarGrid, type ValueGrid } from '../value';

// ---------------------------------------------------------------------------
// The evaluation contract
// ---------------------------------------------------------------------------

/** A grid, or the error that prevented one from being produced. */
export type GridResult = { ok: true; grid: ValueGrid } | { ok: false; error: FormulaValue };

/** What a function returns: one value, or a grid that spills. */
export type FnResult = FormulaValue | ValueGrid;

/** True when a function result is a grid rather than a single value. */
export function isGrid(result: FnResult): result is ValueGrid {
  return (result as ValueGrid).rows !== undefined;
}

/**
 * One argument of a call, evaluated on demand and memoized by the evaluator.
 */
export interface FnArg {
  /**
   * The argument as a single value. A multi-cell range or array collapses to
   * `#VALUE!`, matching the engine's scalar semantics.
   */
  value(): FormulaValue;
  /** The argument as a rectangular grid; a single value becomes 1×1. */
  grid(): GridResult;
  /**
   * {@link grid}, except that a range's cells are not read from the worksheet
   * until the grid's `cells` are first touched. For a function that can scan
   * a long range through `ValueGrid.column` instead and so may never need
   * them; such a function must still read each argument at the point where
   * it would have called `grid()`, so cells are evaluated in the same order
   * either way. Absent on hand-built arguments, which have nothing to defer.
   */
  lazyGrid?(): GridResult;
  /**
   * True when the argument is written as a **range** (`A1:B2`, `A:A`, `1:10`,
   * or a worksheet-qualified one). A single cell reference is not a range —
   * that distinction is what makes `SUM(A1)` with text in `A1` a `#VALUE!`
   * while `SUM(A1:A1)` skips the text, which is the pre-existing behaviour.
   */
  isRange(): boolean;
  /** True when the argument slot was left empty (`XLOOKUP(a,b,c,,2)`). */
  isOmitted(): boolean;
  /**
   * True when the argument, once evaluated, is one value and neither a range
   * nor a computed array. Absent on hand-built arguments, which are.
   */
  isSingle?(): boolean;
  /**
   * Which cells the argument names when it is written as a reference (`A1`,
   * `A1:B2`, `A:A`, `1:1`, or a worksheet-qualified one), without reading any
   * of them; null when it is written any other way. A whole-column or
   * whole-row range spans the used rows or columns of its worksheet. A
   * worksheet that does not exist is the `#REF!` error. Absent on hand-built
   * arguments, which name no cells.
   */
  area?(): Area | null;
  /** {@link area} for an argument that can name several, which `(A1:A3,C1:C3)` and `Jan:Mar!A1` do. */
  areas?(): Areas | null;
  /** The argument as something to call, when it is a `LAMBDA` or the name of a function; null otherwise. */
  lambda?(): LambdaValue | null;
  /**
   * {@link lambda} for an argument that can be several, put side by side with
   * `HSTACK` or `VSTACK`, by rows. Values can stand among them. Null when they
   * leave a gap.
   */
  lambdas?(): ReadonlyArray<ReadonlyArray<LambdaValue | FormulaValue>> | null;
  /** Whether it is an array, of one value even: what is in one is taken as it is, as in cells. */
  isArray?(): boolean;
  /**
   * Which cells of {@link grid}, by their row and column in it, are of the
   * kinds in `leaving` when the argument is a reference; null when none is.
   * Absent on hand-built arguments.
   */
  leftOut?(leaving: Leaving): ((row: number, col: number) => boolean) | null;
}

/** The kinds of cells a subtotal does not count. */
export interface Leaving {
  /** Cells in rows a filter hides. */
  readonly filtered: boolean;
  /** Cells in rows a person hid. */
  readonly byHand: boolean;
  /** Cells that are subtotals themselves. */
  readonly subtotals: boolean;
}

/** A rectangle of cells a reference names: 0-based, inclusive bounds. */
export interface RefArea {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  /** The worksheet as written, or none for the formula's own. */
  readonly sheet?: string;
}

/** The cells of a reference, or the error it is instead. */
export type Area = { ok: true; area: RefArea } | { ok: false; error: FormulaValue };
export type Areas = { ok: true; areas: readonly RefArea[] } | { ok: false; error: FormulaValue };

/** What `LAMBDA` gives: a calculation to be done with values it is given. */
export interface LambdaValue {
  /** The name of a function that is given by its name. */
  readonly name?: string;
  /** How many values it takes, and how many of these it has to be given. */
  readonly most: number;
  readonly least: number;
  call(values: ReadonlyArray<ValueGrid | FormulaValue>): FnResult;
}

/** What functions can ask of the workbook beyond the values of their arguments. */
export interface FormulaBook {
  /** Used-grid bounds of the formula's own worksheet, which whole columns and rows are clamped to. */
  readonly rowCount?: number;
  readonly columnCount?: number;
  /** The formula in a cell as it is written, null when it has none. */
  formulaAt?(sheet: string | undefined, row: number, col: number): string | null;
  /** The text typed in a cell as it is read aloud; empty when a formula gives it, or it is none. */
  spokenAt?(sheet: string | undefined, row: number, col: number): string;
  /**
   * What the pivot table at a cell shows as `value` for `items`, each a field
   * by its name and what it is there; null when it does not show that, or
   * there is no pivot table.
   */
  pivotValue?(
    sheet: string | undefined,
    at: FormulaCell,
    value: string,
    items: ReadonlyArray<readonly [field: string, item: FormulaValue]>,
  ): FormulaValue | null;
  /** The names of the worksheets, in order. */
  sheetNames?(): readonly string[];
  /** The cells a defined name stands for, in a formula in `cell`; null when it stands for something else. */
  cellsNamed?(name: string, sheet: string | undefined, cell: FormulaCell | undefined): RefArea | null;
}

/** The cell a formula is in: 0-based row and column. */
export interface FormulaCell {
  readonly row: number;
  readonly col: number;
}

/** The context every function call receives: per-recalculation settings, and the formula's own cell. */
export interface FnContext {
  /**
   * The wall-clock instant this recalculation pass reads, in milliseconds
   * since the Unix epoch. Fixed for the whole pass so every `NOW()` in a
   * workbook agrees, and injectable so tests are not clock-dependent.
   */
  readonly nowMs: number;
  /**
   * The workbook's stored display language, read by `TEXT()`'s `ddd`/`dddd`
   * weekday-name tokens. See `display-language.ts`.
   */
  readonly displayLanguage: DisplayLanguageId;
  /** Which worksheet of the workbook the formula is on (see `random.ts`). */
  readonly sheet?: number;
  /** How many random numbers this evaluation has drawn so far; `random.ts` counts them here. */
  draws?: number;
  /** About how many steps regular expressions have taken in this evaluation; `patterns.ts` counts them here. */
  patternSteps?: number;
  /**
   * The cell the formula being evaluated is in, read by `ROW()` and
   * `COLUMN()`. Absent where evaluation has no cell (a bare test context).
   */
  readonly cell?: FormulaCell;
  /** The workbook around the formula. Absent where there is none (a bare test context). */
  readonly book?: FormulaBook;
  /** What the calls of `LAMBDA`s have come to in this evaluation; the evaluator counts it here. */
  lambdas?: LambdaWork;
}

/** The calls of `LAMBDA`s that one formula has made. */
interface LambdaWork {
  /** Those that wait for one another now. */
  depth: number;
  calls: number;
  /** The cells read in them. */
  cells: number;
}

/** Coarse grouping for the formula-help table (autocomplete ignores this). */
export type FunctionCategory =
  | 'math'
  | 'conditional'
  | 'logical'
  | 'information'
  | 'lookup'
  | 'text'
  | 'date'
  | 'statistics'
  | 'financial'
  | 'engineering'
  | 'database'
  | 'arrays'
  | 'compatibility';

export interface FunctionDef {
  readonly name: string;
  /** Minimum argument count (inclusive). */
  readonly minArgs: number;
  /** Maximum argument count (inclusive); `Infinity` for variadic. */
  readonly maxArgs: number;
  /** Call signature shown in autocomplete and the help table. */
  readonly signature: string;
  /** A ready-to-read example formula shown in help. */
  readonly example: string;
  /** Coarse grouping for the formula-help table (autocomplete ignores this). */
  readonly category: FunctionCategory;
  /** True when the result depends on the clock rather than on cells. */
  readonly volatile?: boolean;
  /**
   * True for a function that counts the rows on screen ({@link FnArg.leftOut}):
   * its result changes with the filter and with the rows a person hides, and
   * a cell that calls it is not counted by another one.
   */
  readonly subtotal?: boolean;
  /** True when the function can return a grid (a dynamic array). */
  readonly dynamic?: boolean;
  /**
   * With `dynamic`: a grid comes back only when one of the arguments this
   * accepts, by their index, is a grid itself (`ROW(A1:A3)`), so a call that
   * has no range there (`ROW()`, `ROW(A1)`) is not a possible spill and
   * `canSpill` need not evaluate it.
   */
  readonly spreadsOver?: (argument: number) => boolean;
  /**
   * Which arguments, by their index, take one value: given a range or an
   * array there, the function is worked out once per cell of it.
   */
  readonly perCell?: (argument: number) => boolean;
  /**
   * True when the result depends on the numbers in the arguments alone, so
   * that of a single range is kept with the range (see `../kept-results.ts`).
   */
  readonly ofNumbers?: boolean;
  /**
   * The cells that the result is, for a function that can give a reference
   * (`INDEX` of a range); null when it gives values. It is asked where cells
   * are wanted, as in `ROW(INDEX(A1:A9,3))`.
   */
  readonly areas?: (args: readonly FnArg[], ctx: FnContext) => Areas | null;
  /** With `areas`: whether the result is a reference in any case, whose cells are read without asking `call`. */
  readonly isReference?: (args: readonly FnArg[]) => boolean;
  /** True when it reads cells that its arguments do not name (`OFFSET`), so any change can matter to it. */
  readonly reaches?: boolean;
  /** For a function that has another name now: that name. */
  readonly olderNameOf?: string;
  readonly call: (args: readonly FnArg[], ctx: FnContext) => FnResult;
}

/** {@link FunctionDef.perCell} for a function that takes one value in every argument. */
export const EACH = (): boolean => true;

/**
 * A function group's definitions, in registration order, and the `def` that
 * appends to them. Each group module registers its functions with `def` and
 * exports `defs`; `./index.ts` concatenates the groups into the registry.
 *
 * The `call` of one with `perCell` is written for one value in those
 * arguments, and is asked once per cell when one of them has several.
 */
export function functionGroup(): {
  defs: FunctionDef[];
  def: (entry: FunctionDef) => void;
} {
  const defs: FunctionDef[] = [];
  const def = (entry: FunctionDef): void => {
    const { perCell, dynamic, areas } = entry;
    const call = entry.ofNumbers ? keptWithRange(entry.call) : entry.call;
    // One that is `dynamic` anyway gives arrays for other reasons too.
    const spreading = perCell && {
      call: calledPerCell(
        call,
        perCell,
        !entry.areas && !entry.volatile && !entry.subtotal && !entry.reaches,
      ),
      dynamic: true,
      // Worked out once per cell, it gives values.
      areas:
        areas &&
        ((args: readonly FnArg[], ctx: FnContext) =>
          args.some((arg, i) => perCell(i) && arg.isSingle?.() === false) ? null : areas(args, ctx)),
    };
    defs.push({ ...entry, call, ...spreading, ...(perCell && !dynamic ? { spreadsOver: perCell } : {}) });
  };
  return { defs, def };
}

/** `call`, asked once for a range that is its only argument. */
function keptWithRange(call: FunctionDef['call']): FunctionDef['call'] {
  const kept = new KeptResults<FnResult>();
  return (args, ctx) => {
    const read = args.length === 1 && args[0].isRange() ? args[0].grid() : null;
    return read?.ok ? kept.of(read.grid, '', () => call(args, ctx)) : call(args, ctx);
  };
}

/**
 * `call` for each cell of the arguments that have several where it takes one
 * value; `keeps` when the result depends on the values of the arguments alone.
 */
function calledPerCell(
  call: FunctionDef['call'],
  perCell: (argument: number) => boolean,
  keeps: boolean,
): FunctionDef['call'] {
  const kept = new KeptResults<FormulaValue | ValueGrid>();
  return (args, ctx) => {
    if (!args.some((arg, i) => perCell(i) && arg.isSingle?.() === false)) {
      return call(args, ctx);
    }
    const values: Array<ValueGrid | FormulaValue | null> = [];
    let reads = 1; // by each call, in the arguments read whole
    args.forEach((arg, i) => {
      const read =
        arg.isSingle?.() === false ? (perCell(i) ? arg.grid() : (arg.lazyGrid?.() ?? arg.grid())) : null;
      values.push(read && perCell(i) ? (read.ok ? read.grid : read.error) : null);
      reads += read?.ok && !perCell(i) ? read.grid.rows * read.grid.cols : 0;
    });
    const work = (): FormulaValue | ValueGrid =>
      overCells(
        values.filter((value) => value !== null),
        (row, col) => {
          const result = call(
            args.map((arg, i) => (values[i] === null ? arg : singleArg(cellAt(values[i], row, col)))),
            ctx,
          );
          return isGrid(result) ? result.cells[0][0] : result;
        },
        reads,
      );
    const several = args.flatMap((arg, i) => (arg.isSingle?.() === false ? [i] : []));
    const range = several.length === 1 && args[several[0]].isRange() ? values[several[0]] : null;
    if (!keeps || !range || !isGrid(range)) {
      return work();
    }
    const beside = args.map((arg, i) =>
      i === several[0] ? 'range' : arg.isOmitted() ? 'none' : arg.value(),
    );
    return kept.of(range, JSON.stringify([ctx.displayLanguage, beside]), work);
  };
}

/** An argument that is one value worked out already. */
function singleArg(value: FormulaValue): FnArg {
  return {
    value: () => value,
    grid: () =>
      value.type === 'error' ? { ok: false, error: value } : { ok: true, grid: scalarGrid(value) },
    isRange: () => false,
    isOmitted: () => false,
  };
}
