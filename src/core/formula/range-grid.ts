// SPDX-License-Identifier: MIT
/**
 * Worksheet ranges as grids: read once per context, when a function first
 * looks at their cells.
 */
import { cellReaderFor, type EvalContext } from './eval-context';
import type { GridResult, RefArea } from './functions';
import {
  type ColumnData,
  EMPTY_VALUE,
  errorValue,
  type FormulaValue,
  MAX_RANGE_CELLS,
  scalarGrid,
  type ValueGrid,
} from './value';

/**
 * Per-context cache of materialized range grids, so a range read by many
 * formula cells (a copied-down VLOOKUP/XLOOKUP table is the common case)
 * builds its rows×cols array once instead of once per reader. Keyed by
 * {@link EvalContext} identity rather than stored on the interface itself,
 * so the cache is invisible to (and never has to be wired up by) callers
 * that build a bare context — it simply never gets populated for them.
 *
 * The workbook is responsible for handing out one context per worksheet and
 * for keeping this cache true: it drops the context on any mutation it does
 * not follow cell by cell, and after a plain cell change it drops the ranges
 * that change can have touched ({@link dropCachedRanges}); see
 * `RecalcEngine`'s `evalContexts` field.
 */
const rangeGridCaches = new WeakMap<EvalContext, Map<string, CachedRange>>();

/** One cached range: where it is, and its grid. */
interface CachedRange {
  sheet: string | undefined;
  top: number;
  bottom: number;
  left: number;
  right: number;
  result: GridResult;
}

/**
 * Forget the cached range grids of `ctx` that `stale` says no longer hold
 * what their cells evaluate to (`sheet` is the worksheet name as written, or
 * undefined for the context's own worksheet). The workbook calls this for a
 * context it keeps across a change that touched only some cells.
 */
export function dropCachedRanges(
  ctx: EvalContext,
  stale: (sheet: string | undefined, top: number, bottom: number, left: number, right: number) => boolean,
): void {
  const cache = rangeGridCaches.get(ctx);
  if (!cache) {
    return;
  }
  for (const [key, range] of cache) {
    if (stale(range.sheet, range.top, range.bottom, range.left, range.right)) {
      cache.delete(key);
    }
  }
}

/** A single-column range at least this long is also offered as a typed column. */
const MIN_COLUMN_ROWS = 1024;

/**
 * A worksheet range as a grid whose cells are read on first use.
 *
 * Reading is what it always was — every cell through the context's cell
 * reader, in row-major order — only deferred, so a function that scans the
 * range through {@link column} never pays for a value object per cell.
 * `FnArg.grid()` touches `cells` at once, which keeps every other function
 * reading its ranges exactly when it did before.
 */
class RangeGrid implements ValueGrid {
  private built: FormulaValue[][] | null = null;

  constructor(
    readonly rows: number,
    readonly cols: number,
    private readonly read: () => FormulaValue[][],
    private readonly typed: (() => ColumnData | null) | null,
    private readonly readOne: (row: number, col: number) => FormulaValue,
  ) {}

  get cells(): FormulaValue[][] {
    return (this.built ??= this.read());
  }

  one(row: number, col: number): FormulaValue {
    return this.built ? this.built[row][col] : this.readOne(row, col);
  }

  column(): ColumnData | null {
    return this.typed ? this.typed() : null;
  }
}

/**
 * Materialize a range result as a grid, bounded by {@link MAX_RANGE_CELLS}.
 *
 * An empty range — a whole-column range on a sheet with no used grid, or a
 * span entirely beyond the used bounds — becomes a 1×1 blank rather than a
 * zero-sized grid, so aggregation over it contributes nothing instead of
 * erroring.
 */
export function rangeToGrid(range: RefArea & { sheet?: string }, ctx: EvalContext): GridResult {
  const { top, bottom, left, right, sheet } = range;
  if (bottom < top || right < left) {
    return { ok: true, grid: scalarGrid(EMPTY_VALUE) };
  }
  const cellCount = (bottom - top + 1) * (right - left + 1);
  if (cellCount > MAX_RANGE_CELLS) {
    return { ok: false, error: errorValue('#VALUE!') };
  }
  const cacheKey = `${sheet ?? ''}|${top}|${bottom}|${left}|${right}`;
  let cache = rangeGridCaches.get(ctx);
  const cached = cache?.get(cacheKey);
  if (cached) {
    return cached.result;
  }
  if (!cache) {
    cache = new Map();
    rangeGridCaches.set(ctx, cache);
  }
  const ranges = cache;
  const readCell = cellReaderFor(sheet, ctx);
  const read = (): FormulaValue[][] => {
    const cells: FormulaValue[][] = [];
    // A cell still on the in-progress stack (a self-reference read through this
    // range, typically caught by IFERROR) reads back as a transient #CYCLE!
    // placeholder that is never what the cell settles to. Such a grid must not
    // stay cached under the range's key, or a later, independent read of the
    // same range would see the placeholder instead of the cell's real, memoized
    // value — see the "self-referential range" regression test.
    let sawTransientCycle = false;
    for (let r = top; r <= bottom; r++) {
      const row: FormulaValue[] = [];
      for (let c = left; c <= right; c++) {
        const value = readCell(r, c);
        if (value.type === 'error' && value.code === '#CYCLE!') {
          sawTransientCycle = true;
        }
        row.push(value);
      }
      cells.push(row);
    }
    if (sawTransientCycle && ranges.get(cacheKey) === entry) {
      ranges.delete(cacheKey);
    }
    return cells;
  };
  const readColumn = ctx.readColumn;
  const typed =
    readColumn && left === right && bottom - top + 1 >= MIN_COLUMN_ROWS
      ? () => readColumn.call(ctx, sheet, left, top, bottom)
      : null;
  const one = (row: number, col: number): FormulaValue => readCell(top + row, left + col);
  const grid = new RangeGrid(bottom - top + 1, right - left + 1, read, typed, one);
  const entry: CachedRange = {
    sheet,
    top,
    bottom,
    left,
    right,
    result: { ok: true, grid },
  };
  ranges.set(cacheKey, entry);
  return entry.result;
}
