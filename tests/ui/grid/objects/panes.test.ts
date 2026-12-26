// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Objects over rows and columns that stay in place, and the editor of a cell in them, while the grid is scrolled. */
import { beforeEach, describe, expect, it } from 'vitest';
import { Commands, type UiPort } from '../../../../src/app/commands';
import { AppState } from '../../../../src/app/state';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { SheetObject } from '../../../../src/core/workbook/sheet/objects';
import { Grid } from '../../../../src/ui/grid';

beforeEach(() => {
  document.body.textContent = '';
});

const box = (id: string, row: number, col: number, own: Partial<SheetObject> = {}): SheetObject => ({
  ...{ id, name: id, kind: 'rect', row, col, dx: 0, dy: 0, width: 60, height: 20 },
  ...own,
});

/** A grid of 40 by 12 cells of 24 by 100 pixels, whose first cells say something. */
function open(objects: SheetObject[], freeze: { rows: number; cols: number } | null) {
  const state = new AppState();
  const commands = new Commands(state, {} as UiPort, document);
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  const doc = RsfDocument.empty('t.rsf', 40, 12);
  doc.setCell(0, 0, 'Title');
  doc.setObjectsOn(undefined, objects);
  const tab = state.addTab('t.rsf', doc, null);
  tab.colWidths = Array.from({ length: 12 }, () => 100);
  if (freeze) state.setTabFreeze(tab, freeze);
  document.body.append(grid.element);
  state.subscribe(() => grid.refresh());
  grid.refresh();
  const canvas = grid.element.querySelector<HTMLElement>('.vgrid-canvas')!;
  const scroll = (top: number, left: number): void => {
    grid.element.scrollTop = top;
    grid.element.scrollLeft = left;
    grid.element.dispatchEvent(new Event('scroll'));
  };
  /** The objects drawn in a pane, each with where it is in it. */
  const inPane = (side: string): string[] =>
    [...canvas.querySelectorAll<HTMLElement>(`.pinned-${side} .sheet-object`)].map(
      (node) => `${node.dataset.objectId} ${node.style.left} ${node.style.top}`,
    );
  const shown = (side: string): boolean => !canvas.querySelector<HTMLElement>(`.pinned-${side}`)!.hidden;
  return { state, tab, doc, grid, canvas, scroll, inPane, shown };
}

