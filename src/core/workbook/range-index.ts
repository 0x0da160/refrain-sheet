// SPDX-License-Identifier: MIT
/**
 * A worksheet's list of blocks of cells that never overlap (its merged cells,
 * its links): which block a cell is in, and the parts the lists are made with.
 */
import type { CellRange } from '../clipboard';

export type CellBlock = Readonly<CellRange>;

export const sameRange = (a: CellRange, b: CellRange): boolean =>
  a.top === b.top && a.left === b.left && a.bottom === b.bottom && a.right === b.right;

export const overlap = (a: CellRange, b: CellRange): boolean =>
  a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right;

/** Whether all of `block` is in `range`. */
export const within = (block: CellRange, range: CellRange): boolean =>
  block.top >= range.top &&
  block.bottom <= range.bottom &&
  block.left >= range.left &&
  block.right <= range.right;

/** Top to bottom, then left to right. */
export const byPlace = (a: CellRange, b: CellRange): number =>
  a.top - b.top || a.left - b.left || a.bottom - b.bottom || a.right - b.right;

/** Rows and columns of one tile: every block is filed under the tiles it reaches into. */
const TILE_ROWS = 64;
const TILE_COLS = 16;
/** More columns than any worksheet has tiles, so a tile's number is its own. */
const TILE_STRIDE = 1 << 16;

/** Blocks set aside by the row or column at which they are to be looked at again. */
class Waiting<T> {
  private readonly at = new Map<number, T[]>();

  add(place: number, block: T): void {
    const blocks = this.at.get(place);
    if (blocks) {
      blocks.push(block);
    } else {
      this.at.set(place, [block]);
    }
  }

  /** Put the blocks that wait at `place` at the end of `queue`. */
  release(place: number, queue: T[]): void {
    for (const block of this.at.get(place) ?? []) {
      queue.push(block);
    }
  }
}

/** Blocks that do not overlap, found by the cells they cover. */
export class RangeIndex<T extends CellBlock> {
  private tiles: Map<number, T[]> | null = null;

  constructor(readonly ranges: readonly T[]) {}

  /** The block the cell is in, or null. */
  at(row: number, col: number): T | null {
    if (this.ranges.length === 0) {
      return null;
    }
    this.tiles ??= this.build();
    const tile = this.tiles.get(Math.floor(row / TILE_ROWS) * TILE_STRIDE + Math.floor(col / TILE_COLS));
    return tile?.find((r) => row >= r.top && row <= r.bottom && col >= r.left && col <= r.right) ?? null;
  }

  /** Whether the cell is in a block but is not its first one. */
  covers(row: number, col: number): boolean {
    const block = this.at(row, col);
    return block !== null && (block.top !== row || block.left !== col);
  }

  /** The blocks with a cell in `range`. */
  touching(range: CellRange): readonly T[] {
    return this.ranges.length === 0 ? this.ranges : this.ranges.filter((block) => overlap(block, range));
  }

  /**
   * `range` grown until it holds every block it reaches into. A block that is
   * still outside waits at the row or column the growing range has to reach
   * first, so each is looked at a few times however long the chain of blocks.
   */
  expand(range: CellRange): CellRange {
    if (this.touching(range).every((block) => within(block, range))) {
      return range;
    }
    let { top, left, bottom, right } = range;
    const [above, below, before, after] = [0, 1, 2, 3].map(() => new Waiting<T>());
    const blocks = [...this.ranges];
    for (const block of blocks) {
      if (block.bottom < top) {
        above.add(block.bottom, block);
      } else if (block.top > bottom) {
        below.add(block.top, block);
      } else if (block.right < left) {
        before.add(block.right, block);
      } else if (block.left > right) {
        after.add(block.left, block);
      } else {
        while (top > block.top) above.release(--top, blocks);
        while (bottom < block.bottom) below.release(++bottom, blocks);
        while (left > block.left) before.release(--left, blocks);
        while (right < block.right) after.release(++right, blocks);
      }
    }
    return { top, left, bottom, right };
  }

  /** The block that is exactly `range`, or null. */
  exactly(range: CellRange): T | null {
    const block = this.at(range.top, range.left);
    return block && sameRange(block, range) ? block : null;
  }

  private build(): Map<number, T[]> {
    const tiles = new Map<number, T[]>();
    for (const block of this.ranges) {
      const lastRow = Math.floor(block.bottom / TILE_ROWS);
      const lastCol = Math.floor(block.right / TILE_COLS);
      for (let r = Math.floor(block.top / TILE_ROWS); r <= lastRow; r++) {
        for (let c = Math.floor(block.left / TILE_COLS); c <= lastCol; c++) {
          const key = r * TILE_STRIDE + c;
          const tile = tiles.get(key);
          if (tile) {
            tile.push(block);
          } else {
            tiles.set(key, [block]);
          }
        }
      }
    }
    return tiles;
  }
}

/** What gives the index of a list, made once for each list (a change replaces the list). */
export function rangeIndexes<T extends CellBlock>(): (ranges: readonly T[]) => RangeIndex<T> {
  const none = new RangeIndex<T>([]);
  const indexes = new WeakMap<readonly T[], RangeIndex<T>>();
  return (ranges) => {
    if (ranges.length === 0) {
      return none;
    }
    let index = indexes.get(ranges);
    if (!index) {
      index = new RangeIndex(ranges);
      indexes.set(ranges, index);
    }
    return index;
  };
}

/** `blocks`, in order of their first rows, without the ones that overlap an earlier one. */
export function withoutOverlaps<T extends CellBlock>(blocks: readonly T[]): T[] {
  /** The last block taken over each stretch of columns, from left to right: no two share a column. */
  const open: T[] = [];
  return blocks.filter((block) => {
    // The first stretch that does not end before this block starts.
    let from = 0;
    let to = open.length;
    while (from < to) {
      const mid = (from + to) >> 1;
      if (open[mid].right < block.left) {
        from = mid + 1;
      } else {
        to = mid;
      }
    }
    // The ones it shares columns with have to end above it.
    let until = from;
    while (until < open.length && open[until].left <= block.right) {
      if (open[until].bottom >= block.top) {
        open.splice(from, until - from);
        return false;
      }
      until++;
    }
    open.splice(from, until - from, block);
    return true;
  });
}
