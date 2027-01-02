// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The automatic alignment on the grid: in a CSV, numbers and dates
 * sit on the right and text on the left, for display only; the file's bytes
 * do not change. Typing over a cell moves it to its new value's side.
 */
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { Grid } from '../../../src/ui/grid';
import { doc } from '../../support/helpers';

function setup(csv: string) {
  const state = new AppState();
  const ui = new Proxy({} as UiPort, { get: () => vi.fn(async () => null) });
  const commands = new Commands(state, ui, document);
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  document.body.replaceChildren(grid.element);
  state.subscribe((e) => (e === 'selection' ? grid.refreshSelection() : grid.refresh()));
  const tab = state.addTab('s.csv', doc(csv), null);
  grid.refresh();
  return { state, grid, tab };
}

const sides = (grid: Grid, row: number): string[] =>
  [...grid.element.querySelectorAll<HTMLElement>(`[data-row="${row}"][data-col]`)].map(
    (cell) => cell.style.textAlign,
  );

describe('automatic alignment in a CSV', () => {
  it('puts numbers and dates on the right and text on the left', () => {
    const { grid, tab } = setup('Item,Qty,Due\napple,12,2026-12-08\npear,-3.5,soon\n');
    // A header sits over the values it names.
    expect(sides(grid, 0)).toEqual(['', 'right', '']);
    expect(sides(grid, 1)).toEqual(['', 'right', 'right']);
    expect(sides(grid, 2)).toEqual(['', 'right', '']);
    // Display only: nothing in the file is edited.
    expect((tab.doc as LosslessDocument).listEdits()).toEqual([]);
  });

  it('moves a cell to its new value side when it is typed over', () => {
    const { state, grid, tab } = setup('a,b\n1,x\n');
    expect(sides(grid, 1)).toEqual(['right', '']);
    state.editCell(tab, 1, 0, 'one');
    state.editCell(tab, 1, 1, '7');
    grid.refresh();
    expect(sides(grid, 1)).toEqual(['', 'right']);
  });
});
