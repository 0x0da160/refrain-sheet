// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The small bar under one picked shape (D-53): Fill, Line and Text, shown
 * only when it can change something, each change one undo step.
 */
import { describe, expect, it, vi } from 'vitest';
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
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  document.body.replaceChildren(grid.element);
  state.subscribe((e) => (e === 'selection' ? grid.refreshSelection() : grid.refresh()));
  const doc = RsfDocument.empty('t.rsf', 20, 10);
  doc.setObjectsOn(undefined, objects);
  doc.markSaved();
  const tab = state.addTab('t.rsf', doc, null);
  grid.refresh();
  return { state, commands, grid, tab, doc };
}

const shape = (id: string, kind: SheetObject['kind'], extra: Partial<SheetObject> = {}) =>
  ({ id, name: id, kind, row: 0, col: 0, dx: 5, dy: 5, width: 60, height: 30, ...extra }) as SheetObject;

function bar(grid: Grid): HTMLElement | null {
  return grid.element.querySelector<HTMLElement>('.sheet-object-bar');
}

function labels(grid: Grid): string[] {
  return [...bar(grid)!.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')!);
}

/** Picks object `ids` the way a press or Tab does, and redraws. */
function pick(state: AppState, grid: Grid, ids: string[]): void {
  state.objectSelection.select(state.activeTab!, ids);
  grid.refresh();
}

describe('the small bar under a picked shape', () => {
  it('offers Fill, Line and Text under one picked rectangle, and only Line for a line', () => {
    const { state, grid } = setup([shape('a', 'rect'), shape('l', 'line')]);
    expect(bar(grid)).toBeNull();
    pick(state, grid, ['a']);
    expect(bar(grid)!.getAttribute('role')).toBe('toolbar');
    expect(bar(grid)!.getAttribute('aria-label')).toBe(t('objectBar.label'));
    expect(labels(grid)).toEqual([t('panel.objects.fill'), t('panel.objects.stroke'), t('objectBar.text')]);
    pick(state, grid, ['l']);
    expect(labels(grid)).toEqual([t('panel.objects.stroke')]);
    pick(state, grid, ['a', 'l']);
    expect(bar(grid)).toBeNull();
    pick(state, grid, []);
    expect(bar(grid)).toBeNull();
  });

  it('is not shown for a picture, a chart, a locked or hidden shape, or a read-only file', () => {
    const { state, grid, tab } = setup([
      shape('img', 'image'),
      shape('c', 'chart'),
      shape('k', 'rect', { lockEdit: true }),
      shape('h', 'rect', { hidden: true }),
      shape('r', 'rect'),
    ]);
    for (const id of ['img', 'c', 'k', 'h']) {
      pick(state, grid, [id]);
      expect(bar(grid), id).toBeNull();
    }
    state.setReadOnly(tab, true);
    pick(state, grid, ['r']);
    expect(bar(grid)).toBeNull();
  });

  it('sets the fill from a swatch in a popover, as one undo step', async () => {
    const { state, grid, tab, doc } = setup([shape('a', 'rect', { fill: '#ffffff' })]);
    pick(state, grid, ['a']);
    bar(grid)!
      .querySelector<HTMLButtonElement>(`[aria-label="${t('panel.objects.fill')}"]`)!
      .click();
    const popover = document.querySelector<HTMLElement>('.form-popover.color-popover')!;
    expect(popover.textContent).toContain(t('panel.objects.fill'));
    const red = [...popover.querySelectorAll<HTMLButtonElement>('.color-swatch')].find(
      (s) => s.dataset.color !== '#ffffff',
    )!;
    red.click();
    await vi.waitFor(() => expect(doc.objects[0].fill).toBe(red.dataset.color));
    expect(document.querySelector('.form-popover')).toBeNull();
    state.undo(tab);
    expect(doc.objects[0].fill).toBe('#ffffff');
  });

  it('takes the line away with the picker’s No line choice', () => {
    const { state, grid, doc } = setup([shape('a', 'ellipse', { stroke: '#000000' })]);
    pick(state, grid, ['a']);
    bar(grid)!
      .querySelector<HTMLButtonElement>(`[aria-label="${t('panel.objects.stroke')}"]`)!
      .click();
    const none = [...document.querySelectorAll<HTMLButtonElement>('.form-popover button')].find(
      (b) => b.textContent === t('panel.objects.stroke.none'),
    )!;
    none.click();
    return vi.waitFor(() => expect(doc.objects[0].stroke).toBe('none'));
  });

  it('starts typing on the shape from Text, and hides itself while the text is typed', () => {
    const { state, grid } = setup([shape('a', 'rect', { text: 'hi' })]);
    pick(state, grid, ['a']);
    bar(grid)!
      .querySelector<HTMLButtonElement>(`[aria-label="${t('objectBar.text')}"]`)!
      .click();
    const editor = grid.element.querySelector<HTMLElement>('.sheet-object-text-field')!;
    expect(editor.textContent).toBe('hi');
    expect(bar(grid)).toBeNull();
  });

  it('keeps a press on the bar from reaching the shape or the cells', () => {
    const { state, grid } = setup([shape('a', 'rect')]);
    pick(state, grid, ['a']);
    const outside = vi.fn();
    grid.element.addEventListener('pointerdown', outside);
    bar(grid)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    expect(outside).not.toHaveBeenCalled();
    expect(state.objectSelection.selected(state.activeTab!)).toEqual(['a']);
  });

  it('has the link of an object, also of a picture and of one that may not be changed', () => {
    const link = { target: 'https://example.com/a' };
    const { state, commands, grid, tab } = setup([
      shape('a', 'rect', { link: { target: '#Sheet1!B2', tip: 'Down' } }),
      shape('img', 'image', { link }),
      shape('k', 'rect', { link, lockEdit: true }),
      shape('x', 'line', { link: { target: 'file:///C:/x.xlsx' }, lockEdit: true }),
    ]);
    const goal = (): HTMLElement => bar(grid)!.querySelector<HTMLElement>('.cell-link-goal')!;
    const edits = [t('linkBar.edit'), t('linkBar.remove')];
    pick(state, grid, ['a']);
    expect(labels(grid).slice(-2)).toEqual(edits);
    expect(goal().textContent).toBe('Sheet1!B2');
    const tooltip = grid.element.querySelector<HTMLElement>('[data-object-id="a"]')!.dataset.tooltip;
    expect(tooltip).toBe(`Down\n${t('grid.linkTitle', { target: 'Sheet1!B2' })}`);

    pick(state, grid, ['img']);
    expect(labels(grid)).toEqual(edits);
    expect(goal().getAttribute('href')).toBe(link.target);
    expect(goal().getAttribute('rel')).toBe('noopener noreferrer');
    pick(state, grid, ['k']);
    expect(labels(grid)).toEqual([]);
    expect(goal().getAttribute('href')).toBe(link.target);
    // One that is not opened is there to be read.
    pick(state, grid, ['x']);
    expect(goal().tagName).toBe('SPAN');

    state.setReadOnly(tab, true);
    pick(state, grid, ['a']);
    expect(labels(grid).filter((label) => edits.includes(label))).toEqual([]);
    const run = vi.spyOn(commands, 'run');
    goal().click();
    expect(run).toHaveBeenCalledWith('insert.openLink');
  });
});
