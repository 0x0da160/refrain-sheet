// SPDX-License-Identifier: MIT
/**
 * The evaluation contract between the evaluator and every worksheet function
 * (see `./index.ts`).
 */
import type { DisplayLanguageId } from '../../workbook/display-language';
import type { FormulaValue, ValueGrid } from '../value';

// ---------------------------------------------------------------------------
// The evaluation contract
// ---------------------------------------------------------------------------

/** A grid, or the error that prevented one from being produced. */
export type GridResult = { ok: true; grid: ValueGrid } | { ok: false; error: FormulaValue };

/** What a function returns: one value, or a grid that spills. */
export type FnResult = FormulaValue | ValueGrid;

/** True when a function result is a grid rather than a single value. */
export function isGrid(result: FnResult): result is ValueGrid {
  return (result as ValueGrid).cells !== undefined;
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
   * Which cells the argument names when it is written as a reference (`A1`,
   * `A1:B2`, `A:A`, `1:1`, or a worksheet-qualified one), without reading any
   * of them; null when it is written any other way. A whole-column or
   * whole-row range spans the used rows or columns of its worksheet. A
   * worksheet that does not exist is the `#REF!` error. Absent on hand-built
   * arguments, which name no cells.
   */
  area?(): { ok: true; area: RefArea } | { ok: false; error: FormulaValue } | null;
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
  /**
   * The cell the formula being evaluated is in, read by `ROW()` and
   * `COLUMN()`. Absent where evaluation has no cell (a bare test context).
   */
  readonly cell?: FormulaCell;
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
  | 'arrays';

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
  readonly call: (args: readonly FnArg[], ctx: FnContext) => FnResult;
}

/**
 * A function group's definitions, in registration order, and the `def` that
 * appends to them. Each group module registers its functions with `def` and
 * exports `defs`; `./index.ts` concatenates the groups into the registry.
 */
export function functionGroup(): { defs: FunctionDef[]; def: (entry: FunctionDef) => void } {
  const defs: FunctionDef[] = [];
  return { defs, def: (entry) => void defs.push(entry) };
}
