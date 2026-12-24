// SPDX-License-Identifier: MIT
/**
 * The dashed outline round the active sheet's print area (File > Print
 * Area), so a person sees what "Print area" prints. One overlay spans the
 * part of the area that is rendered; an edge of the area outside the
 * rendered window is left open rather than drawn where the area does not
 * end; `shown` leaves out hidden rows and columns at its edges. While the sheet is sorted its rows are not in document order, so no
 * outline is drawn.
 */
import type { Tab } from '../../app/state';
import { printAreaOf } from '../../app/state/print-area';
import type { CellRange } from '../../core/clipboard';
import { el } from '../dom';
import { spanOf, spansMeet } from './cell-span';

export function placePrintAreaOutline(
  canvas: HTMLElement,
  tab: Tab | null,
  shown: (area: CellRange) => CellRange | null = (area) => area,
): void {
  canvas.querySelector(':scope > .print-area-outline')?.remove();
  const whole = tab ? printAreaOf(tab) : null;
  const area = whole && shown(whole);
  if (!tab || !area || tab.doc.sort) {
    return;
  }
  // The rendered cells the area reaches: the outermost one on each side, and where it ends.
  const ends: Partial<Record<'top' | 'left' | 'bottom' | 'right', { at: number; cell: HTMLElement }>> = {};
  for (const cell of canvas.querySelectorAll<HTMLElement>('[data-row][data-col]')) {
    const span = spanOf(cell);
    if (!spansMeet(span, area)) {
      continue;
    }
    for (const side of ['top', 'left'] as const) {
      if (!ends[side] || span[side] < ends[side].at) ends[side] = { at: span[side], cell };
    }
    for (const side of ['bottom', 'right'] as const) {
      if (!ends[side] || span[side] > ends[side].at) ends[side] = { at: span[side], cell };
    }
  }
  const { top, left, bottom, right } = ends;
  if (!top || !left || !bottom || !right) {
    return;
  }
  const origin = canvas.getBoundingClientRect();
  const edge = (end: { cell: HTMLElement }, side: 'top' | 'left' | 'bottom' | 'right'): number =>
    end.cell.getBoundingClientRect()[side];
  const outline = el('div', { className: 'print-area-outline', attrs: { 'aria-hidden': 'true' } });
  outline.classList.toggle('open-top', top.at > area.top);
  outline.classList.toggle('open-bottom', bottom.at < area.bottom);
  outline.classList.toggle('open-left', left.at > area.left);
  outline.classList.toggle('open-right', right.at < area.right);
  outline.style.left = `${edge(left, 'left') - origin.left}px`;
  outline.style.top = `${edge(top, 'top') - origin.top}px`;
  outline.style.width = `${edge(right, 'right') - edge(left, 'left')}px`;
  outline.style.height = `${edge(bottom, 'bottom') - edge(top, 'top')}px`;
  canvas.append(outline);
}
