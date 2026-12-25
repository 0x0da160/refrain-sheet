// SPDX-License-Identifier: MIT
/**
 * What scans found out about a column and may use again while none of its
 * rows changes (see `ColumnData.notes`). The first row a scan started at tells
 * apart what is said of two ranges that start at different ones.
 */
import { RowGroups } from './row-groups';
import type { RunningTally } from './tally';
import { type ColumnData, KIND_NUMBER } from './value';

export class ColumnNotes {
  /** The rows that satisfy a criterion, one bit each, by the range and the criterion (see `columnar.ts`). */
  readonly masks = new Map<string, Uint32Array>();
  readonly tallies = new Map<number, RunningTally>();
  private readonly groups = new Map<number, RowGroups>();
  /** The numbers of some rows in order, or how often they were asked for before that. */
  private readonly ordered = new Map<string, Float64Array | number>();

  /** The rows from `start` on by what they hold. */
  groupsFrom(start: number): RowGroups {
    let groups = this.groups.get(start);
    if (!groups) {
      if (this.groups.size >= MOST_STARTS) {
        this.groups.clear();
      }
      groups = new RowGroups();
      this.groups.set(start, groups);
    }
    return groups;
  }

  /**
   * The numbers in the rows of `column` from the smallest to the largest;
   * null the first times, when going through the rows is less work.
   */
  numbersInOrder({ kinds, nums, offset, length }: ColumnData): Float64Array | null {
    const key = `${offset} ${length}`;
    const known = this.ordered.get(key) ?? 0;
    if (typeof known !== 'number') {
      return known;
    }
    if (this.ordered.size >= MOST_ORDERED) {
      this.ordered.clear();
    }
    if (known < ASKED_BEFORE_ORDER) {
      this.ordered.set(key, known + 1);
      return null;
    }
    const numbers = nums
      .slice(offset, offset + length)
      .filter((_n, row) => kinds[offset + row] === KIND_NUMBER);
    this.ordered.set(key, numbers.sort());
    return numbers;
  }
}

/** Starting rows that the rows of one column are kept in groups for. */
const MOST_STARTS = 8;
/** Parts of one column whose numbers are kept in order, and how often one is asked for before that. */
const MOST_ORDERED = 32;
const ASKED_BEFORE_ORDER = 16;
