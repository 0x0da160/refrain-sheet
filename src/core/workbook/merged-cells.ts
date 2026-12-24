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
import {
  byPlace,
  type CellBlock,
  overlap,
  type RangeIndex,
  rangeIndexes,
  sameRange,
  within,
  withoutOverlaps,
} from './range-index';

export type MergedRange = CellBlock;

/** Most merged blocks one worksheet may have. */
export const MAX_MERGED_RANGES = 200_000;

const isBlock = ({ top, left, bottom, right }: CellRange): boolean => bottom > top || right > left;

/** Whether two lists, each in the order {@link tidyMerges} gives, hold the same blocks. */
export const mergesEqual = (a: readonly MergedRange[], b: readonly MergedRange[]): boolean =>
  a === b || (a.length === b.length && a.every((range, i) => sameRange(range, b[i])));

/** A worksheet's merged blocks, found by the cells they cover. */
export type MergeIndex = RangeIndex<MergedRange>;

/** The index of a worksheet's `merges`, made once for each list (a change replaces the list). */
export const mergeIndex: (merges: readonly MergedRange[]) => MergeIndex = rangeIndexes<MergedRange>();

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
  return withoutOverlaps(blocks.sort(byPlace)).slice(0, MAX_MERGED_RANGES);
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
  return out.sort(byPlace);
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
  return { merges: [...kept, ...moved].sort(byPlace) };
}

/** `merges` with `range` as one block, in place of the ones it takes in. */
export const withMerge = (merges: readonly MergedRange[], range: MergedRange): MergedRange[] =>
  [...withoutMerges(merges, range), range].sort(byPlace);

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
