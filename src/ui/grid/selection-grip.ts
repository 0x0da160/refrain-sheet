// SPDX-License-Identifier: MIT
/**
 * The selection's corner on a touch screen (design system D-56). A mouse
 * gets the fill handle there; a finger gets a round grip that grows or
 * shrinks the selection (`DragOperations.startHandleDrag`), since picking a
 * range is needed far more often than filling and is hard to find by finger
 * otherwise. Filling by dragging is one long press away: the menu's Fill
 * submenu has Fill by Dragging, which puts the fill handle on the corner for
 * one fill (`GridCore.fillArmed`), until the selection changes.
 *
 * A collaborator of the grid (see `./core.ts`).
 */
import type { Tab } from '../../app/state';
import { t } from '../../app/i18n';
import { isCoarsePointer } from '../../app/phone-layout';
import type { CellRange } from '../../core/clipboard';
import type { ContextMenuEntry } from '../context-menu';
import type { GridCore } from './core';

/** The handles a press drags at once; a touch drag's hit test looks past them to the cell. */
export const HANDLES =
  '[data-colresize], [data-rowresize], [data-movehandle], [data-fillhandle], [data-selgrip]';

const sameRange = (a: CellRange, b: CellRange): boolean =>
  a.top === b.top && a.left === b.left && a.bottom === b.bottom && a.right === b.right;

/**
 * Whether the corner of `range` shows the selection grip: on a touch screen,
 * unless Fill by Dragging armed the fill handle for this very range. An
 * armed range that is no longer the selection is forgotten here.
 */
export function showsGrip(core: GridCore, range: CellRange): boolean {
  if (core.fillArmed && !sameRange(core.fillArmed, range)) {
    core.fillArmed = null;
  }
  return isCoarsePointer() && core.fillArmed === null;
}

/** Fill by Dragging for the cell menu's Fill submenu, on a touch screen (keyed for `contextMenuEntries`). */
export function fillByDragging(core: GridCore, tab: Tab): Record<string, ContextMenuEntry[]> {
  const range = core.state.selectedRange(tab);
  if (!range || !isCoarsePointer()) {
    return {};
  }
  const arm = (): void => {
    core.fillArmed = range;
    core.selectionView.refreshSelection();
  };
  return { 'menu.edit.fill': ['separator', { label: t('grid.fillByDragging'), onSelect: arm }] };
}
