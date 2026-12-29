// SPDX-License-Identifier: MIT
/**
 * The rows of a column by what they hold, for criteria that ask for one value.
 * `=COUNTIF(B:B,B2)` filled down asks for as many values as there are rows,
 * and going through the column for each takes the square of that.
 *
 * A row is found under the number it equals and under the text it equals,
 * exactly as `matchesCriterion` compares them: a text that reads as a number
 * is under both, and texts are the same whatever their case.
 */
import type { ColumnNotes } from './column-notes';
import type { Criterion } from './criteria';
import { decimal } from './functions/helpers';
import { numberFromText } from './text-number';
import {
  type ColumnData,
  ERROR_CODES,
  errorValue,
  foldCase,
  type FormulaValue,
  KIND_ERROR,
  KIND_NUMBER,
  KIND_STRING,
} from './value';

/** What going through some rows of a column gives. */
export class RowTally {
  /** How many rows there were. */
  hits = 0;
  /** The sum of their numbers, and how many of them held one. */
  total = 0;
  numbers = 0;
  /** The lowest and the highest of them. */
  low = Infinity;
  high = -Infinity;
  /** The first error among them, after which no row was looked at. */
  error: FormulaValue | null = null;
  /** The last row looked at, or -1. */
  last = -1;

  /** Take a row, with what it holds in `values`. */
  add(row: number, values: ColumnData | null): void {
    this.last = row;
    this.hits += 1;
    if (!values) {
      return;
    }
    const at = values.offset + row;
    if (values.kinds[at] === KIND_NUMBER) {
      const value = values.nums[at];
      this.total += value;
      this.numbers += 1;
      this.low = value < this.low ? value : this.low;
      this.high = value > this.high ? value : this.high;
    } else if (values.kinds[at] === KIND_ERROR) {
      this.error = errorValue(ERROR_CODES[values.ids[at]]);
    }
  }
}

/** Tallies of one group, to go on with when more rows are asked for: by the column of the values and where it starts. */
class KeptTallies {
  private readonly counts = new Map<number, RowTally>();
  private readonly sums = new WeakMap<ColumnNotes, Map<number, RowTally>>();

  /** The tally kept for `values`, or a new one if that one is past the first `length` rows already. */
  for(values: ColumnData | null, length: number): RowTally {
    if (values && !values.notes) {
      return new RowTally();
    }
    let tallies = values?.notes ? this.sums.get(values.notes) : this.counts;
    if (!tallies) {
      tallies = new Map();
      this.sums.set(values!.notes!, tallies);
    }
    const start = values?.offset ?? 0;
    let tally = tallies.get(start);
    if (!tally || tally.last >= length) {
      tally = new RowTally();
      tallies.set(start, tally);
    }
    return tally;
  }
}

/** The rows under one value: a chain from the first on. */
export class RowGroup {
  constructor(
    /** How many there are, any after the end of the range asked for included. */
    readonly count: number,
    private readonly first: number,
    /** By row, the next one of its group, or 0 after the last: no row comes before the first. */
    private readonly next: Int32Array,
    private readonly kept: KeptTallies | null,
  ) {}

  /**
   * Tally `values` in the rows before `length`. `=SUMIF(B$2:B2,B2,C$2:C2)`
   * filled down asks for a few more rows in every row, and goes on from the
   * last one.
   */
  tally(length: number, values: ColumnData | null): RowTally {
    return this.goOn(this.kept?.for(values, length) ?? new RowTally(), length, values, null);
  }

  /** Tally `values` in those of the rows before `length` that satisfy `test`. */
  tallyWhere(length: number, values: ColumnData | null, test: (row: number) => boolean): RowTally {
    return this.goOn(new RowTally(), length, values, test);
  }

  /** Mark the rows before the end of `marks` with `mark`. */
  markIn(marks: Float64Array, mark: number): void {
    const { next } = this;
    for (let row = this.first; row < marks.length; row = next[row] || Infinity) {
      marks[row] = mark;
    }
  }

  private goOn(
    tally: RowTally,
    length: number,
    values: ColumnData | null,
    test: ((row: number) => boolean) | null,
  ): RowTally {
    const { next } = this;
    let row = tally.last < 0 ? this.first : next[tally.last] || length;
    while (row < length && !tally.error) {
      if (!test || test(row)) {
        tally.add(row, values);
      }
      row = next[row] || length;
    }
    return tally;
  }
}

/** Groups with at least this many rows keep their tallies. */
const MANY_ROWS = 32;

