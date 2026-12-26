// SPDX-License-Identifier: MIT
/**
 * Working out every formula that fills several cells, when some of them read
 * the cells others fill (`=SORT(A2:A9)` over what `=FILTER(…)` in `A2` gives).
 *
 * How far a formula reaches is known only once it is worked out. So each one
 * is placed as soon as it is, and one that reads another formula has that
 * worked out first. What this leaves is a formula that has read a cell as
 * empty before another filled it. These, and all that read them, are worked
 * out again, in rounds, until no filled cell has been read as empty. Most
 * workbooks need one round; a chain of formulas needs no more, as long as each
 * comes after the one it reads, or reads that one's own cell too.
 *
 * Which formula gets a cell that two of them would fill follows from where
 * they are, not from which was worked out first ({@link SpillRounds.arrange}).
 * A formula that reads a cell it fills itself, or several whose results never
 * settle, are circular references. {@link MAX_WORK} bounds what a workbook
 * can make of all this.
 */
import {
  type ArrayResult,
  cellKey,
  EMPTY_SPILL_MAP,
  type SpillAnchor,
  SpillBudget,
  type SpillMap,
  SpillPlacement,
} from '../formula/spill';
import { valueTarget } from '../formula/linked-value';
import { valuePicture } from '../formula/picture-value';
import type { FormulaValue, ValueGrid } from '../formula/value';
import { CellMarks } from './cell/marks';
import type { FormulaRun } from './formula-runs';
import { mergeIndex } from './merged-cells';
import { type CellRect, formulaCellsReading } from './recalc-dependents';
import type { Worksheet } from './worksheet';

/** Formulas that still change after so many rounds are taken for circular references. */
const MAX_ROUNDS = 100;

/** Cells worked out again and placed after the first round, before what still changes is given no room. */
const MAX_WORK = 10_000_000;

/** Run checks one search for the readers of the filled cells may spend (see `formulaCellsReading`). */
const READER_SEARCH_BUDGET = 1_000_000;

/** What the rounds need from the recalculation engine. */
export interface SpillWorkbook {
  readonly sheets: readonly Worksheet[];
  sheetByName(name: string): Worksheet | null;
  /** Read a formula cell, which has it worked out ({@link SpillRounds.beforeFormula}). */
  read(sheet: Worksheet, row: number, col: number): void;
  /** The array a formula gives, null when it gives one value. */
  evaluate(sheet: Worksheet, run: FormulaRun, row: number): ValueGrid | null;
  /** Forget what has been worked out for these cells, and read of them; everything without a list. */
  forget(cells?: readonly CellRect[]): void;
}

/** A formula cell that can fill several cells. */
interface SpillCell {
  readonly on: SheetSpills;
  readonly row: number;
  readonly col: number;
  readonly run: FormulaRun;
  /** What it gives, as last worked out. */
  grid: ArrayResult['grid'];
  /** Whether it has to be worked out (again). */
  stale: boolean;
  /** Whether it is among {@link SpillRounds.waiting}. */
  waits: boolean;
  circular: boolean;
  /**
   * Whether it, or one it waited for, has read its own cell. That is circular
   * for an array; one value may do without (`=INDEX(A:A,ROW()-1)` in column A).
   */
  readBack: boolean;
}

/** The formulas of one worksheet that can fill several cells. */
interface SheetSpills {
  readonly sheet: Worksheet;
  /** In row-major order. */
  readonly cells: SpillCell[];
  readonly byPlace: ReadonlyMap<number, SpillCell>;
  placed: SpillPlacement;
  /** Whether two arrays wanted the same cells, or more than there may be. */
  contended: boolean;
  /** Cells that a formula has read as empty. */
  readonly readEmpty: CellMarks;
  budget: SpillBudget;
}

export class SpillRounds {
  private readonly spills = new Map<Worksheet, SheetSpills>();
  /** The formulas being worked out, each waiting for the next, some to be begun again (see `deep-chains.ts`). */
  private readonly waiting: SpillCell[] = [];
  /** Cells that a formula may have read before they had the value they have now. */
  private changed: CellRect[] = [];
  /** The same, for the cells of a formula found to be a circular reference. */
  private cut: CellRect[] = [];
  private work = 0;

