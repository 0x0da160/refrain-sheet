// SPDX-License-Identifier: MIT
/**
 * The rows each filter hides, as worked out when it was applied.
 *
 * A filter is applied once: editing a cell it reads does not hide or show a
 * row until it is applied again. The rows belong to the filter object, which
 * never changes, so undoing and redoing a filter finds them again, and they
 * are forgotten with it.
 */
import type { SheetFilter } from './model';

const known = new WeakMap<SheetFilter, Set<number>>();

/** The rows `filter` hides, or undefined while nobody has worked them out. */
export const filteredRowsOf = (filter: SheetFilter): Set<number> | undefined => known.get(filter);

/** Take `rows` as the ones `filter` hides. */
export function setFilteredRows(filter: SheetFilter, rows: Set<number>): void {
  known.set(filter, rows);
}
