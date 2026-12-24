// SPDX-License-Identifier: MIT
/**
 * What a formula is evaluated against: the worksheet its references resolve
 * on, and the workbook around it.
 */
import type { DisplayLanguageId } from '../workbook/display-language';
import type { FormulaBook, Leaving, RefArea } from './functions';
import { type ColumnData, errorValue, type FormulaValue } from './value';

export interface EvalContext extends FormulaBook {
  /** Resolve a cell on the *current* worksheet (already computed for formula cells). */
  getCell(row: number, col: number): FormulaValue;
  /**
   * Used-grid bounds. Whole-column (`A:A`) and whole-row (`1:1`) ranges are
   * clamped to these so they cover only the actual sheet, never an unbounded
   * space. When omitted (e.g. a bare cell context in tests) whole-column/row
   * ranges resolve to empty.
   */
  rowCount?: number;
  columnCount?: number;
  /**
   * Resolve a cell on another worksheet of the same workbook, for
   * worksheet-qualified references (`Sheet1!A1`). Supplied by the workbook,
   * which owns the shared evaluation memo and the in-progress set — that is
   * what makes circular references detectable *across* worksheets. When this
   * is omitted (a single-sheet context) any qualified reference is #REF!.
   */
  getSheetCell?(sheet: string, row: number, col: number): FormulaValue;
  /**
   * Used-grid bounds of another worksheet, resolved by name (case-insensitively,
   * matching the worksheet-name uniqueness policy). Returns null when no such
   * worksheet exists, which makes the whole reference #REF! — a deleted or
   * unknown worksheet is never silently redirected to another one.
   */
  getSheetBounds?(sheet: string): { rowCount: number; columnCount: number } | null;
  /**
   * The wall-clock instant this recalculation pass reads, in milliseconds
   * since the Unix epoch. Supplied by the workbook and held fixed for the
   * whole pass so every `TODAY()` / `NOW()` in a workbook agrees. Omitted in
   * bare test contexts, where it reads as the epoch — deliberately, so a test
   * that forgets to set it fails loudly rather than depending on the clock.
   */
  nowMs?: number;
  /**
   * The workbook's stored display language, read by `TEXT()`'s `ddd`/`dddd`
   * weekday-name tokens (`text-format.ts`). Supplied by the workbook;
   * omitted in bare test contexts, where it falls back to
   * {@link DEFAULT_DISPLAY_LANGUAGE}.
   */
  displayLanguage?: DisplayLanguageId;
  /** Which worksheet of the workbook this is, so `RAND()` differs between two of them. */
  sheetIndex?: number;
  /**
   * Rows `top..bottom` of one worksheet column as typed arrays (see
   * `ColumnData`), on `sheet` or — when it is undefined — on the current
   * worksheet; null when it cannot be supplied. Optional: without it every
   * range is read cell by cell through {@link getCell}, which computes the
   * same results. The workbook supplies it so a scan over a very long range
   * does not build one value object per cell.
   */
  readColumn?(sheet: string | undefined, col: number, top: number, bottom: number): ColumnData | null;
  /**
   * Which cells of `area` are of the kinds in `leaving`, which a subtotal
   * does not count, on `sheet` or, when it is undefined, on the current
   * worksheet. Null when it counts them all. Without it (a bare context)
   * every cell counts.
   */
  leftOut?(sheet: string | undefined, area: RefArea, leaving: Leaving): LeftOut | null;
  /**
   * The cells that the formula in a cell fills, itself included (`A1#`); null
   * when the cell has no formula, or one that has no room.
   */
  filledFrom?(sheet: string | undefined, row: number, col: number): RefArea | null;
}

/** Whether the cell at a worksheet row and column is left out. */
export type LeftOut = (row: number, col: number) => boolean;

/**
 * Resolve the used-grid bounds a reference should be clamped to. Returns null
 * when the reference names a worksheet that cannot be resolved (deleted,
 * renamed, or absent), which makes the whole reference #REF!.
 */
export function boundsFor(
  sheet: string | undefined,
  ctx: EvalContext,
): { rows: number; cols: number } | null {
  if (sheet === undefined) {
    return { rows: ctx.rowCount ?? 0, cols: ctx.columnCount ?? 0 };
  }
  const resolved = ctx.getSheetCell && ctx.getSheetBounds ? ctx.getSheetBounds(sheet) : null;
  return resolved ? { rows: resolved.rowCount, cols: resolved.columnCount } : null;
}

/** The cell reader for a (possibly worksheet-qualified) reference. */
export function cellReaderFor(
  sheet: string | undefined,
  ctx: EvalContext,
): (row: number, col: number) => FormulaValue {
  if (sheet === undefined) {
    return (row, col) => ctx.getCell(row, col);
  }
  const getSheetCell = ctx.getSheetCell;
  if (!getSheetCell) {
    return () => errorValue('#REF!');
  }
  return (row, col) => getSheetCell(sheet, row, col);
}

/**
 * Thrown by a reader of cells to end the evaluation of the formula that
 * reads, which is no error of the formula: functions let it pass.
 */
export class EvaluationStopped extends Error {}