  constructor(private readonly book: SpillWorkbook) {
    for (const sheet of book.sheets) {
      const one = spillsOf(sheet);
      if (one.cells.length > 0) {
        this.spills.set(sheet, one);
      }
    }
  }

  /** Work out and place the arrays of the whole workbook. */
  run(): void {
    let stale = this.allCells();
    for (let round = 0; stale.length > 0; round++) {
      if (round > MAX_ROUNDS || this.work > MAX_WORK) {
        this.giveUp(stale, this.work > MAX_WORK);
        return;
      }
      for (const one of this.spills.values()) {
        one.budget = new SpillBudget();
      }
      // Every other round from the end, for formulas that read those after them.
      for (const cell of round % 2 === 0 ? stale : stale.reverse()) {
        if (cell.stale) {
          this.book.read(cell.on.sheet, cell.row, cell.col);
        }
      }
      if (round === 0) {
        this.work = 0;
      }
      this.arrange();
      stale = this.nextRound();
    }
  }

  /** The filled cells of a worksheet, as far as they are known. */
  mapOf(sheet: Worksheet): SpillMap {
    const placed = this.spills.get(sheet)?.placed;
    return placed && placed.anchors.size + placed.blocked.size > 0 ? placed : EMPTY_SPILL_MAP;
  }

  /** The formula cells found to be circular references. */
  circularCells(): ReadonlyArray<{ sheet: Worksheet; row: number; col: number }> {
    return this.allCells().flatMap(({ on, row, col, circular }) =>
      circular ? [{ sheet: on.sheet, row, col }] : [],
    );
  }

  /** Have a formula cell worked out before it is read; true when that is a circular reference. */
  beforeFormula(sheet: Worksheet, row: number, col: number): boolean {
    const cell = this.cellAt(sheet, row, col);
    if (!cell) {
      return false;
    }
    if (!cell.waits) {
      return this.settle(cell);
    }
    for (const each of this.waitingFrom(cell)) {
      each.readBack = true;
    }
    return true;
  }

  /** Have the formula that fills an empty cell worked out before the cell is read; true when that is a circular reference. */
  beforeEmpty(sheet: Worksheet, row: number, col: number): boolean {
    const one = this.spills.get(sheet);
    if (!one) {
      return false;
    }
    const { anchors, derived } = one.placed;
    const key = derived.size > 0 ? cellKey(row, col) : '';
    const anchor = anchors.get(derived.get(key) ?? '');
    const cell = anchor && this.cellAt(sheet, anchor.row, anchor.col);
    if (cell?.waits) {
      for (const each of this.waitingFrom(cell)) {
        each.circular = true;
      }
      return true;
    }
    if (cell) {
      this.settle(cell);
    }
    if (!derived.has(key)) {
      one.readEmpty.add(row, col);
    }
    return false;
  }

  /** Take a formula cell for one being worked out while others are; false when it is not one of these. */
  hold(sheet: Worksheet, row: number, col: number): boolean {
    const cell = this.cellAt(sheet, row, col);
    if (cell) {
      this.wait(cell);
    }
    return cell !== undefined;
  }

  /** The opposite of {@link hold}, for the cell held last. */
  release(sheet: Worksheet, row: number, col: number): boolean {
    const cell = this.cellAt(sheet, row, col);
    if (cell) {
      this.endWait();
    }
    return cell !== undefined;
  }

  private wait(cell: SpillCell): void {
    cell.waits = true;
    this.waiting.push(cell);
  }

  private endWait(): void {
    const cell = this.waiting.pop();
    if (cell) {
      cell.waits = false;
    }
  }

  /** A formula that waits, and those that it waits for. */
  private waitingFrom(cell: SpillCell): SpillCell[] {
    return this.waiting.slice(this.waiting.indexOf(cell));
  }

  private cellAt(sheet: Worksheet, row: number, col: number): SpillCell | undefined {
    return this.spills.get(sheet)?.byPlace.get(placeOf(sheet, row, col));
  }

  private settle(cell: SpillCell): boolean {
    if (cell.stale) {
      this.workOut(cell);
    }
    return cell.circular;
  }

