// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The outer edge of a selected range: the marks go on the cells whose grid
 * lines are that edge, including the headers at the sheet's own edge.
 */
import { describe, expect, it } from 'vitest';
import { markRangeOutline } from '../../../src/ui/grid/range-outline';

/** A canvas with column headers, row headers and cells A1:D6. */
function grid(): HTMLElement {
  const canvas = document.createElement('div');
  const add = (data: Record<string, number>, name: string): void => {
    const cell = document.createElement('div');
    cell.id = name;
    for (const [key, value] of Object.entries(data)) cell.dataset[key] = String(value);
    canvas.append(cell);
  };
  for (let col = 0; col < 4; col++) add({ colhead: col }, `col${col}`);
  for (let row = 0; row < 6; row++) {
    add({ rowhead: row }, `row${row}`);
    for (let col = 0; col < 4; col++) add({ row, col }, `r${row}c${col}`);
  }
  return canvas;
}

const marked = (canvas: HTMLElement, name: string): string[] =>
  [...canvas.querySelectorAll(`.${name}`)].map((cell) => cell.id);

describe('markRangeOutline', () => {
  it('marks the lines round a range, inside and just before it', () => {
    const canvas = grid();
    markRangeOutline(canvas, { top: 2, left: 1, bottom: 3, right: 2 }, false);
    expect(marked(canvas, 'range-edge-below')).toEqual(['r1c1', 'r1c2', 'r3c1', 'r3c2']);
    expect(marked(canvas, 'range-edge-after')).toEqual(['r2c0', 'r2c2', 'r3c0', 'r3c2']);
  });

  it("uses the headers' lines at the sheet's first row and column", () => {
    const canvas = grid();
    markRangeOutline(canvas, { top: 0, left: 0, bottom: 1, right: 1 }, false);
    expect(marked(canvas, 'range-edge-below')).toEqual(['col0', 'col1', 'r1c0', 'r1c1']);
    expect(marked(canvas, 'range-edge-after')).toEqual(['row0', 'r0c1', 'row1', 'r1c1']);
  });

  it('clears the old marks, and marks no single cell and no sorted sheet', () => {
    const canvas = grid();
    const range = { top: 0, left: 0, bottom: 1, right: 1 };
    for (const [next, sorted] of [
      [null, false],
      [{ top: 2, left: 2, bottom: 2, right: 2 }, false],
      [range, true],
    ] as const) {
      markRangeOutline(canvas, range, false);
      markRangeOutline(canvas, next, sorted);
      expect(canvas.querySelector('.range-edge-below, .range-edge-after')).toBeNull();
    }
  });
});
