// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * With Wrap Long Cell Text off, the inline cell editor widens to the right as
 * its text outgrows the cell (see `EditSession.editorWidth`): a whole column
 * at a time, up to the right edge of the visible grid. With wrapping on, it
 * keeps the cell's width and the row grows instead.
 *
 * jsdom performs no layout, so a 10px-per-character measurer is injected and
 * each cell reports the box its column would have: the row numbers take the
 * first 40px and every column is `COL_WIDTH` wide.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { COL_WIDTH, Grid } from '../../../src/ui/grid';
import { doc } from '../../support/helpers';

const CHAR = 10;
const measure = (text: string): number => text.length * CHAR;
const ROW_NUMBERS = 40;
const GRID_WIDTH = 900;

function setup(wrap: boolean) {
  const state = new AppState();
  // No test here opens a dialog, so the UI port is never called.
  const commands = new Commands(state, {} as UiPort, document);
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 520, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: GRID_WIDTH, configurable: true });
  document.body.append(grid.element);
  state.subscribe((event) => (event === 'selection' ? grid.refreshSelection() : grid.refresh()));
  state.setWrapCells(wrap);
  grid.setTextMeasurer(measure);
  const tab = state.addTab('t.csv', doc('a,b,c,d,e,f,g,h,i,j\n1,2,3,4,5,6,7,8,9,10\n'), null);
  grid.refresh();
  return { state, grid, tab };
}

function typeInEditor(grid: Grid, text: string): HTMLTextAreaElement {
  const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
  input.value = text;
  input.dispatchEvent(new Event('input'));
  return input;
}

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  const zero = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const col = (this as HTMLElement).dataset?.col;
    if (col === undefined) {
      return { ...zero, toJSON: () => zero } as DOMRect;
    }
    const left = ROW_NUMBERS + Number(col) * COL_WIDTH;
    const box = { ...zero, x: left, left, right: left + COL_WIDTH, width: COL_WIDTH, height: 24, bottom: 24 };
    return { ...box, toJSON: () => box } as DOMRect;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the cell editor with Wrap Long Cell Text off', () => {
  it('keeps the cell width while the text fits', () => {
    const { grid, tab } = setup(false);
    grid.openEditor(tab, 0, 0, null);
    const input = typeInEditor(grid, 'short');
    expect(input.classList.contains('nowrap')).toBe(true);
    expect(input.style.width).toBe(`${COL_WIDTH}px`);
  });

  it('widens a whole column at a time as the text grows', () => {
    const { grid, tab } = setup(false);
    grid.openEditor(tab, 0, 0, null);
    // 15 characters: 150px + caret room no longer fit one column.
    expect(typeInEditor(grid, 'x'.repeat(15)).style.width).toBe(`${COL_WIDTH * 2}px`);
    expect(typeInEditor(grid, 'x'.repeat(25)).style.width).toBe(`${COL_WIDTH * 3}px`);
    // Shrinks back as the text gets shorter.
    expect(typeInEditor(grid, 'x').style.width).toBe(`${COL_WIDTH}px`);
  });

  it('measures the longest line of a multi-line value', () => {
    const { grid, tab } = setup(false);
    grid.openEditor(tab, 0, 0, null);
    expect(typeInEditor(grid, `ab\n${'x'.repeat(15)}\ncd`).style.width).toBe(`${COL_WIDTH * 2}px`);
  });

  it('stops at the right edge of the visible grid', () => {
    const { grid, tab } = setup(false);
    grid.openEditor(tab, 0, 1, null);
    const left = ROW_NUMBERS + COL_WIDTH;
    expect(typeInEditor(grid, 'x'.repeat(200)).style.width).toBe(`${GRID_WIDTH - left}px`);
  });

  it('opens at its full width for a long value already in the cell', () => {
    const { state, grid, tab } = setup(false);
    state.editCell(tab, 0, 0, 'x'.repeat(25));
    grid.openEditor(tab, 0, 0, null);
    const input = grid.element.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    expect(input.style.width).toBe(`${COL_WIDTH * 3}px`);
  });

  it('drops the no-wrap look once the edit closes', () => {
    const { grid, tab } = setup(false);
    grid.openEditor(tab, 0, 0, null);
    const input = typeInEditor(grid, 'x'.repeat(25));
    grid.cancelEditing();
    expect(input.classList.contains('nowrap')).toBe(false);
    expect(input.classList.contains('cell-editor')).toBe(false);
  });
});

describe('the cell editor with Wrap Long Cell Text on', () => {
  it('keeps the cell width: the row grows instead', () => {
    const { grid, tab } = setup(true);
    grid.openEditor(tab, 0, 0, null);
    const input = typeInEditor(grid, 'x'.repeat(25));
    expect(input.classList.contains('nowrap')).toBe(false);
    expect(input.style.width).toBe(`${COL_WIDTH}px`);
  });
});
