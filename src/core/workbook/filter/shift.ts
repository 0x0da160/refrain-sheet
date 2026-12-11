// SPDX-License-Identifier: MIT
/**
 * Moving a filter with inserted and deleted rows and columns: its range
 * grows, shrinks or moves, criteria follow their columns (and go with a
 * deleted one), and the hidden-row snapshot is renumbered so the rows it
 * hid stay hidden.
 */
import { validateFilter, type ColumnFilter, type SheetFilter } from './model';

/**
 * The filter after rows or columns are inserted or deleted at `index`, or
 * null when nothing of it can remain (its header row, every data row, or
 * every column was deleted). Rows or columns inserted inside the range join
 * it; inserting at its top or left edge moves it. Criteria on deleted columns
 * are dropped (`dropped` is then true, and the rows it hides must be
 * evaluated again). The caller validates the result against the new size.
 */
export function shiftFilter(
  filter: SheetFilter,
  axis: 'row' | 'col',
  action: 'insert' | 'delete',
  index: number,
  count: number,
): { filter: SheetFilter; dropped: boolean } | null {
  const [start, end] = axis === 'row' ? [filter.top, filter.bottom] : [filter.left, filter.right];
  let from = start;
  let to = end;
  if (action === 'insert') {
    if (index <= start) {
      from += count;
      to += count;
    } else if (index <= end) {
      to += count;
    }
  } else {
    const delEnd = index + count - 1;
    const removedInside = Math.max(0, Math.min(end, delEnd) - Math.max(start, index) + 1);
    if (removedInside >= end - start + 1) {
      return null;
    }
    if (axis === 'row' && filter.headerRow && index <= start && delEnd >= start) {
      return null; // the header row itself is gone
    }
    const before = Math.max(0, Math.min(start, delEnd + 1) - index); // removed above/left of the range
    from = start - before;
    to = end - before - removedInside;
  }
  if (axis === 'row') {
    return { filter: { ...filter, top: from, bottom: to }, dropped: false };
  }
  let dropped = false;
  const columns: ColumnFilter[] = [];
  for (const column of filter.columns) {
    const c = column.col;
    if (action === 'insert') {
      columns.push(c >= index ? { ...column, col: c + count } : column);
    } else if (c >= index && c < index + count) {
      dropped = true;
    } else {
      columns.push(c >= index + count ? { ...column, col: c - count } : column);
    }
  }
  return { filter: { ...filter, left: from, right: to, columns }, dropped };
}

/**
 * The hidden rows after rows are inserted (shown) or deleted at `index`:
 * rows below move by `count`, deleted rows leave the set.
 */
export function shiftHiddenRows(
  hidden: ReadonlySet<number>,
  action: 'insert' | 'delete',
  index: number,
  count: number,
): Set<number> {
  const out = new Set<number>();
  for (const row of hidden) {
    if (row < index) {
      out.add(row);
    } else if (action === 'insert') {
      out.add(row + count);
    } else if (row >= index + count) {
      out.add(row - count);
    }
  }
  return out;
}

/**
 * A filter and the rows it hides after the row `blocks` (disjoint, any
 * order) are deleted from a table of `rowCount` rows and `columnCount`
 * columns: each block moves both as `shiftFilter` and `shiftHiddenRows` do,
 * from the bottom up, so the rows it hid stay hidden. Null when nothing of
 * the filter can remain (its header row or every data row deleted).
 */
export function filterAfterRowBlocksDeleted(
  filter: SheetFilter,
  hidden: ReadonlySet<number>,
  blocks: ReadonlyArray<{ index: number; count: number }>,
  rowCount: number,
  columnCount: number,
): { filter: SheetFilter; hidden: Set<number> } | null {
  let current = filter;
  let rows = rowCount;
  let stillHidden = new Set(hidden);
  for (const block of [...blocks].sort((a, b) => b.index - a.index)) {
    const shifted = shiftFilter(current, 'row', 'delete', block.index, block.count);
    rows -= block.count;
    const next = shifted ? validateFilter(shifted.filter, rows, columnCount) : null;
    if (next === null) {
      return null;
    }
    current = next;
    stillHidden = shiftHiddenRows(stillHidden, 'delete', block.index, block.count);
  }
  return { filter: current, hidden: stillHidden };
}
