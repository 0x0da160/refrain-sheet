// SPDX-License-Identifier: MIT
/**
 * The first row and column that stay in view by this browser's choice, while a
 * tab has nothing frozen of its own. A `.xlsx` file keeps its frozen rows and
 * columns itself, so the choice does not apply to it: its first row is one of
 * them or it scrolls.
 */
import type { FreezePanes } from '../../core/workbook/worksheet';
import type { Tab } from './types';
import { xlsxViewOf } from './xlsx-view';

interface StickyChoice {
  readonly stickyFirstRow: boolean;
  readonly stickyFirstColumn: boolean;
}

/** What stays in view of `tab`, which has nothing frozen of its own. */
export const stickyPanes = (choice: StickyChoice, tab: Tab): FreezePanes =>
  xlsxViewOf(tab.doc)
    ? { rows: 0, cols: 0 }
    : { rows: choice.stickyFirstRow ? 1 : 0, cols: choice.stickyFirstColumn ? 1 : 0 };

/** Whether the first row, or column, of the active tab shows as one that stays in view. */
export function stickyShown(
  state: StickyChoice & { readonly activeTab: Tab | null },
  axis: keyof FreezePanes,
): boolean {
  const tab = state.activeTab;
  return tab && xlsxViewOf(tab.doc)
    ? tab.freeze?.[axis] === 1
    : (axis === 'rows' ? state.stickyFirstRow : state.stickyFirstColumn) && !tab?.freeze;
}
