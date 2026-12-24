// SPDX-License-Identifier: MIT
/**
 * The columns or the rows of a worksheet as lengths along one line, for
 * placing drawings by pixels. Most have the usual size and a few their own,
 * so an edge is worked out from those few instead of added up cell by cell:
 * a drawing can span a million rows, and a file can hold thousands of them.
 */

/** Pixels two edges may differ by from rounding alone. */
const EDGE_SLACK = 1e-6;

export class Axis {
  /** The cells with a size of their own, in order. */
  private readonly indexes: readonly number[];
  /** How much the first `n` of {@link indexes} are larger than usual, all together. */
  private readonly extra: readonly number[];
  private readonly usual: number;

  /** `own` holds the sizes that differ from `usual`; `last` is the last cell's index. */
  constructor(
    usual: number,
    private readonly own: ReadonlyMap<number, number>,
    private readonly last: number,
  ) {
    this.usual = Math.max(0, usual);
    this.indexes = [...own.keys()].sort((a, b) => a - b);
    const extra = [0];
    for (const index of this.indexes) {
      extra.push(extra[extra.length - 1] + own.get(index)! - this.usual);
    }
    this.extra = extra;
  }

  size(index: number): number {
    return this.own.get(index) ?? this.usual;
  }

  /** Where cell `index` starts. */
  start(index: number): number {
    const before = lowest(0, this.indexes.length, (i) => this.indexes[i] >= index);
    return index * this.usual + this.extra[before];
  }

  /** The cell `px` is in, and how far into it. */
  at(px: number): { index: number; offset: number } {
    const index = lowest(0, this.last, (i) => this.start(i + 1) > px + EDGE_SLACK);
    return { index, offset: Math.max(0, px - this.start(index)) };
  }

  /** The cell something ending at `px` ends in: an end right on an edge is still in the cell before it. */
  endingAt(px: number): number {
    return lowest(0, this.last, (i) => this.start(i + 1) >= px - EDGE_SLACK);
  }
}

/** The lowest whole number from `from` for which `holds`, or `to` when none below it does (it must hold from there on). */
function lowest(from: number, to: number, holds: (n: number) => boolean): number {
  let [low, high] = [from, to];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (holds(middle)) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}
