// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Reaching an object's settings and menu by touch (D-56): its menu offers
 * its settings first; on a touch screen a press held still and lifted opens
 * the menu (a touch screen has no right-click, and Safari on iOS sends no
 * `contextmenu`); and on a phone held upright, where the settings do not
 * open by themselves, the bar under the picked object has Settings.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../../src/app/state';
import { Commands, type UiPort } from '../../../../src/app/commands';
import { t } from '../../../../src/app/i18n';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { SheetObject } from '../../../../src/core/workbook/sheet/objects';
import { Grid } from '../../../../src/ui/grid';

function setup(objects: SheetObject[]) {
  const state = new AppState();
  const ui = new Proxy({} as UiPort, { get: () => vi.fn(async () => null) });
  const commands = new Commands(state, ui, document);
  const openObjects = vi.fn();
  commands.panelActions = { openObjects } as unknown as NonNullable<Commands['panelActions']>;
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  document.body.replaceChildren(grid.element);
  state.subscribe((e) => (e === 'selection' ? grid.refreshSelection() : grid.refresh()));
  commands.objectGeometry = {
    objectPosition: (tab, o) => grid.objectPosition(tab, o),
    objectMovedTo: (tab, o, x, y) => grid.objectMovedTo(tab, o, x, y),
  };
  const doc = RsfDocument.empty('t.rsf', 20, 10);
  doc.setObjectsOn(undefined, objects);
  doc.markSaved();
  const tab = state.addTab('t.rsf', doc, null);
  grid.refresh();
  return { state, grid, tab, doc, openObjects };
}

const shape = (id: string, kind: SheetObject['kind'], extra: Partial<SheetObject> = {}) =>
  ({ id, name: id, kind, row: 0, col: 0, dx: 5, dy: 5, width: 60, height: 30, ...extra }) as SheetObject;

const objectNode = (grid: Grid, id: string) =>
  grid.element.querySelector<HTMLElement>(`[data-object-id="${id}"]`)!;

/** jsdom has no PointerEvent: a MouseEvent with the pointer's type and the time it happened. */
function pointer(type: string, at: number, init: MouseEventInit & { pointerType?: string } = {}): Event {
  const { pointerType = 'touch', ...mouse } = init;
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...mouse });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  Object.defineProperty(event, 'timeStamp', { value: at });
  return event;
}

let clock = 0;

/** A press on object `id` at (10, 10), a move to (`x`, `y`) and a lift, `ms` after the press (presses far apart). */
function pressAndLift(grid: Grid, id: string, ms: number, x = 10, y = 10, pointerType = 'touch'): void {
  const at = (clock += 5000);
  objectNode(grid, id).dispatchEvent(pointer('pointerdown', at, { clientX: 10, clientY: 10, pointerType }));
  document.dispatchEvent(pointer('pointermove', at + ms / 2, { clientX: x, clientY: y, pointerType }));
  document.dispatchEvent(pointer('pointerup', at + ms, { clientX: x, clientY: y, pointerType }));
}

const menuLabels = () =>
  [...document.querySelectorAll('.context-menu:not(.submenu) > .menu-item .label')].map((l) => l.textContent);

const menuItem = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('.context-menu > .menu-item')].find(
    (b) => b.querySelector('.label')?.textContent === label,
  )!;

afterEach(() => {
  document.querySelectorAll('.context-menu').forEach((menu) => menu.remove());
  vi.unstubAllGlobals();
});

describe("an object's menu offers its settings", () => {
  it('lists "Chart Settings…" first for one picked chart, and opens them', () => {
    const { state, grid, tab, openObjects } = setup([shape('c', 'chart'), shape('r', 'rect')]);
    state.objectSelection.select(tab, ['c']);
    objectNode(grid, 'c').dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    );
    const settings = t('objectMenu.settings', { kind: t('object.kind.chart') });
    expect(menuLabels()[0]).toBe(settings);
    expect(menuLabels()[1]).toBe(t('menu.edit.cut'));
    menuItem(settings).click();
    expect(openObjects).toHaveBeenCalledWith(true, true);
  });

  it('leaves it out when more than one object is picked', () => {
    const { state, grid, tab } = setup([shape('c', 'chart'), shape('r', 'rect')]);
    state.objectSelection.select(tab, ['c', 'r']);
    objectNode(grid, 'r').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(menuLabels()[0]).toBe(t('menu.edit.cut'));
  });
});

