// SPDX-License-Identifier: MIT
/** Where merged cells fall among the rows and columns a print or a picture of a worksheet has. */
import type { MergedRange, MergeIndex } from './merged-cells';

/** A cell that stands for several places: `rowSpan` × `colSpan` of them, from its own to the right and down. */
export interface JoinedCell {
  readonly block: MergedRange;
  readonly rowSpan: number;
  readonly colSpan: number;
}

/**
 * The places of `rows` × `cols` that are not a cell of their own, by
 * `row place * cols.length + column place`: the first place of each block, or
 * null for one that the block's first place takes in. `rows` holds the
 * worksheet's rows in the order they are drawn, and `cols` its columns from
 * left to right. A block that is only partly among them is as large as that part.
 */
export function joinedCells(
  merges: MergeIndex,
  rows: readonly number[],
  cols: readonly number[],
): Map<number, JoinedCell | null> {
  const joined = new Map<number, JoinedCell | null>();
  if (merges.ranges.length === 0 || rows.length === 0 || cols.length === 0) {
    return joined;
  }
  const placeOf = new Map(rows.map((row, place) => [row, place]));
  const [left, right] = [cols[0], cols[cols.length - 1]];
  const area = {
    top: rows.reduce((a, b) => Math.min(a, b)),
    left,
    bottom: rows.reduce((a, b) => Math.max(a, b)),
    right,
  };
  for (const block of merges.touching(area)) {
    const places: number[] = [];
    for (let row = Math.max(block.top, area.top); row <= Math.min(block.bottom, area.bottom); row++) {
      const place = placeOf.get(row);
      if (place !== undefined) places.push(place);
    }
    const from = Math.max(block.left, left) - left;
    const colSpan = Math.min(block.right, right) - left - from + 1;
    for (const place of places) {
      for (let col = from; col < from + colSpan; col++) {
        joined.set(place * cols.length + col, null);
      }
    }
    if (places.length > 0) {
      joined.set(places[0] * cols.length + from, { block, rowSpan: places.length, colSpan });
    }
  }
  return joined;
}
