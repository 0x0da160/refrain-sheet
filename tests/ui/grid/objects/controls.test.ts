// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Buttons, checkboxes and the other parts of forms over the cells: how each is drawn and called, and that it does nothing. */
import { beforeEach, describe, expect, it } from 'vitest';
import { Commands, type UiPort } from '../../../../src/app/commands';
import { setLocale } from '../../../../src/app/i18n';
import { AppState } from '../../../../src/app/state';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { ObjectControl } from '../../../../src/core/workbook/sheet/controls';
import type { SheetObject } from '../../../../src/core/workbook/sheet/objects';
import { Grid } from '../../../../src/ui/grid';
import { ObjectsPanel } from '../../../../src/ui/objects-panel';

beforeEach(() => {
  document.body.textContent = '';
  setLocale('en');
});

const control = (type: ObjectControl['type'], own: Partial<SheetObject> = {}): SheetObject => ({
  ...{ id: type, name: `My ${type}`, kind: 'rect', row: 0, col: 0, dx: 0, dy: 0, width: 100, height: 24 },
  ...{ fill: 'none', stroke: 'none', control: { type }, lockEdit: true },
  ...own,
});

function open(objects: SheetObject[]) {
  const state = new AppState();
  const commands = new Commands(state, {} as UiPort, document);
  const grid = new Grid(state, commands);
  const doc = RsfDocument.empty('t.rsf', 6, 4);
  doc.setObjectsOn(undefined, objects);
  const tab = state.addTab('t.rsf', doc, null);
  const panel = new ObjectsPanel(state, commands, grid);
  document.body.append(grid.element, panel.element);
  state.subscribe(() => panel.render());
  grid.refresh();
  const node = (id: string): HTMLElement =>
    grid.element.querySelector<HTMLElement>(`[data-object-id="${id}"]`)!;
  return { state, tab, doc, panel, node };
}

const count = (node: Element, selector: string): number => node.querySelectorAll(`svg ${selector}`).length;

describe('a control over the cells', () => {
  it('is drawn as what it is, and as chosen or not', () => {
    const marks = (type: 'checkbox' | 'radio'): SheetObject[] => [
      control(type, { id: `${type}-off` }),
      control(type, { id: `${type}-on`, control: { type, state: 'on' } }),
      control(type, { id: `${type}-mixed`, control: { type, state: 'mixed' } }),
    ];
    const { node } = open([...marks('checkbox'), ...marks('radio'), control('group', { text: 'Kind' })]);
    expect([count(node('checkbox-off'), 'rect'), count(node('checkbox-off'), 'path')]).toEqual([1, 0]);
    expect([count(node('checkbox-on'), 'rect'), count(node('checkbox-on'), 'path')]).toEqual([1, 1]);
    expect(count(node('checkbox-mixed'), 'rect')).toBe(2);
    expect(count(node('radio-off'), 'circle')).toBe(1);
    expect(count(node('radio-on'), 'circle')).toBe(2);
    // The frame leaves a gap for its label.
    const frame = node('group').querySelector('svg path')!.getAttribute('d')!;
    expect(frame.match(/[ML]/g)).toHaveLength(6);
    expect(node('group').textContent).toBe('Kind');
  });

  it('has its arrows, whichever way it lies', () => {
    const tall = { width: 20, height: 100 };
    const { node } = open([
      control('dropdown', { fill: '#ffffff', stroke: '#8c8c8c', text: 'One' }),
      control('spinner'),
      control('scrollbar'),
      control('scrollbar', { id: 'tall', ...tall }),
      control('button', { fill: '#f0f0f0', stroke: '#8c8c8c', text: 'Run' }),
    ]);
    const arrows = (id: string): number => count(node(id), 'path');
    expect(['dropdown', 'spinner', 'scrollbar', 'tall', 'button'].map(arrows)).toEqual([1, 2, 2, 2, 0]);
    const last = (id: string): Element => [...node(id).querySelectorAll('svg rect')].pop()!;
    // The arrow at the end: on the right, or at the bottom.
    expect([last('scrollbar').getAttribute('x'), last('scrollbar').getAttribute('y')]).toEqual([
      '76.5',
      '0.5',
    ]);
    expect([last('tall').getAttribute('x'), last('tall').getAttribute('y')]).toEqual(['0.5', '80.5']);
    expect(node('button').textContent).toBe('Run');
  });

  it('is called by its name, and by its state where it has one', () => {
    const { node } = open([
      control('button'),
      control('checkbox', { control: { type: 'checkbox', state: 'on' } }),
      control('radio'),
    ]);
    expect(['button', 'checkbox', 'radio'].map((id) => node(id).getAttribute('aria-label'))).toEqual([
      ...['My button', 'My checkbox (selected)', 'My radio (not selected)'],
    ]);
  });

  it('stays as it is when it is pressed twice, and has no settings of a figure', () => {
    const { state, tab, doc, node, panel } = open([control('checkbox', { text: 'Yes' })]);
    const before = doc.objects;
    for (let i = 0; i < 2; i++) {
      for (const type of ['pointerdown', 'pointerup']) {
        node('checkbox').dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));
      }
    }
    expect(state.objectSelection.selected(tab)).toEqual(['checkbox']);
    expect(document.querySelector('.sheet-object-text-field')).toBeNull();
    expect(doc.objects).toEqual(before);
    expect(panel.element.querySelector('[data-focus-key="shape"]')).toBeNull();
    expect(panel.element.textContent).toContain('Checkbox');
  });
});
