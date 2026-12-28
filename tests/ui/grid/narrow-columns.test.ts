// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { sideInColumn } from '../../../src/core/workbook/cell/text-fit';
import { setCellWidth, textRoom } from '../../../src/ui/grid/narrow-columns';

const cellOf = (width: number, zoom = 1): HTMLElement => {
  const cell = document.createElement('div');
  setCellWidth(cell, width, zoom);
  return cell;
};
const sideOf = (cell: HTMLElement): string => cell.style.getPropertyValue('--cell-side');

describe('the width of a cell', () => {
  it('leaves the padding of a usual column alone', () => {
    const cell = cellOf(104);
    expect(cell.style.width).toBe('104px');
    expect(cell.classList.contains('narrow')).toBe(false);
    expect(sideOf(cell)).toBe('');
  });

  it('gives up padding in a column that has no room for it, down to none', () => {
    expect([28, 22, 16, 5].map((width) => sideOf(cellOf(width)))).toEqual(['6px', '3px', '0px', '0px']);
    expect(cellOf(5).style.width).toBe('5px');
  });

  it('never keeps more beside the text than the column is wide, at any zoom', () => {
    for (const zoom of [0.5, 1, 2]) {
      for (let width = 4; width < 60; width++) {
        const cell = cellOf(width, zoom);
        const side = cell.classList.contains('narrow') ? Number.parseFloat(sideOf(cell)) : 6;
        expect(2 * side * zoom + 1).toBeLessThanOrEqual(width);
      }
    }
  });

  it('is the same at another zoom, for a column that is as wide there', () => {
    expect(sideOf(cellOf(44, 2))).toBe(sideOf(cellOf(22)));
    expect(cellOf(80, 2).classList.contains('narrow')).toBe(false);
  });
});

describe('the room for the text of a cell', () => {
  it('is what the padding and the line leave, and more in a narrow column', () => {
    const usual = { chrome: 13 };
    expect(textRoom(usual, 104, 1)).toBe(91);
    expect(textRoom(usual, 22, 1)).toBe(22 - 1 - 2 * sideInColumn(22));
    expect(textRoom({ chrome: 25 }, 44, 2)).toBe(44 - 1 - 2 * 2 * sideInColumn(22));
  });
});
