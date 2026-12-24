// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The selection's corner on a touch screen (D-56): a round grip that grows
 * or shrinks the selection, where a mouse gets the fill handle; filling by
 * dragging is armed for one fill from the long-press menu's Fill submenu.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import { Grid } from '../../../src/ui/grid';
import { doc } from '../../support/helpers';

function setup() {
  const state = new AppState();
  const ui = new Proxy({} as UiPort, { get: () => vi.fn(async () => null) });
  const commands = new Commands(state, ui, document);
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  document.body.replaceChildren(grid.element);
  state.subscribe((e) => (e === 'selection' ? grid.refreshSelection() : grid.refresh()));
  const tab = state.addTab('s.csv', doc('a,b,c\nd,e,f\ng,h,i\nj,k,l\n'), null);
  grid.refresh();
  return { state, grid, tab, commands };
}

/** A touch screen: the primary pointer is coarse. */
const touchScreen = () =>
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)', media: query }));

const cellEl = (grid: Grid, row: number, col: number) =>
  grid.element.querySelector<HTMLElement>(`[data-row="${row}"][data-col="${col}"]`)!;

/** jsdom has no PointerEvent: a MouseEvent with the touch's pointer type. */
function touch(type: string, init: MouseEventInit = {}): Event {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  Object.defineProperty(event, 'pointerId', { value: 1 });
  return event;
}

/** A touch drag from `from` to the cell `to`, found by hit-testing as a captured pointer's moves are. */
function drag(grid: Grid, from: HTMLElement, to: HTMLElement): void {
  from.dispatchEvent(touch('pointerdown'));
  Object.defineProperty(document, 'elementsFromPoint', { value: () => [to], configurable: true });
  grid.element.dispatchEvent(touch('pointermove', { clientX: 300, clientY: 90 }));
  grid.element.dispatchEvent(touch('pointerup', { clientX: 300, clientY: 90 }));
  delete (document as { elementsFromPoint?: unknown }).elementsFromPoint;
}

/** The long-press menu's entries under Fill: the cell menu as a right-click opens it. */
function fillSubmenu(grid: Grid, row: number, col: number): string[] {
  cellEl(grid, row, col).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  const fill = [...document.querySelectorAll<HTMLButtonElement>('.context-menu > .menu-item')].find(
    (b) => b.querySelector('.label')?.textContent === t('menu.edit.fill'),
  )!;
  fill.click();
  return [...document.querySelectorAll('.context-menu.submenu > .menu-item .label')].map(
    (l) => l.textContent!,
  );
}

const pick = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('.context-menu.submenu > .menu-item')]
    .find((b) => b.querySelector('.label')?.textContent === label)!
    .click();

afterEach(() => {
  document.querySelectorAll('.context-menu').forEach((menu) => menu.remove());
  vi.unstubAllGlobals();
});

describe("the selection's corner", () => {
  it('is the fill handle with a mouse, and a round grip on a touch screen', () => {
    const { grid } = setup();
    expect(grid.element.querySelector('[data-fillhandle]')).not.toBeNull();
    expect(grid.element.querySelector('[data-selgrip]')).toBeNull();
    touchScreen();
    grid.refreshSelection();
    expect(grid.element.querySelector('[data-fillhandle]')).toBeNull();
    const grip = grid.element.querySelector<HTMLElement>('[data-selgrip]')!;
    expect(grip.classList.contains('selection-grip')).toBe(true);
    expect(grip.dataset.tooltip).toBe(t('grid.selectionGripTitle'));
  });

  it('grows the selection when the grip is dragged, and shrinks it back, changing no cell', async () => {
    touchScreen();
    const { state, grid, tab } = setup();
    state.setSelection(tab, { row: 1, col: 1 }, { row: 0, col: 0 });
    drag(grid, grid.element.querySelector<HTMLElement>('[data-selgrip]')!, cellEl(grid, 3, 2));
    expect(state.selectedRange(tab)).toEqual({ top: 0, left: 0, bottom: 3, right: 2 });
    // A drag's moves are applied once a frame.
    await new Promise((done) => requestAnimationFrame(done));
    drag(grid, grid.element.querySelector<HTMLElement>('[data-selgrip]')!, cellEl(grid, 0, 1));
    expect(state.selectedRange(tab)).toEqual({ top: 0, left: 0, bottom: 0, right: 1 });
    expect(cellEl(grid, 3, 2).textContent).toBe('l');
  });
});

describe('Fill by Dragging', () => {
  it('is in the Fill submenu on a touch screen only', () => {
    const { grid } = setup();
    expect(fillSubmenu(grid, 0, 0)).not.toContain(t('grid.fillByDragging'));
    document.querySelectorAll('.context-menu').forEach((menu) => menu.remove());
    touchScreen();
    expect(fillSubmenu(grid, 0, 0).pop()).toBe(t('grid.fillByDragging'));
  });

  it('puts the fill handle on the corner until the selection changes', () => {
    touchScreen();
    const { state, grid, tab } = setup();
    state.setSelection(tab, { row: 1, col: 0 }, { row: 0, col: 0 });
    fillSubmenu(grid, 0, 0);
    pick(t('grid.fillByDragging'));
    expect(grid.element.querySelector('[data-fillhandle]')).not.toBeNull();
    expect(grid.element.querySelector('[data-selgrip]')).toBeNull();
    state.setSelection(tab, { row: 2, col: 2 }, null);
    expect(grid.element.querySelector('[data-selgrip]')).not.toBeNull();
    state.setSelection(tab, { row: 1, col: 0 }, { row: 0, col: 0 });
    expect(grid.element.querySelector('[data-fillhandle]')).toBeNull();
  });

  it('fills by dragging the armed handle, then gives the corner back to the grip', () => {
    touchScreen();
    const { state, grid, tab, commands } = setup();
    const applyFill = vi.spyOn(commands, 'applyFill').mockResolvedValue(undefined as never);
    state.setSelection(tab, { row: 0, col: 0 }, null);
    fillSubmenu(grid, 0, 0);
    pick(t('grid.fillByDragging'));
    drag(grid, grid.element.querySelector<HTMLElement>('[data-fillhandle]')!, cellEl(grid, 2, 0));
    expect(applyFill).toHaveBeenCalledWith(
      tab,
      { top: 0, left: 0, bottom: 0, right: 0 },
      { top: 0, left: 0, bottom: 2, right: 0 },
    );
    grid.refreshSelection();
    expect(grid.element.querySelector('[data-selgrip]')).not.toBeNull();
  });
});
