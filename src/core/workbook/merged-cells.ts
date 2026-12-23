// SPDX-License-Identifier: MIT
/**
 * Merged cells: blocks of a grid worksheet that are shown as one cell. The
 * block's top-left cell holds what it shows; the cells it covers keep their
 * place, and their own look, but are not shown, so taking the merge apart
 * brings them back as they were.
 *
 * A worksheet's blocks never overlap and each has at least two cells. Kept in
 * the worksheet's optional `.rsf` key `mergedCells` as A1 text (`"A1:C1"`),
 * and moved with inserted, deleted and moved rows and columns.
 */
import type { CellRange } from '../clipboard';
import { sortDataTop, type SheetSort } from './sort';
import { movePrintArea, shiftPrintAreaForDelete, shiftPrintAreaForInsert } from './print-area';

export type MergedRange = Readonly<CellRange>;

/** Most merged blocks one worksheet may have. */
export const MAX_MERGED_RANGES = 200_000;

const NONE: readonly MergedRange[] = [];

const isBlock = ({ top, left, bottom, right }: CellRange): boolean => bottom > top || right > left;

const sameRange = (a: CellRange, b: CellRange): boolean =>
  a.top === b.top && a.left === b.left && a.bottom === b.bottom && a.right === b.right;

const overlap = (a: CellRange, b: CellRange): boolean =>
  a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right;

/** Whether all of `block` is in `range`. */
const within = (block: CellRange, range: CellRange): boolean =>
  block.top >= range.top &&
  block.bottom <= range.bottom &&
  block.left >= range.left &&
  block.right <= range.right;

/** Whether two lists, each in the order {@link tidyMerges} gives, hold the same blocks. */
export const mergesEqual = (a: readonly MergedRange[], b: readonly MergedRange[]): boolean =>
  a === b || (a.length === b.length && a.every((range, i) => sameRange(range, b[i])));

// ----- Looking blocks up -----

/** Rows and columns of one tile: every block is filed under the tiles it reaches into. */
const TILE_ROWS = 64;
const TILE_COLS = 16;
/** More columns than any worksheet has tiles, so a tile's number is its own. */
const TILE_STRIDE = 1 << 16;

/** Blocks set aside by the row or column at which they are to be looked at again. */
class Waiting {
  private readonly at = new Map<number, MergedRange[]>();

  add(place: number, block: MergedRange): void {
    const blocks = this.at.get(place);
    if (blocks) {
      blocks.push(block);
    } else {
      this.at.set(place, [block]);
    }
  }

  /** Put the blocks that wait at `place` at the end of `queue`. */
  release(place: number, queue: MergedRange[]): void {
    for (const block of this.at.get(place) ?? NONE) {
      queue.push(block);
    }
  }
}

/** A worksheet's merged blocks, found by the cells they cover. */
export class MergeIndex {
  private tiles: Map<number, MergedRange[]> | null = null;

  constructor(readonly ranges: readonly MergedRange[]) {}

  /** The block the cell is in, or null. */
  at(row: number, col: number): MergedRange | null {
    if (this.ranges.length === 0) {
      return null;
    }
    this.tiles ??= this.build();
    const tile = this.tiles.get(Math.floor(row / TILE_ROWS) * TILE_STRIDE + Math.floor(col / TILE_COLS));
    return tile?.find((r) => row >= r.top && row <= r.bottom && col >= r.left && col <= r.right) ?? null;
  }

  /** Whether the cell is in a block but is not the one that is shown. */
  covers(row: number, col: number): boolean {
    const block = this.at(row, col);
    return block !== null && (block.top !== row || block.left !== col);
  }

