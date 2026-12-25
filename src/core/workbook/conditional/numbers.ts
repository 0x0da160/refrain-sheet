// SPDX-License-Identifier: MIT
/** What a rule needs to know of all its cells together: their numbers in order, and which values repeat. */
import { countBelow } from '../../formula/in-order';
import {
  type ColumnData,
  foldCase,
  type FormulaValue,
  KIND_BOOLEAN,
  KIND_NUMBER,
  KIND_STRING,
} from '../../formula/value';

/** The numbers of the cells of a rule. */
export class RuleNumbers {
  private known: { mean: number; deviation: number } | null = null;
  private ends: readonly [number, number] | null = null;
  private inOrder: Float64Array | null = null;

  constructor(private readonly numbers: Float64Array) {}

  get count(): number {
    return this.numbers.length;
  }

  get lowest(): number {
    return this.lowestAndHighest[0];
  }

  get highest(): number {
    return this.lowestAndHighest[1];
  }

  private get lowestAndHighest(): readonly [number, number] {
    if (!this.ends) {
      let [low, high] = [this.numbers[0], this.numbers[0]];
      for (const n of this.numbers) {
        if (n < low) low = n;
        if (n > high) high = n;
      }
      this.ends = [low, high];
    }
    return this.ends;
  }

  /** The numbers from the lowest to the highest. */
  private get sorted(): Float64Array {
    this.inOrder ??= this.numbers.slice().sort();
    return this.inOrder;
  }

  /** The number that `percent` percent of the way from the lowest to the highest comes to. */
  atPercent(percent: number): number {
    return this.lowest + ((this.highest - this.lowest) * percent) / 100;
  }

  /** The number that `percent` percent of the numbers are below, as `PERCENTILE.INC` has it; NaN outside 0 to 100. */
  percentile(percent: number): number {
    if (percent < 0 || percent > 100) {
      return NaN;
    }
    const place = (percent / 100) * (this.count - 1);
    const below = Math.floor(place);
    const low = this.sorted[below];
    return below === place ? low : low + (this.sorted[below + 1] - low) * (place - below);
  }

  /** The number at place `n` (from 1) from the top or the bottom, or the last one there is. */
  ranked(n: number, from: 'top' | 'bottom'): number {
    const at = Math.min(n, this.count) - 1;
    return this.sorted[from === 'bottom' ? at : this.count - 1 - at];
  }

  /** Whether `n` is there more than once. */
  repeats(n: number): boolean {
    const at = countBelow(this.sorted, n, false);
    return this.sorted[at] === n && this.sorted[at + 1] === n;
  }

  /** The average, and the standard deviation of the numbers as a sample. */
  get spread(): { mean: number; deviation: number } {
    if (!this.known) {
      const { numbers, count } = this;
      let sum = 0;
      for (const n of numbers) sum += n;
      const mean = sum / count;
      let squares = 0;
      for (const n of numbers) squares += (n - mean) ** 2;
      this.known = { mean, deviation: count > 1 ? Math.sqrt(squares / (count - 1)) : 0 };
    }
    return this.known;
  }
}

/** Whether a value can repeat, or stand alone: a blank and an error do neither. */
export const isRepeatable = (value: FormulaValue): boolean =>
  value.type !== 'empty' && value.type !== 'error' && !(value.type === 'string' && value.value === '');

/** What a rule has to know of all its cells, found out when it is first asked for. */
export class RuleFacts {
  private numbersKnown?: RuleNumbers;
  private textsKnown?: ReadonlySet<string>;
  private booleansKnown?: readonly [number, number];

  /** `columns` has the cells, each range of the rule column by column. */
  constructor(private readonly columns: readonly ColumnData[]) {}

  /** Whether this holds for `columns`, too: the same ones, and nothing in them has changed. */
  holdFor(columns: readonly ColumnData[]): boolean {
    return (
      columns.length === this.columns.length &&
      columns.every(({ notes }, i) => notes !== undefined && notes === this.columns[i].notes)
    );
  }

  get numbers(): RuleNumbers {
    this.numbersKnown ??= new RuleNumbers(numbersIn(this.columns));
    return this.numbersKnown;
  }

  /** Whether a value is in more than one cell. Texts are the same in upper and lower case. */
  repeats(value: FormulaValue): boolean {
    switch (value.type) {
      case 'number':
        return this.numbers.repeats(value.value);
      case 'string':
        this.textsKnown ??= repeatedTexts(this.columns);
        return this.textsKnown.has(foldCase(value.value));
      case 'boolean':
        this.booleansKnown ??= booleansIn(this.columns);
        return this.booleansKnown[value.value ? 1 : 0] > 1;
      default:
        return false;
    }
  }
}

function numbersIn(columns: readonly ColumnData[]): Float64Array {
  const found = new Float64Array(columns.reduce((sum, { length }) => sum + length, 0));
  let count = 0;
  for (const { kinds, nums, offset, length } of columns) {
    for (let row = offset; row < offset + length; row++) {
      if (kinds[row] === KIND_NUMBER) found[count++] = nums[row];
    }
  }
  return found.slice(0, count);
}

function booleansIn(columns: readonly ColumnData[]): [number, number] {
  const counts: [number, number] = [0, 0];
  for (const { kinds, nums, offset, length } of columns) {
    for (let row = offset; row < offset + length; row++) {
      if (kinds[row] === KIND_BOOLEAN) counts[nums[row]] += 1;
    }
  }
  return counts;
}

/** The texts that are in more than one cell, in lower case. */
function repeatedTexts(columns: readonly ColumnData[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { kinds, ids, strings, offset, length } of columns) {
    // Most columns say the same few texts again and again.
    const counts = new Int32Array(strings.length);
    for (let row = offset; row < offset + length; row++) {
      if (kinds[row] === KIND_STRING) counts[ids[row]] += 1;
    }
    for (let id = 0; id < counts.length; id++) {
      if (counts[id] > 0 && strings[id] !== '') {
        const text = foldCase(strings[id]);
        (counts[id] > 1 || seen.has(text) ? repeated : seen).add(text);
      }
    }
  }
  return repeated;
}