  private workOut(cell: SpillCell): void {
    const { on, run, row } = cell;
    this.wait(cell);
    let grid: ArrayResult['grid'];
    try {
      grid = on.budget.result(run, () => this.book.evaluate(on.sheet, run, row));
    } finally {
      this.endWait();
    }
    cell.stale = false;
    this.work += grid && grid !== 'no room' ? grid.rows * grid.cols : 1;
    if (this.wentRound(cell, grid)) {
      this.cut.push(cellsOf(cell));
      grid = null;
    }
    if (!sameResult(cell.grid, grid)) {
      cell.grid = grid;
      this.place(cell);
    }
  }

  /** Whether working a formula out came back to it (which the methods called on the way have noted). */
  private wentRound(cell: SpillCell, grid: ArrayResult['grid']): boolean {
    cell.circular ||= cell.readBack && (grid !== null || cell.grid !== null);
    return cell.circular;
  }

  private place(cell: SpillCell): void {
    const { on } = cell;
    const placed = on.placed.place(cell);
    if (placed === 'taken') {
      on.contended = true;
    } else if (placed === 'filled') {
      this.changed.push(...on.readEmpty.takeIn(cellsOf(cell)).map((rect) => ({ sheet: on.sheet, ...rect })));
    }
  }

  /**
   * Where arrays compete for cells, place all of them anew in row-major
   * order: what they got so far depends on which was worked out first.
   */
  private arrange(): void {
    for (const one of this.spills.values()) {
      if (one.contended) {
        const anew = emptyPlacement(one.sheet);
        for (const cell of one.cells) {
          anew.place(cell);
        }
        this.work += anew.derived.size;
        this.changed.push(...differences(one.sheet, one.placed, anew));
        one.placed = anew;
      }
    }
  }

  /** The formulas that have to be worked out again, with what is known of them and between them forgotten. */
  private nextRound(): SpillCell[] {
    const { changed, cut } = this;
    this.changed = [];
    this.cut = [];
    const stale = new Set(this.reading(changed));
    for (const cell of this.reading(cut)) {
      // Taking a circular reference out of the way does not make it another formula.
      if (!cell.circular) {
        stale.add(cell);
      }
    }
    for (const cell of stale) {
      cell.stale = true;
      cell.circular = false;
      cell.readBack = false;
    }
    return this.allCells().filter((cell) => cell.stale);
  }

  /** The formulas that read one of `rects`, directly or through others, whose values are forgotten. */
  private reading(rects: readonly CellRect[]): SpillCell[] {
    if (rects.length === 0) {
      return [];
    }
    const { book } = this;
    const filled: CellRect[] = [];
    const filledBy = (rect: CellRect): CellRect[] => {
      const more = this.filledFrom(rect);
      filled.push(...more);
      return more;
    };
    const found = book.sheets.some((sheet) => sheet.formulas.hasStrays)
      ? null
      : formulaCellsReading(
          rects,
          book.sheets,
          (name) => book.sheetByName(name),
          READER_SEARCH_BUDGET,
          filledBy,
        );
    if (!found) {
      book.forget();
      return this.allCells();
    }
    book.forget([...rects, ...found, ...filled]);
    return found.flatMap((rect) => {
      this.work += rect.bottom - rect.top + 1;
      return this.cellsIn(rect);
    });
  }

  /** The cells that the formulas in one column of `rect` fill. */
  private filledFrom({ sheet, top, bottom, left }: CellRect): CellRect[] {
    const rects: CellRect[] = [];
    for (const anchor of this.spills.get(sheet)?.placed.anchors.values() ?? []) {
      if (anchor.col === left && anchor.row >= top && anchor.row <= bottom) {
        rects.push(anchorRect(sheet, anchor));
      }
    }
    return rects;
  }

  /** The formulas that can fill several cells in one column of `rect`. */
  private cellsIn({ sheet, top, bottom, left }: CellRect): SpillCell[] {
    const one = this.spills.get(sheet);
    const cells: SpillCell[] = [];
    for (const run of one ? sheet.formulas.runsBetween(left, top, bottom) : []) {
      for (
        let row = Math.max(run.start, top);
        run.template.canSpill && row <= Math.min(run.end, bottom);
        row++
      ) {
        const cell = one?.byPlace.get(placeOf(sheet, row, left));
        if (cell) {
          cells.push(cell);
        }
      }
    }
    return cells;
  }