  /** The blocks with a cell in `range`. */
  touching(range: CellRange): readonly MergedRange[] {
    return this.ranges.length === 0 ? NONE : this.ranges.filter((block) => overlap(block, range));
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
    const [above, below, before, after] = [new Waiting(), new Waiting(), new Waiting(), new Waiting()];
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
  exactly(range: CellRange): MergedRange | null {
    const block = this.at(range.top, range.left);
    return block && sameRange(block, range) ? block : null;
  }

  private build(): Map<number, MergedRange[]> {
    const tiles = new Map<number, MergedRange[]>();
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

const NO_MERGES = new MergeIndex(NONE);
const indexes = new WeakMap<readonly MergedRange[], MergeIndex>();

/** The index of a worksheet's `merges`, made once for each list (a change replaces the list). */
export function mergeIndex(merges: readonly MergedRange[]): MergeIndex {
  if (merges.length === 0) {
    return NO_MERGES;
  }
  let index = indexes.get(merges);
  if (!index) {
    index = new MergeIndex(merges);
    indexes.set(merges, index);
  }
  return index;
}

// ----- Changing the list -----

/**
 * The blocks of `ranges` a worksheet of `rows` × `cols` can have, top to
 * bottom and left to right: cut to the worksheet, with single cells and
 * whatever overlaps an earlier block left out.
 */
export function tidyMerges(ranges: Iterable<CellRange>, rows: number, cols: number): MergedRange[] {
  const blocks: MergedRange[] = [];
  for (const { top, left, bottom, right } of ranges) {
    const block = { top, left, bottom: Math.min(bottom, rows - 1), right: Math.min(right, cols - 1) };
    if (top >= 0 && left >= 0 && top <= block.bottom && left <= block.right && isBlock(block)) {
      blocks.push(block);
    }
  }
  blocks.sort((a, b) => a.top - b.top || a.left - b.left || a.bottom - b.bottom || a.right - b.right);
  return withoutOverlaps(blocks).slice(0, MAX_MERGED_RANGES);
}

/** `blocks`, in order of their first rows, without the ones that overlap an earlier one. */
function withoutOverlaps(blocks: readonly MergedRange[]): MergedRange[] {
  /** The last block taken over each stretch of columns, from left to right: no two share a column. */
  const open: MergedRange[] = [];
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

type Axis = 'row' | 'col';

/** `merges` after `change` of each block, without the ones that are gone or down to one cell. */
function changed(
  merges: readonly MergedRange[],
  change: (block: MergedRange) => CellRange | null,
): readonly MergedRange[] {
  if (merges.length === 0) {
    return merges;
  }
  let same = true;
  const out: MergedRange[] = [];
  for (const block of merges) {
    const now = change(block);
    same &&= now !== null && sameRange(now, block);
    if (now && isBlock(now)) {
      out.push(now);
    }
  }
  if (same) {
    return merges;
  }
  return out.sort((a, b) => a.top - b.top || a.left - b.left);
}

export const shiftMergesForInsert = (
  merges: readonly MergedRange[],
  axis: Axis,
  index: number,
  count: number,
): readonly MergedRange[] => changed(merges, (block) => shiftPrintAreaForInsert(block, axis, index, count));

export const shiftMergesForDelete = (
  merges: readonly MergedRange[],
  axis: Axis,
  index: number,
  count: number,
): readonly MergedRange[] => changed(merges, (block) => shiftPrintAreaForDelete(block, axis, index, count));

export const moveMerges = (
  merges: readonly MergedRange[],
  axis: Axis,
  from: number,
  count: number,
  to: number,
): readonly MergedRange[] => changed(merges, (block) => movePrintArea(block, axis, from, count, to));

/**
 * The first block that moving `count` rows or columns from `from` to the
 * boundary `to` would take apart, or null: only a part of it moves, or
 * something is moved in between its cells.
 */
export function mergeSplitByMove(
  merges: readonly MergedRange[],
  axis: Axis,
  from: number,
  count: number,
  to: number,
): MergedRange | null {
  const last = from + count - 1;
  const splits = ({ top, left, bottom, right }: MergedRange): boolean => {
    const [start, end] = axis === 'row' ? [top, bottom] : [left, right];
    const inside = start >= from && end <= last;
    const apart = end < from || start > last;
    return !inside && (!apart || (to > start && to <= end));
  };
  return merges.find(splits) ?? null;
}

/**
 * `merges` after the block of cells `source` moved to `target`: the blocks in
 * it go along, and the ones it lands on are gone. A block that lies only
 * partly in either is returned as `split`: such a move would take it apart.
 */
export function mergesAfterRangeMove(
  merges: readonly MergedRange[],
  source: CellRange,
  target: CellRange,
): { merges: MergedRange[] } | { split: MergedRange } {
  const down = target.top - source.top;
  const across = target.left - source.left;
  const kept: MergedRange[] = [];
  const moved: MergedRange[] = [];
  for (const block of merges) {
    if (within(block, source)) {
      const { top, left, bottom, right } = block;
      moved.push({ top: top + down, left: left + across, bottom: bottom + down, right: right + across });
    } else if (overlap(block, source) || (overlap(block, target) && !within(block, target))) {
      return { split: block };
    } else if (!overlap(block, target)) {
      kept.push(block);
    }
  }
  return { merges: [...kept, ...moved].sort((a, b) => a.top - b.top || a.left - b.left) };
}

/** `merges` with `range` as one block, in place of the ones it takes in. */
export const withMerge = (merges: readonly MergedRange[], range: MergedRange): MergedRange[] =>
  [...withoutMerges(merges, range), range].sort((a, b) => a.top - b.top || a.left - b.left);

/** `merges` without the blocks that have a cell in `range`. */
export const withoutMerges = (merges: readonly MergedRange[], range: CellRange): MergedRange[] =>
  merges.filter((block) => !overlap(block, range));

/** The first block of several rows that ordering the rows by `sort` would take apart: whole rows change places. */
export const mergeSplitBySort = (merges: readonly MergedRange[], sort: SheetSort): MergedRange | null =>
  merges.find(({ top, bottom }) => bottom > top && top <= sort.bottom && bottom >= sortDataTop(sort)) ?? null;

/**
 * The blocks of `merges` in `range`, counted from its top-left cell, when only
 * the rows `rows` of it (in order) are taken. `range` holds whole blocks.
 */
export function mergesWithin(
  merges: readonly MergedRange[],
  range: CellRange,
  rows: readonly number[],
): MergedRange[] {
  const blocks = mergeIndex(merges).touching(range);
  if (blocks.length === 0) {
    return [];
  }
  /** For each row of the range, how many of the rows taken come before it. */
  const before = new Uint32Array(range.bottom - range.top + 2);
  for (const row of rows) {
    before[row - range.top + 1] = 1;
  }
  for (let i = 1; i < before.length; i++) {
    before[i] += before[i - 1];
  }
  return blocks
    .map(({ top, left, bottom, right }) => ({
      top: before[top - range.top],
      left: left - range.left,
      bottom: before[bottom - range.top + 1] - 1,
      right: right - range.left,
    }))
    .filter((block) => block.top <= block.bottom && isBlock(block));
}
