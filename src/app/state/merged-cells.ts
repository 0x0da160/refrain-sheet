// SPDX-License-Identifier: MIT
/**
 * Merged cells as the rest of the app meets them: which cell is shown where,
 * and how a selection grows to whole blocks. The blocks themselves are
 * `src/core/workbook/merged-cells.ts`.
 */
import { isWorkbook } from '../../core/editor-document';
import type { CellRange } from '../../core/clipboard';
import {
  mergeIndex,
  mergeSplitByMove,
  type MergeIndex,
  type MergedRange,
} from '../../core/workbook/merged-cells';
import { printAreaToText } from '../../core/workbook/print-area';
import { t } from '../i18n';
import type { AppState } from './index';
import type { Selection, Tab } from './types';

/** The merged cells of the sheet a tab shows (none for a CSV table). */
export const mergesOf = (tab: Pick<Tab, 'doc'>): MergeIndex =>
  mergeIndex(isWorkbook(tab.doc) ? tab.doc.activeSheet.merges : []);

/** The cell shown where `cell` is: `cell` itself, or the first cell of the block that covers it. */
export function shownCell(tab: Pick<Tab, 'doc'>, cell: Selection): Selection {
  const merges = mergesOf(tab);
  const block = merges.covers(cell.row, cell.col) ? merges.at(cell.row, cell.col) : null;
  return block ? { row: block.top, col: block.left } : cell;
}

interface Grown {
  from: CellRange;
  merges: readonly MergedRange[];
  to: CellRange;
}
const lastGrown = new WeakMap<Tab, Grown>();

/** `range` grown to whole merged blocks. Asked again for the same range, it answers from memory. */
export function wholeBlocks(tab: Tab, range: CellRange): CellRange {
  const merges = mergesOf(tab);
  if (merges.ranges.length === 0) {
    return range;
  }
  const last = lastGrown.get(tab);
  if (
    last?.merges === merges.ranges &&
    last.from.top === range.top &&
    last.from.left === range.left &&
    last.from.bottom === range.bottom &&
    last.from.right === range.right
  ) {
    return last.to;
  }
  const to = merges.expand(range);
  lastGrown.set(tab, { from: range, merges: merges.ranges, to });
  return to;
}

/** Whether `range` is what a person sees as one cell: a single cell, or exactly one merged block. */
export const isOneCell = (tab: Tab, range: CellRange): boolean =>
  (range.top === range.bottom && range.left === range.right) || mergesOf(tab).exactly(range) !== null;

/** Whether the cell at `row`, `col` takes a single row: it is no part of a block over several rows. */
export const isOneRowTall = (tab: Tab, row: number, col: number): boolean => {
  const block = mergesOf(tab).at(row, col);
  return !block || block.top === block.bottom;
};

/** Say that merged cells would come apart, for a change that is refused because of it. */
export function announceSplit(state: Pick<AppState, 'announce'>, block: MergedRange): void {
  state.announce?.(t('notify.mergedApart', { range: printAreaToText(block) }));
}

/** Refuse (and say why) a move of rows or columns that would take merged cells apart. */
export function refusesAxisMove(
  state: AppState,
  tab: Tab,
  axis: 'row' | 'col',
  from: number,
  count: number,
  to: number,
): boolean {
  const stays = to >= from && to <= from + count;
  const block = stays ? null : mergeSplitByMove(mergesOf(tab).ranges, axis, from, count, to);
  if (block) {
    announceSplit(state, block);
  }
  return block !== null;
}

/**
 * Refuse copied cells that cannot be inserted at `at`: there are none, or
 * (after saying so) the new rows or columns would fall inside merged cells
 * that hide a copied value.
 */
export function refusesInsertedCells(
  state: AppState,
  tab: Tab,
  at: Selection,
  matrix: readonly string[][],
  direction: 'down' | 'right',
): boolean {
  if (matrix[0].length === 0) {
    return true;
  }
  const down = direction === 'down';
  const block = mergesOf(tab).ranges.find(({ top, left, bottom, right }) => {
    const inside = down ? top < at.row && at.row <= bottom : left < at.col && at.col <= right;
    return (
      inside &&
      (down
        ? matrix.some((row) =>
            row.slice(Math.max(0, left - at.col), Math.max(0, right - at.col + 1)).some(Boolean),
          )
        : matrix
            .slice(Math.max(0, top - at.row), Math.max(0, bottom - at.row + 1))
            .some((row) => row.some(Boolean)))
    );
  });
  if (block) {
    state.announce?.(t('notify.mergedProtected', { range: printAreaToText(block) }));
  }
  return block !== undefined;
}
