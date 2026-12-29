// SPDX-License-Identifier: MIT
/**
 * The dynamic-array spill engine.
 *
 * A formula that returns a rectangular array writes its result across the
 * worksheet starting at the formula cell. That cell is the **spill anchor**;
 * the rest of the rectangle are **derived cells**.
 *
 * ## The one design decision everything follows from
 *
 * Derived cells are **never stored**. A worksheet holds exactly what the user
 * typed; the spill map is recomputed from those inputs whenever the workbook
 * changes. That single choice is what makes the rest fall out for free:
 *
 * - **Persistence.** A `.rsf` file records the anchor formula and nothing else,
 *   so no derived value can go stale on disk and no format change is needed to
 *   store one. Older readers see a normal formula cell.
 * - **Undo/redo.** Undo restores *inputs*; the spill is recomputed from them.
 *   There is no separate spill state to keep in sync with history.
 * - **Structural edits.** Inserting or deleting a row moves the anchor and
 *   rewrites its references exactly like any other formula; the spill follows.
 * - **CSV export, filters, search.** All of them read displayed values, which
 *   already consult the spill map.
 *
 * The cost is that a spill must be recomputed after every mutation — and,
 * with it, every formula result, since which cells a spill covers is not
 * written in any formula (a workbook with no spill is recomputed only where
 * a change reaches; see `RecalcEngine`). That is bounded by
 * {@link canSpill}, a static check that skips any formula which cannot
 * possibly return an array, and by {@link MAX_SPILL_ANCHORS}.
 *
 * ## Placement rules
 *
 * Anchors are placed in **row-major order** — top-to-bottom, left-to-right —
 * and the first one to claim a cell keeps it. An anchor is **blocked**, showing
 * `#SPILL!` and writing nothing at all, when:
 *
 * 1. the rectangle would extend past the worksheet's last row or column, or
 * 2. any cell it covers other than the anchor itself holds a value, or is one
 *    that merged cells hide, or
 * 3. any cell it covers is already an anchor or a derived cell of an earlier
 *    spill.
 *
 * Blocking is all-or-nothing: a blocked anchor never writes a partial result.
 * Working the spills out never changes the size of a worksheet. What is kept
 * out by its edge alone is told ({@link SpillMap.past}), and an edit that
 * comes to that adds the rows and columns (`workbook/spill-growth.ts`).
 *
 * ## What a spilling formula can see
 *
 * Every formula sees spilled values, a spilling one those of the others too.
 * `workbook/spill-rounds.ts` works them out in rounds, so that the answer
 * does not depend on the order two spills happen to sit in.
 */

import type { AstNode } from './ast';
import { lookupFunction } from './functions';
import type { ValueGrid } from './value';

/**
 * Maximum spill anchors evaluated per worksheet. Past this the remaining
 * anchors report `#SPILL!` rather than being silently ignored, so a file
 * crafted with thousands of array formulas cannot make a recalculation
 * unbounded.
 */
export const MAX_SPILL_ANCHORS = 512;

/** Maximum cells all spills on one worksheet may occupy together. */
export const MAX_SPILL_CELLS = 1_000_000;

/** Cells the arrays of one worksheet may come to before it stops working out more of them ({@link SpillBudget}). */
const MAX_EVALUATED_CELLS = 20 * MAX_SPILL_CELLS;

/**
 * Keeps a formula filled down a long column, each copy an array that has no
 * room (`=A:A*2` in every row), from being worked out thousands of times:
 * once more arrays than can be placed have been, a copy of one that gave an
 * array counts as an array without room.
 */
export class SpillBudget {
  private anchors = 0;
  private cells = 0;
  private readonly filling = new Set<object>();

  /** What a formula of `run`, a formula and its copies, comes to; `evaluate` is asked only when that matters. */
  result(run: object, evaluate: () => ValueGrid | null): ValueGrid | null | 'no room' {
    if ((this.anchors > MAX_SPILL_ANCHORS || this.cells > MAX_EVALUATED_CELLS) && this.filling.has(run)) {
      return 'no room';
    }
    const grid = evaluate();
    if (grid) {
      this.anchors += 1;
      this.cells += grid.rows * grid.cols;
      this.filling.add(run);
    }
    return grid;
  }
}

