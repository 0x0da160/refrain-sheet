// SPDX-License-Identifier: MIT
/**
 * The mark on a row number or column letter next to rows or columns a person
 * hid: a double line where they are missing, and a button that names them and
 * shows them again. It is on the header that follows them, or on the last one
 * when they end the sheet. Rows a filter hides have no mark, and those of a
 * folded group only the line: the filter's and the group's own buttons say so.
 */
import { ChevronsLeftRight, ChevronsUpDown } from 'lucide';
import { t } from '../../app/i18n';
import type { Tab } from '../../app/state';
import { hiddenBeside, hiddenSpansOf } from '../../app/state/hidden-lines';
import { outsideFolds } from '../../app/state/line-groups';
import { columnLabel } from '../../core/formula';
import type { HiddenSpans } from '../../core/workbook/hidden-lines';
import { partButton } from '../components/button';
import { createIcon } from '../icon';
import type { GridCore } from './core';
import { drawnGroups } from './group-marks';

/** As many hidden blocks as a mark's label names; more are only counted. */
const NAMED_BLOCKS = 3;

/** `3–5, 9` for rows and `C–E` for columns, as the headers name them. */
function namesOf(axis: 'row' | 'col', lines: HiddenSpans): string {
  const name = (line: number): string => (axis === 'row' ? String(line + 1) : columnLabel(line));
  const named = lines
    .slice(0, NAMED_BLOCKS)
    .map(({ from, to }) => (from === to ? name(from) : `${name(from)}–${name(to)}`));
  return [...named, ...(lines.length > NAMED_BLOCKS ? ['…'] : [])].join(', ');
}

function markButton(core: GridCore, tab: Tab, axis: 'row' | 'col', lines: HiddenSpans): HTMLButtonElement {
  const label = t(axis === 'row' ? 'grid.showHiddenRows' : 'grid.showHiddenCols', {
    lines: namesOf(axis, lines),
  });
  const button = partButton('head-hidden', {
    attrs: { tabindex: '-1', 'aria-label': label, 'data-tooltip': label },
  });
  button.append(createIcon(axis === 'row' ? ChevronsUpDown : ChevronsLeftRight, '', 12));
  button.addEventListener('mousedown', (event) => {
    event.stopPropagation();
    event.preventDefault();
  });
  button.addEventListener('dblclick', (event) => event.stopPropagation());
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    core.editing.commitEditor();
    core.editing.focusGrid();
    void core.commands.showHiddenLines(tab, axis, lines);
  });
  return button;
}

/**
 * Mark the header `head` of `line` where rows or columns next to it are
 * hidden. True when some are missing before it.
 */
export function markHiddenBeside(
  core: GridCore,
  tab: Tab,
  head: HTMLElement,
  axis: 'row' | 'col',
  line: number,
): boolean {
  if (hiddenSpansOf(tab, axis).length === 0) {
    return false;
  }
  const before = hiddenBeside(core.state, tab, axis, line, -1).lines;
  const after = hiddenBeside(core.state, tab, axis, line, 1);
  /** The button of a folded group shows its lines again. */
  const unsaid = (lines: HiddenSpans): HiddenSpans =>
    drawnGroups(tab, axis) ? outsideFolds(tab, axis, lines) : lines;
  const [own, last] = [unsaid(before), unsaid(after.lines)];
  if (before.length > 0) {
    head.classList.add('gap-before');
  }
  if (own.length > 0) {
    head.append(markButton(core, tab, axis, own));
  }
  if (after.lines.length > 0 && after.next === null) {
    head.classList.add('gap-after');
    if (last.length > 0) {
      const button = markButton(core, tab, axis, last);
      button.classList.add('head-hidden-after');
      head.append(button);
    }
  }
  return before.length > 0;
}