/** Rows in groups by a key, each group a chain from its first row to its last. */
class Chains<Key> {
  private readonly groups = new Map<Key, number>();
  private readonly first: number[] = [];
  private readonly last: number[] = [];
  private readonly counts: number[] = [];
  private readonly kept = new Map<number, KeptTallies>();
  private next = new Int32Array(1024);

  /** The number of the group with this key. */
  groupOf(key: Key): number {
    let group = this.groups.get(key);
    if (group === undefined) {
      group = this.first.length;
      this.groups.set(key, group);
      this.first.push(0);
      this.last.push(0);
      this.counts.push(0);
    }
    return group;
  }

  /** Put `row`, which comes after all others so far, in a group. */
  add(group: number, row: number): void {
    if (row >= this.next.length) {
      const longer = new Int32Array(Math.max(row + 1, this.next.length * 2));
      longer.set(this.next);
      this.next = longer;
    }
    if (this.counts[group] === 0) {
      this.first[group] = row;
    } else {
      this.next[this.last[group]] = row;
    }
    this.last[group] = row;
    this.counts[group] += 1;
  }

  find(key: Key): RowGroup {
    const group = this.groups.get(key) ?? -1;
    const count = this.counts[group] ?? 0;
    if (count === 0) {
      return new RowGroup(0, Infinity, this.next, null);
    }
    let kept: KeptTallies | null = null;
    if (count >= MANY_ROWS) {
      kept = this.kept.get(group) ?? new KeptTallies();
      this.kept.set(group, kept);
    }
    return new RowGroup(count, this.first[group], this.next, kept);
  }
}

/**
 * Criteria asked of a column before its rows are put in groups, which takes
 * about as long as going through them this many times. It takes less where
 * the texts of the rows have to be compared.
 */
const NUMBERS_ASKED_BEFORE = 32;
const TEXTS_ASKED_BEFORE = 8;

/**
 * What stands for all numbers that are the same as `value` to 15 digits. Most
 * numbers are short ones, which are that themselves and quickly told.
 */
function toDigits(value: number): number {
  if (Number.isSafeInteger(value)) {
    return value;
  }
  const moved = value * 1e6;
  return Math.abs(moved) < 1e15 && Math.round(moved) / 1e6 === value ? value : decimal(value);
}

export class RowGroups {
  private readonly numbers = new Chains<number>();
  private readonly texts = new Chains<string>();
  /** By the index of a text: the group of the text, and of the number it reads as or -1. */
  private readonly groupsOfText: Array<readonly [number, number] | undefined> = [];
  /** The rows that hold an error, in order. */
  readonly errors: number[] = [];
  private known = 0;
  private asked = 0;

  /**
   * The rows of `column`, which always starts at the same one, that satisfy
   * `criterion`; null for one that does not ask for a number or a text, and
   * while so few were asked for that going through the rows is less work.
   */
  find(column: ColumnData, { op, kind, number, folded }: Criterion): RowGroup | null {
    if (op !== '=' || (kind !== 'number' && kind !== 'text')) {
      return null;
    }
    if (kind === 'text') {
      return this.withText(column, folded);
    }
    return this.isWorthwhile(column, NUMBERS_ASKED_BEFORE) ? this.numbers.find(toDigits(number)) : null;
  }

  /** The rows that hold a text, given in one case ({@link foldCase}), or null likewise. */
  withText(column: ColumnData, folded: string): RowGroup | null {
    return this.isWorthwhile(column, TEXTS_ASKED_BEFORE) ? this.texts.find(folded) : null;
  }

  /** Whether the column was asked about often enough; its rows are in groups then. */
  private isWorthwhile(column: ColumnData, askedBefore: number): boolean {
    if (this.asked < askedBefore) {
      this.asked += 1;
      return false;
    }
    this.take(column);
    return true;
  }

  private take({ kinds, nums, ids, strings, offset, length }: ColumnData): void {
    for (let row = this.known; row < length; row++) {
      const at = offset + row;
      if (kinds[at] === KIND_NUMBER) {
        this.numbers.add(this.numbers.groupOf(toDigits(nums[at])), row);
      } else if (kinds[at] === KIND_STRING) {
        const [text, number] = (this.groupsOfText[ids[at]] ??= this.groupsFor(strings[ids[at]]));
        this.texts.add(text, row);
        if (number >= 0) {
          this.numbers.add(number, row);
        }
      } else if (kinds[at] === KIND_ERROR) {
        this.errors.push(row);
      }
    }
    this.known = Math.max(this.known, length);
  }

  private groupsFor(text: string): readonly [number, number] {
    const number = numberFromText(text);
    return [
      this.texts.groupOf(foldCase(text)),
      number === null ? -1 : this.numbers.groupOf(toDigits(number)),
    ];
  }
}
