// SPDX-License-Identifier: MIT
/**
 * What was worked out from the cells of a range alone, kept with the range:
 * `=(A2-AVERAGE(A:A))/STDEV(A:A)` filled down asks for the same deviation in
 * every row, and `SUMPRODUCT((MONTH(A:A)=D2)*B:B)` for the same months.
 *
 * A range is another grid once one of its cells may have changed, or when it
 * was read while one of them was still being worked out (see
 * `range-grid.ts`), so nothing here has to be taken back.
 */
import type { ValueGrid } from './value';

/** Ranges with fewer cells are gone through again: that takes less than keeping what was found. */
const MIN_CELLS = 64;
/** Different results kept for one range. */
const MOST_RESULTS = 8;

export class KeptResults<Result> {
  private readonly byRange = new WeakMap<ValueGrid, Map<string, Result>>();

  /** What `work` makes of the cells of `range`, which `key` tells apart from other results of them. */
  of(range: ValueGrid, key: string, work: () => Result): Result {
    if (range.rows * range.cols < MIN_CELLS) {
      return work();
    }
    const known = this.byRange.get(range);
    const kept = known?.get(key);
    if (kept !== undefined) {
      return kept;
    }
    const result = work();
    const results = known && known.size < MOST_RESULTS ? known : new Map<string, Result>();
    results.set(key, result);
    this.byRange.set(range, results);
    return result;
  }
}
