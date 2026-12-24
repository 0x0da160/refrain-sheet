// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Where a cell-formatting popover opens (design system D-53): beside the
 * toolbar button or right-click menu that asked for it, else under the
 * active cell, else under the top left of the sheet when that cell is
 * scrolled out of view.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { noteInvoker, popoverPlacement } from '../../src/ui/anchored-popover';

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return new DOMRect(left, top, width, height);
}

function mountGrid(cellRect: DOMRect | null): void {
  const grid = document.createElement('div');
  grid.className = 'grid-container';
  grid.getBoundingClientRect = () => rect(40, 100, 800, 500);
  const canvas = document.createElement('div');
  canvas.className = 'vgrid-canvas';
  grid.append(canvas);
  if (cellRect) {
    const cell = document.createElement('div');
    cell.dataset.row = '3';
    cell.dataset.col = '2';
    cell.className = 'selected';
    cell.getBoundingClientRect = () => cellRect;
    canvas.append(cell);
  }
  document.body.append(grid);
}

describe('popoverPlacement', () => {
  afterEach(() => {
    document.body.textContent = '';
  });

  it('opens beside the control that asked for it', () => {
    mountGrid(rect(200, 220, 100, 24));
    noteInvoker({ kind: 'point', x: 5, y: 6 });
    expect(popoverPlacement()).toEqual({ kind: 'point', x: 5, y: 6 });
  });

  it('opens under the active cell when no control asked (the menu bar, a shortcut)', () => {
    mountGrid(rect(200, 220, 100, 24));
    const placement = popoverPlacement();
    expect(placement.kind).toBe('below');
    expect(placement.kind === 'below' && placement.rect).toMatchObject({ left: 200, top: 220, bottom: 244 });
  });

  it('opens under the top left of the sheet when the active cell is scrolled away', () => {
    mountGrid(rect(200, 900, 100, 24));
    const placement = popoverPlacement();
    expect(placement.kind === 'below' && placement.rect).toMatchObject({ left: 56, top: 100 });
  });
});
