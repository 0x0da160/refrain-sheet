// SPDX-License-Identifier: MIT
/** Where the grid shows things that belong to the one selected cell: beside it, in the canvas, over the panes. */
import type { Tab } from '../../app/state';
import { isOneCell } from '../../app/state/merged-cells';
import type { GridCore } from './core';

/** Gap (px) between the cell and what is beside it, and between that and the edge of the view. */
const GAP = 4;
/** The most (px) that is left free under a cell with no room at its corners. */
const MAX_FREE_ROW = 48;

/** The element of the one selected cell, when it is on screen and nothing else is going on. */
export function oneSelectedCell({ state, dragging, pointer }: GridCore, tab: Tab): HTMLElement | null {
  const range = tab.selectionKind === 'cell' ? state.selectedRange(tab) : null;
  if (!range || dragging || !isOneCell(tab, range) || state.objectSelection.selected(tab).length > 0) {
    return null;
  }
  return pointer.cellAt(range.top, range.left);
}

/** The part of the grid that is in view. */
export function viewOf({ element }: GridCore): DOMRect {
  const { left, top } = element.getBoundingClientRect();
  return new DOMRect(left, top, element.clientWidth, element.clientHeight);
}

const meet = (a: DOMRect, b: DOMRect): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Put `element` at `left`, `top` of the window. */
export function putAt({ canvas }: GridCore, element: HTMLElement, left: number, top: number): void {
  const from = canvas.getBoundingClientRect();
  element.style.left = `${left - from.left}px`;
  element.style.top = `${top - from.top}px`;
}

/**
 * Put `element` beside a corner of `cell`, so that the cells next to it stay
 * free for the pointer: a press meant for the next row must not land on it.
 * Where no corner has the room (a phone), a row is left free under the cell.
 * It is hidden while the cell is out of view. `others` are already beside it.
 */
export function placeBesideCell(
  core: GridCore,
  element: HTMLElement,
  cell: HTMLElement,
  others: readonly HTMLElement[] = [],
): void {
  const view = viewOf(core);
  const at = cell.getBoundingClientRect();
  if (at.bottom < view.top || at.top > view.bottom || at.right < view.left || at.left > view.right) {
    element.hidden = true;
    return;
  }
  element.style.maxWidth = `${view.width - 2 * GAP}px`;
  const { offsetWidth: width, offsetHeight: height } = element;
  const taken = others.filter((other) => !other.hidden).map((other) => other.getBoundingClientRect());
  const isFree = (left: number, top: number): boolean =>
    left >= view.left &&
    left + width <= view.right &&
    top >= view.top &&
    top + height <= view.bottom &&
    !taken.some((other) => meet(other, new DOMRect(left, top, width, height)));
  const [under, over] = [at.bottom + GAP, at.top - GAP - height];
  const [after, before] = [at.right + GAP, at.left - GAP - width];
  const corners = [
    [after, under],
    [before, under],
    [after, over],
    [before, over],
  ];
  const free = Math.min(at.height, MAX_FREE_ROW);
  const across = Math.max(view.left + GAP, Math.min(at.left, view.right - GAP - width));
  const below = Math.max(under + free, ...taken.map((other) => other.bottom + GAP));
  const [left, top] = corners.find(([x, y]) => isFree(x, y)) ?? [
    across,
    below + height <= view.bottom ? below : over - free,
  ];
  putAt(core, element, left, top);
}