  /** The formulas that still change are circular references, or have no room when that was too much work. */
  private giveUp(stale: readonly SpillCell[], noRoom: boolean): void {
    for (const cell of stale) {
      cell.grid = noRoom ? 'no room' : null;
      cell.circular = !noRoom;
      cell.on.contended = true;
    }
    this.arrange();
    this.book.forget();
  }

  private allCells(): SpillCell[] {
    return Array.from(this.spills.values()).flatMap(({ cells }) => cells);
  }
}

/**
 * Every formula cell that can give an array, in row-major order.
 *
 * `canSpill` rejects any formula that cannot possibly return an array
 * before it is evaluated. It is asked once per run of filled-down formulas
 * (see formula-runs.ts), so a worksheet of ordinary formulas costs one
 * cheap AST walk per distinct formula and no evaluation at all.
 */
function spillsOf(sheet: Worksheet): SheetSpills {
  const cells: SpillCell[] = [];
  const byPlace = new Map<number, SpillCell>();
  const one: SheetSpills = {
    sheet,
    cells,
    byPlace,
    placed: emptyPlacement(sheet),
    contended: false,
    readEmpty: new CellMarks(),
    budget: new SpillBudget(),
  };
  for (const runs of sheet.formulas.runs()) {
    for (const run of runs) {
      if (run.template.canSpill && run.template.parsed.ok) {
        for (let row = run.start; row <= run.end; row++) {
          const cell = {
            on: one,
            row,
            col: run.col,
            run,
            grid: null,
            stale: true,
            waits: false,
            circular: false,
            readBack: false,
          };
          cells.push(cell);
          byPlace.set(placeOf(sheet, row, run.col), cell);
        }
      }
    }
  }
  cells.sort((a, b) => a.row - b.row || a.col - b.col);
  return one;
}

const placeOf = (sheet: Worksheet, row: number, col: number): number => row * sheet.columnCount + col;

function emptyPlacement(sheet: Worksheet): SpillPlacement {
  const merges = mergeIndex(sheet.merges);
  return new SpillPlacement({
    rowCount: sheet.rowCount,
    columnCount: sheet.columnCount,
    getValue: (r, c) => sheet.getValue(r, c),
    isCovered: (r, c) => merges.covers(r, c),
  });
}

/** The cell of a formula and those it fills. */
function cellsOf({ on: { sheet, placed }, row, col }: SpillCell): CellRect {
  const anchor = placed.anchors.get(cellKey(row, col));
  return anchorRect(sheet, anchor ?? { row, col, bottom: row, right: col });
}

function anchorRect(sheet: Worksheet, { row, col, bottom, right }: Omit<SpillAnchor, 'grid'>): CellRect {
  return { sheet, top: row, bottom, left: col, right };
}

/** The cells whose value differs between two placements. */
function differences(sheet: Worksheet, before: SpillMap, after: SpillMap): CellRect[] {
  const rects: CellRect[] = [];
  for (const [one, other] of [
    [before, after],
    [after, before],
  ]) {
    for (const [key, anchor] of one.anchors) {
      if (other.anchors.get(key)?.grid !== anchor.grid) {
        rects.push(anchorRect(sheet, anchor));
      }
    }
    for (const key of one.blocked) {
      if (!other.blocked.has(key)) {
        const [row, col] = key.split(',').map(Number);
        rects.push({ sheet, top: row, bottom: row, left: col, right: col });
      }
    }
  }
  return rects;
}

function sameResult(a: ArrayResult['grid'], b: ArrayResult['grid']): boolean {
  if (a === b || a === null || b === null || a === 'no room' || b === 'no room') {
    return a === b;
  }
  return (
    a.rows === b.rows &&
    a.cols === b.cols &&
    a.cells.every((row, r) => row.every((value, c) => sameValue(value, b.cells[r][c])))
  );
}

/** Whether two values are the same one, or are equal, lead to the same place and stand for the same picture. */
function sameValue(a: FormulaValue, b: FormulaValue): boolean {
  return (
    a === b ||
    (a.type === b.type &&
      (a.type === 'error'
        ? a.code === (b as { code: string }).code
        : a.type === 'empty' || a.value === (b as { value: unknown }).value) &&
      valueTarget(a) === valueTarget(b) &&
      valuePicture(a) === valuePicture(b))
  );
}
