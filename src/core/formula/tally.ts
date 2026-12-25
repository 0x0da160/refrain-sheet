// SPDX-License-Identifier: MIT
/**
 * What `SUM`, `AVERAGE`, `MIN`, `MAX`, `COUNT` and `COUNTA` know of a range,
 * found in one pass and kept, so that a formula filled down a table does not
 * read the whole of it again in every row.
 *
 * Numbers are added one at a time from the first to the last, so a sum has
 * the same last bit however it was come by.
 */
import { columnOf } from './column-grid';
import {
  type ColumnData,
  ERROR_CODES,
  errorValue,
  type FormulaValue,
  KIND_EMPTY,
  KIND_ERROR,
  KIND_NUMBER,
  KIND_STRING,
  type ValueGrid,
} from './value';

export class Tally {
  sum = 0;
  /** How many numbers there are, and the lowest and highest of them. */
  count = 0;
  low = Infinity;
  high = -Infinity;
  /** How many cells hold anything, an error included, and how many of them a text without a character. */
  filled = 0;
  emptyTexts = 0;
  /** The first error. */
  error: FormulaValue | null = null;

  copy(): Tally {
    return Object.assign(new Tally(), this);
  }

  /** Take in what `other` has. */
  join(other: Tally): void {
    this.sum += other.sum;
    this.count += other.count;
    this.low = other.low < this.low ? other.low : this.low;
    this.high = other.high > this.high ? other.high : this.high;
    this.filled += other.filled;
    this.emptyTexts += other.emptyTexts;
    this.error ??= other.error;
  }

  add(value: FormulaValue): void {
    this.filled += value.type === 'empty' ? 0 : 1;
    if (value.type === 'number') {
      this.addNumber(value.value);
    } else if (value.type === 'error') {
      this.error ??= value;
    } else if (value.type === 'string' && value.value === '') {
      this.emptyTexts += 1;
    }
  }

  addNumber(value: number): void {
    this.sum += value;
    this.count += 1;
    this.low = value < this.low ? value : this.low;
    this.high = value > this.high ? value : this.high;
  }

  /** Go on with the rows `from` to before `to` of a column. */
  addRows({ kinds, nums, ids, strings, offset }: ColumnData, from: number, to: number): void {
    let { sum, count, low, high, filled } = this;
    for (let at = offset + from; at < offset + to; at++) {
      const kind = kinds[at];
      if (kind === KIND_NUMBER) {
        const value = nums[at];
        sum += value;
        count += 1;
        if (value < low) low = value;
        if (value > high) high = value;
      } else if (kind === KIND_EMPTY) {
        continue;
      } else if (kind === KIND_ERROR) {
        this.error ??= errorValue(ERROR_CODES[ids[at]]);
      } else if (kind === KIND_STRING && strings[ids[at]] === '') {
        this.emptyTexts += 1;
      }
      filled += 1;
    }
    Object.assign(this, { sum, count, low, high, filled });
  }
}

/** The rows after which a {@link RunningTally} keeps what it has. */
const STEP = 256;

/**
 * The tally of a column from one row down to any other. `=SUM(B$2:B2)` filled
 * down reads every row once, and not once for each row below it.
 */
export class RunningTally {
  /** The tally of the first 0, 1, 2, … times {@link STEP} rows. */
  private readonly steps: Tally[] = [new Tally()];

  /** Of the first `length` rows of `column`, which always starts at the same one. */
  to(column: ColumnData, length: number): Tally {
    const whole = Math.floor(length / STEP);
    for (let step = this.steps.length; step <= whole; step++) {
      const next = this.steps[step - 1].copy();
      next.addRows(column, (step - 1) * STEP, step * STEP);
      this.steps.push(next);
    }
    const tally = this.steps[whole].copy();
    tally.addRows(column, whole * STEP, length);
    return tally;
  }
}

/** Starting rows one column keeps running tallies of. */
const MOST_STARTS = 64;

function tallyOfColumn(column: ColumnData): Tally {
  if (!column.notes || column.length < STEP) {
    const tally = new Tally();
    tally.addRows(column, 0, column.length);
    return tally;
  }
  const { tallies } = column.notes;
  let running = tallies.get(column.offset);
  if (!running) {
    if (tallies.size >= MOST_STARTS) {
      tallies.clear();
    }
    running = new RunningTally();
    tallies.set(column.offset, running);
  }
  return running.to(column, column.length);
}

/** The tallies of large ranges read cell by cell; a range is another grid once one of its cells changed. */
const kept = new WeakMap<ValueGrid, Tally>();

function tallyOfCells(grid: ValueGrid): Tally {
  let tally = kept.get(grid);
  if (!tally) {
    tally = new Tally();
    addEach(tally, grid);
    kept.set(grid, tally);
  }
  return tally;
}

function addEach(tally: Tally, { cells }: ValueGrid): void {
  for (const row of cells) {
    for (const value of row) {
      tally.add(value);
    }
  }
}

/** Go on in `tally` with the cells of a range or an array, row by row. */
export function addCells(tally: Tally, grid: ValueGrid): void {
  const column = columnOf(grid);
  // From 0 on the sum comes out as it does by itself; from any other number its last bit may not.
  if (tally.sum !== 0) {
    if (column) {
      tally.addRows(column, 0, column.length);
    } else {
      addEach(tally, grid);
    }
  } else if (column) {
    tally.join(tallyOfColumn(column));
  } else if (grid.rows * grid.cols >= STEP) {
    tally.join(tallyOfCells(grid));
  } else {
    addEach(tally, grid);
  }
}

/** The tally of a range or an array. */
export function tallyOf(grid: ValueGrid): Tally {
  const tally = new Tally();
  addCells(tally, grid);
  return tally;
}
