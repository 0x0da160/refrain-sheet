// SPDX-License-Identifier: MIT
/** What a rule needs to know of all its cells together: their numbers in order, and which values repeat. */
import { equalityKey, type FormulaValue } from '../../formula/value';

/** The numbers of the cells of a rule. */
export class RuleNumbers {
  private known: { mean: number; deviation: number } | null = null;

  /** `sorted` has the lowest number first. */
  constructor(private readonly sorted: Float64Array) {}

  static of(values: readonly number[]): RuleNumbers {
    return new RuleNumbers(Float64Array.from(values).sort());
  }

  get count(): number {
    return this.sorted.length;
  }

  get lowest(): number {
    return this.sorted[0];
  }

  get highest(): number {
    return this.sorted[this.sorted.length - 1];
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

  /** The average, and the standard deviation of the numbers as a sample. */
  get spread(): { mean: number; deviation: number } {
    if (!this.known) {
      const { sorted, count } = this;
      const mean = sorted.reduce((sum, value) => sum + value, 0) / count;
      const squares = sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0);
      this.known = { mean, deviation: count > 1 ? Math.sqrt(squares / (count - 1)) : 0 };
    }
    return this.known;
  }
}

/** What tells a value from others when looking for ones that repeat; null for one that never does: a blank, an error. */
export const repeatKey = (value: FormulaValue): string | null =>
  value.type === 'empty' || (value.type === 'string' && value.value === '') ? null : equalityKey(value);

/** The keys among `keys` that are there more than once. */
export function repeatedKeys(keys: Iterable<string | null>): ReadonlySet<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const key of keys) {
    if (key !== null) {
      (seen.has(key) ? repeated : seen).add(key);
    }
  }
  return repeated;
}