/** The array a formula cell gives: null when it gives none. */
export interface ArrayResult {
  readonly row: number;
  readonly col: number;
  readonly grid: ValueGrid | null | 'no room';
}

/** A placed spill: the anchor cell, its rectangle, and the values it holds. */
export interface SpillAnchor {
  readonly row: number;
  readonly col: number;
  /** Inclusive last row of the rectangle. */
  readonly bottom: number;
  /** Inclusive last column of the rectangle. */
  readonly right: number;
  readonly grid: ValueGrid;
}

/**
 * The spill state of one worksheet. Empty maps are the overwhelmingly common
 * case and cost nothing to consult.
 */
export interface SpillMap {
  /** Placed anchors, keyed `"row,col"`. */
  readonly anchors: ReadonlyMap<string, SpillAnchor>;
  /** Derived cells, keyed `"row,col"`, mapped to their anchor's key. */
  readonly derived: ReadonlyMap<string, string>;
  /** Anchors that could not spill, keyed `"row,col"`; these show `#SPILL!`. */
  readonly blocked: ReadonlySet<string>;
  /** Those of them that only need more rows or columns, with the last cell each would fill. */
  readonly past: ReadonlyMap<string, SpillEnd>;
}

/** An anchor, and the last cell its array would fill. */
export type SpillEnd = Omit<SpillAnchor, 'grid'>;

/** An empty spill map; shared, so worksheets without arrays allocate nothing. */
export const EMPTY_SPILL_MAP: SpillMap = {
  anchors: new Map(),
  derived: new Map(),
  blocked: new Set(),
  past: new Map(),
};

export function cellKey(row: number, col: number): string {
  return `${row},${col}`;
}

/** True when the map holds nothing at all. */
export function isEmptySpillMap(map: SpillMap): boolean {
  return map.anchors.size === 0 && map.blocked.size === 0;
}

/**
 * Static, cheap test for whether a parsed formula could return an array.
 *
 * A range or an array written out is one, an operator gives one when a side of it is one, and so does
 * a call to a function the registry marks `dynamic`; of those with
 * `spreadsOver`, only when one of these arguments is one. Every other
 * function gives a single value whatever it is given, so a workbook full of
 * ordinary `SUM(A1:A9)`, `ROW()` or `SUMPRODUCT((A1:A9>5)*B1:B9)` formulas
 * costs one AST walk per formula and no evaluation at all.
 * A false yes only costs one evaluation; a false *no* would lose a spill, so
 * the bias is towards yes.
 */
export function canSpill(ast: AstNode): boolean {
  switch (ast.kind) {
    case 'range':
    case 'colrange':
    case 'rowrange':
    case 'array':
      return true;
    case 'sheets':
    case 'union':
    case 'intersection':
    case 'span':
    case 'spill':
    case 'name':
    case 'named':
    case 'apply':
      return true;
    case 'let':
      return canSpill(ast.body);
    case 'unary':
      return canSpill(ast.operand);
    case 'binary':
      return canSpill(ast.left) || canSpill(ast.right);
    case 'call': {
      const fn = lookupFunction(ast.name);
      const over = fn?.spreadsOver;
      return fn?.dynamic === true && (!over || ast.args.some((arg, i) => over(i) && canSpill(arg)));
    }
    default:
      return false;
  }
}

/** What placing arrays needs to know of a worksheet. */
export interface SpillSource {
  readonly rowCount: number;
  readonly columnCount: number;
  /** The raw input of a cell (empty string for an empty cell). */
  getValue(row: number, col: number): string;
  /** Whether merged cells hide the cell. */
  isCovered(row: number, col: number): boolean;
}

/**
 * What came of placing an array: its cells are filled, or it has no room whatever the
 * other arrays do, or none next to those placed before it.
 */
export type Placed = 'filled' | 'blocked' | 'taken';