describe('objects over the cells that stay in place', () => {
  it('are drawn again there, each where it is over them', () => {
    const { canvas, inPane } = open(
      [
        ...[box('corner', 0, 0), box('top', 1, 4), box('left', 10, 0), box('cells', 10, 4)],
        // From a pinned column to one that is not, and from a pinned row to one that is not.
        ...[box('across', 0, 1, { width: 150 }), box('down', 1, 5, { height: 70 })],
      ],
      { rows: 2, cols: 2 },
    );
    const main = canvas.querySelectorAll('.sheet-objects > .sheet-object');
    expect([...main].map((node) => (node as HTMLElement).dataset.objectId)).toEqual([
      ...['corner', 'top', 'left', 'cells', 'across', 'down'],
    ]);
    const head = parseFloat((main[0] as HTMLElement).style.left);
    expect(inPane('corner')).toEqual(['corner 0px 0px', 'across 100px 0px']);
    expect(inPane('top')).toEqual([
      `top ${head + 400}px 24px`,
      `across ${head + 100}px 0px`,
      `down ${head + 500}px 24px`,
    ]);
    expect(inPane('left')).toEqual(['corner 0px 24px', 'left 0px 264px', 'across 100px 24px']);
    // Copies are for the eye and the pointer only.
    expect(canvas.querySelector('.pinned-top')!.getAttribute('aria-hidden')).toBe('true');
    expect(canvas.querySelector('.pinned-top .sheet-object[tabindex]')).toBeNull();
  });

  it('are drawn there when only turning them brings them there', () => {
    const turned = { width: 100, height: 20, rotation: 90 };
    const { inPane } = open([box('flat', 2, 4), box('turned', 3, 4, turned)], { rows: 2, cols: 0 });
    expect(inPane('top')).toHaveLength(1);
    expect(inPane('top')[0]).toContain('turned');
  });

  it('are drawn once where nothing is frozen, though the first row stays in sight', () => {
    const { canvas, shown } = open([box('title', 0, 0)], null);
    expect(canvas.querySelectorAll('.sheet-object')).toHaveLength(1);
    expect(['top', 'left', 'corner'].map(shown)).toEqual([false, false, false]);
  });

  it('tell the styles which way the grid is scrolled, which is when something is covered', () => {
    const { canvas, scroll } = open([box('top', 0, 4)], { rows: 1, cols: 1 });
    const classes = (): string[] => [...canvas.classList].filter((name) => name.startsWith('scrolled'));
    const end = (): string =>
      canvas.querySelector<HTMLElement>('.sheet-object-panes')!.style.getPropertyValue('--pinned-end');
    expect(classes()).toEqual([]);
    const start = parseFloat(end());
    scroll(30, 0);
    expect(classes()).toEqual(['scrolled-down']);
    scroll(30, 45);
    expect(classes()).toEqual(['scrolled-down', 'scrolled-right']);
    expect(parseFloat(end())).toBe(start + 45);
    scroll(0, 0);
    expect(classes()).toEqual([]);
  });

  it('are picked there, and moved by what the pointer passes and what is scrolled', () => {
    const { state, tab, doc, canvas, scroll } = open([box('top', 0, 4)], { rows: 1, cols: 0 });
    scroll(240, 0);
    const copy = canvas.querySelector<HTMLElement>('.pinned-top .sheet-object')!;
    const at = (type: string, target: EventTarget, y: number): void => {
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: 500, clientY: y }));
    };
    // The headings and the pinned row are 48 pixels high.
    at('pointerdown', copy, 30);
    expect(state.objectSelection.selected(tab)).toEqual(['top']);
    at('pointermove', document, 78);
    at('pointerup', document, 78);
    // Two rows down, and the ten that are scrolled.
    expect(doc.objects[0]).toMatchObject({ row: 12, col: 4 });
  });
});

describe('the editor of a cell in a row that stays in place', () => {
  it('is over that row, and the one of another cell is not', () => {
    const { canvas, grid, state, tab } = open([], { rows: 1, cols: 0 });
    const edit = (row: number): boolean => {
      state.setSelection(tab, { row, col: 0 });
      grid.focusGrid();
      const cell = canvas.querySelector<HTMLElement>(`.vcell[data-row="${row}"][data-col="0"]`)!;
      cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      expect(canvas.querySelector('.cell-editor')).not.toBeNull();
      return canvas.classList.contains('sink-pinned');
    };
    expect(edit(0)).toBe(true);
    expect(edit(3)).toBe(false);
  });
});

describe('a text on the cells themselves', () => {
  it('is black where the cell has a light fill, and has the color of the theme elsewhere', () => {
    const plain = { fill: 'none', stroke: 'none', text: 'Yes' } as const;
    const { canvas, doc, grid } = open(
      [
        ...[box('light', 3, 1, plain), box('dark', 4, 1, plain), box('none', 5, 1, plain)],
        box('own', 3, 1, { ...plain, textColor: '#ff0000' }),
      ],
      null,
    );
    doc.setCellStyleOn(undefined, 3, 1, { backgroundColor: '#ffffff' });
    doc.setCellStyleOn(undefined, 4, 1, { backgroundColor: '#202020' });
    grid.refresh();
    const color = (id: string): string =>
      canvas.querySelector<HTMLElement>(`[data-object-id="${id}"] .sheet-object-text`)!.style.color;
    expect(['light', 'dark', 'none', 'own'].map(color)).toEqual(['rgb(0, 0, 0)', '', '', 'rgb(255, 0, 0)']);
  });
});
