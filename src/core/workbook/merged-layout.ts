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
 * left to right; either may leave some out. A block that is only partly among
 * them is as large as that part.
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
  const [rowPlaces, colPlaces] = [rows, cols].map(
    (lines) => new Map(lines.map((line, place) => [line, place])),
  );
  const area = {
    top: rows.reduce((a, b) => Math.min(a, b)),
    left: cols[0],
    bottom: rows.reduce((a, b) => Math.max(a, b)),
    right: cols[cols.length - 1],
  };
  for (const block of merges.touching(area)) {
    const down = placesAmong(rowPlaces, Math.max(block.top, area.top), Math.min(block.bottom, area.bottom));
    const across = placesAmong(colPlaces, Math.max(block.left, area.left), Math.min(block.right, area.right));
    if (down.length === 0 || across.length === 0) {
      continue;
    }
    for (const place of down) {
      for (const col of across) {
        joined.set(place * cols.length + col, null);
      }
    }
    joined.set(down[0] * cols.length + across[0], { block, rowSpan: down.length, colSpan: across.length });
  }
  return joined;
}

/** The places of the lines `from` to `to` that have one, in order. */
function placesAmong(places: ReadonlyMap<number, number>, from: number, to: number): number[] {
  const found: number[] = [];
  for (let line = from; line <= to; line++) {
    const place = places.get(line);
    if (place !== undefined) found.push(place);
  }
  return found;
}