/**
 * The arrays of one worksheet, placed one after the other by the documented
 * rules. Placed again, a formula leaves the cells it filled before.
 */
export class SpillPlacement implements SpillMap {
  readonly anchors = new Map<string, SpillAnchor>();
  readonly derived = new Map<string, string>();
  readonly blocked = new Set<string>();
  readonly past = new Map<string, SpillEnd>();
  /** Cells the arrays placed come to, those of the formulas included. */
  private cells = 0;

  constructor(private readonly source: SpillSource) {}

  /** Place what a formula gives, or null when it gives no array. */
  place({ row, col, grid }: ArrayResult): Placed | null {
    const key = cellKey(row, col);
    const before = this.anchors.get(key);
    if (before && grid && grid !== 'no room' && sameSize(before.grid, grid)) {
      this.anchors.set(key, { ...before, grid });
      return 'filled';
    }
    this.remove(key);
    if (!grid) {
      return null;
    }
    const place = this.roomFor(row, col, grid);
    if (place !== 'filled' || grid === 'no room') {
      this.blocked.add(key);
      return place;
    }
    const anchor = { row, col, bottom: row + grid.rows - 1, right: col + grid.cols - 1, grid };
    this.anchors.set(key, anchor);
    this.cells += grid.rows * grid.cols;
    forEachFilled(anchor, (r, c) => {
      this.derived.set(cellKey(r, c), key);
      return true;
    });
    return 'filled';
  }

  private roomFor(row: number, col: number, grid: ValueGrid | 'no room'): Placed {
    if (grid === 'no room' || this.anchors.size + this.blocked.size >= MAX_SPILL_ANCHORS) {
      return 'taken';
    }
    const { source } = this;
    const bottom = row + grid.rows - 1;
    const right = col + grid.cols - 1;
    if (bottom >= source.rowCount || right >= source.columnCount) {
      const end = { row, col, bottom, right };
      if (grid.rows * grid.cols <= MAX_SPILL_CELLS && this.isFree(end)) {
        this.past.set(cellKey(row, col), end);
      }
      return 'blocked';
    }
    if (this.cells + grid.rows * grid.cols > MAX_SPILL_CELLS) {
      return 'taken';
    }
    let place: Placed = 'filled';
    forEachFilled({ row, col, bottom, right }, (r, c) => {
      const key = cellKey(r, c);
      if (source.getValue(r, c) !== '' || source.isCovered(r, c)) {
        place = 'blocked';
      } else if (this.derived.has(key)) {
        place = 'taken';
      }
      return place === 'filled';
    });
    return place;
  }

  /** Whether the cells of an array that the worksheet has are empty, whatever other arrays fill. */
  private isFree({ row, col, bottom, right }: SpillEnd): boolean {
    const { source } = this;
    const inside = {
      ...{ row, col },
      bottom: Math.min(bottom, source.rowCount - 1),
      right: Math.min(right, source.columnCount - 1),
    };
    let free = true;
    forEachFilled(inside, (r, c) => (free = source.getValue(r, c) === '' && !source.isCovered(r, c)));
    return free;
  }

  private remove(key: string): void {
    this.blocked.delete(key);
    this.past.delete(key);
    const anchor = this.anchors.get(key);
    if (anchor) {
      this.anchors.delete(key);
      this.cells -= anchor.grid.rows * anchor.grid.cols;
      forEachFilled(anchor, (r, c) => this.derived.delete(cellKey(r, c)));
    }
  }
}

const sameSize = (a: ValueGrid, b: ValueGrid): boolean => a.rows === b.rows && a.cols === b.cols;

/** Go through the cells an array fills, the formula's own left out, while `visit` says to go on. */
function forEachFilled(
  { row, col, bottom, right }: SpillEnd,
  visit: (row: number, col: number) => boolean,
): void {
  for (let r = row; r <= bottom; r++) {
    for (let c = r === row ? col + 1 : col; c <= right; c++) {
      if (!visit(r, c)) {
        return;
      }
    }
  }
}