describe('a touch press held still on an object', () => {
  it('opens the object menu when it lifts, with the pressed object picked', () => {
    const { state, grid, tab } = setup([shape('c', 'chart')]);
    pressAndLift(grid, 'c', 450);
    expect(state.objectSelection.selected(tab)).toEqual(['c']);
    expect(menuLabels()[0]).toBe(t('objectMenu.settings', { kind: t('object.kind.chart') }));
  });

  it('cancels the press, so no mouse events follow to close the menu, but not a mouse press', () => {
    const { grid } = setup([shape('r', 'rect')]);
    const down = (pointerType: string) => {
      const event = pointer('pointerdown', (clock += 5000), { clientX: 10, clientY: 10, pointerType });
      objectNode(grid, 'r').dispatchEvent(event);
      document.dispatchEvent(pointer('pointerup', clock + 50, { clientX: 10, clientY: 10, pointerType }));
      return event.defaultPrevented;
    };
    expect(down('touch')).toBe(true);
    expect(down('pen')).toBe(true);
    expect(down('mouse')).toBe(false);
  });

  it('keeps a trembling finger from moving the object', () => {
    const { grid, tab, doc } = setup([shape('r', 'rect')]);
    const before = grid.objectPosition(tab, doc.objects[0]);
    pressAndLift(grid, 'r', 450, 16, 14);
    expect(grid.objectPosition(tab, doc.objects[0])).toEqual(before);
    expect(menuLabels()).not.toHaveLength(0);
  });

  it('opens no menu for a quick tap, a drag, or a mouse held still', () => {
    const { grid, tab, doc } = setup([shape('r', 'rect')]);
    pressAndLift(grid, 'r', 120);
    expect(menuLabels()).toHaveLength(0);
    const before = grid.objectPosition(tab, doc.objects[0]);
    pressAndLift(grid, 'r', 600, 60, 40);
    expect(menuLabels()).toHaveLength(0);
    expect(grid.objectPosition(tab, doc.objects[0])).not.toEqual(before);
    pressAndLift(grid, 'r', 600, 10, 10, 'mouse');
    expect(menuLabels()).toHaveLength(0);
  });
});

describe('the bar under a picked object on a phone held upright', () => {
  const phone = () =>
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('43.75em'), media: query }));
  const barLabels = (grid: Grid) =>
    [...grid.element.querySelectorAll('.sheet-object-bar button')].map((b) => b.getAttribute('aria-label'));

  it('offers Settings under a chart or a picture, and after the tools under a shape', () => {
    phone();
    const { state, grid, tab, openObjects } = setup([
      shape('c', 'chart'),
      shape('r', 'rect'),
      shape('k', 'rect', { lockEdit: true }),
    ]);
    state.objectSelection.select(tab, ['c']);
    expect(barLabels(grid)).toEqual([t('objectBar.settings')]);
    grid.element.querySelector<HTMLButtonElement>('.sheet-object-bar button')!.click();
    expect(openObjects).toHaveBeenCalledWith(true, true);
    state.objectSelection.select(tab, ['r']);
    expect(barLabels(grid)).toEqual([
      t('panel.objects.fill'),
      t('panel.objects.stroke'),
      t('objectBar.text'),
      t('objectBar.settings'),
    ]);
    state.objectSelection.select(tab, ['k']);
    expect(barLabels(grid)).toEqual([t('objectBar.settings')]);
  });

  it('is not there for a chart on a wider screen, where the settings open by themselves', () => {
    const { state, grid, tab } = setup([shape('c', 'chart')]);
    state.objectSelection.select(tab, ['c']);
    expect(grid.element.querySelector('.sheet-object-bar')).toBeNull();
  });
});
