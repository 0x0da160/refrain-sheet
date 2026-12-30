// SPDX-License-Identifier: MIT
/**
 * The groups of rows and columns beside the row numbers and over the column
 * letters: a line along the lines of each group, one lane per level, and on
 * the row or column next to it the button that folds and opens it.
 */
import { ChevronDown, ChevronRight } from 'lucide';
import { t } from '../../app/i18n';
import { joinList } from '../../app/list-text';
import type { Tab } from '../../app/state';
import { hiddenSpansOf } from '../../app/state/hidden-lines';
import { groupButtons, groupsOf } from '../../app/state/line-groups';
import { columnLabel } from '../../core/formula';
import { spanAt } from '../../core/workbook/hidden-lines';
import type { LineGroup, LineGroups } from '../../core/workbook/line-groups';
import { partButton } from '../components/button';
import { el } from '../dom';
import { createIcon } from '../icon';
import type { GridCore } from './core';

const MESSAGES = {
  row: { fold: 'grid.foldRows', open: 'grid.openRows' },
  col: { fold: 'grid.foldCols', open: 'grid.openCols' },
} as const;

/** `3–5` for rows and `C–E` for columns, as the headers name them. */
export function nameOf(axis: 'row' | 'col', { from, to }: { from: number; to: number }): string {
  const name = (line: number): string => (axis === 'row' ? String(line + 1) : columnLabel(line));
  return from === to ? name(from) : t('list.range', { from: name(from), to: name(to) });
}

/** The groups drawn beside the rows, or over the columns: none beside rows that a sort shows in another order. */
export const drawnGroups = (tab: Tab, axis: 'row' | 'col'): LineGroups | null =>
  axis === 'row' && tab.doc.sort !== null ? null : groupsOf(tab, axis);

/** The button of the `groups` of one level whose place is on the same header. */
function groupButton(
  core: GridCore,
  tab: Tab,
  axis: 'row' | 'col',
  groups: readonly LineGroup[],
): HTMLButtonElement {
  const [{ folded, level }] = groups;
  const label = t(MESSAGES[axis][folded ? 'open' : 'fold'], {
    lines: joinList(groups.map((group) => nameOf(axis, group))),
  });
  const button = partButton('group-button', {
    attrs: {
      tabindex: '-1',
      'aria-expanded': String(!folded),
      'aria-label': label,
      'data-tooltip': label,
    },
  });
  button.style.setProperty('--lane', String(level - 1));
  button.append(createIcon(folded ? ChevronRight : ChevronDown, '', 12));
  button.addEventListener('mousedown', (event) => {
    event.stopPropagation();
    event.preventDefault();
  });
  button.addEventListener('dblclick', (event) => event.stopPropagation());
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    core.editing.commitEditor();
    core.editing.focusGrid();
    void core.commands.toggleGroups(tab, axis, groups);
  });
  return button;
}

/** Draw the groups that `line` is in, and the buttons that are on it, in its header `head`. */
export function markGroups(
  core: GridCore,
  tab: Tab,
  head: HTMLElement,
  axis: 'row' | 'col',
  line: number,
): void {
  const groups = drawnGroups(tab, axis);
  if (!groups || groups.levels.length === 0) {
    return;
  }
  const hidden = hiddenSpansOf(tab, axis);
  const first = spanAt(hidden, line - 1)?.from ?? line;
  const last = spanAt(hidden, line + 1)?.to ?? line;
  groups.levels.forEach(({ lines }, lane) => {
    const group = spanAt(lines, line);
    if (group) {
      const mark = el('span', { className: 'group-line', attrs: { 'aria-hidden': 'true' } });
      mark.classList.toggle('starts', first <= group.from);
      mark.classList.toggle('ends', last >= group.to);
      mark.style.setProperty('--lane', String(lane));
      head.append(mark);
    }
  });
  const buttons = groupButtons(core.state, tab, axis).get(line) ?? [];
  for (const level of new Set(buttons.map((group) => group.level))) {
    head.append(
      groupButton(
        core,
        tab,
        axis,
        buttons.filter((group) => group.level === level),
      ),
    );
  }
}
