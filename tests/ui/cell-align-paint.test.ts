// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A cell's alignment reaches the grid cell, in a single-line and a wrapped
 * (flex) row alike; a cell with none follows its value. A light fill is
 * marked, so the dark theme can put dark text on it.
 */
import { describe, expect, it } from 'vitest';
import { RsfDocument } from '../../src/core/workbook/rsf-document';
import { paintCellStyle } from '../../src/ui/grid/cell-paint';

describe('cell alignment on the grid', () => {
  it('sets text-align and justify-content, and clears them when the alignment is removed', () => {
    const book = RsfDocument.empty('book.rsf', 2, 2, 'Sheet1');
    book.setCellStyleOn(undefined, 0, 0, { horizontalAlign: 'right' });
    const cell = document.createElement('div');
    paintCellStyle(cell, book, 0, 0);
    expect(cell.style.textAlign).toBe('right');
    expect(cell.style.justifyContent).toBe('flex-end');
    book.setCellStyleOn(undefined, 0, 0, null);
    paintCellStyle(cell, book, 0, 0);
    expect(cell.style.textAlign).toBe('');
    expect(cell.style.justifyContent).toBe('');
  });

  it('puts a number or a date on the right, and TRUE/FALSE or an error in the middle, when the cell sets none', () => {
    const book = RsfDocument.empty('book.rsf', 1, 7, 'Sheet1');
    ['Item', '12', '=A1&"x"', '=2*3', '2026-12-08', '=1>0', '=1/0'].forEach((v, c) => book.setCell(0, c, v));
    const sides = [0, 1, 2, 3, 4, 5, 6].map((c) => {
      const cell = document.createElement('div');
      paintCellStyle(cell, book, 0, c);
      return cell.style.textAlign;
    });
    expect(sides).toEqual(['', 'right', '', 'right', 'right', 'center', 'center']);
    // An alignment of its own wins, the left too.
    book.setCellStyleOn(undefined, 0, 1, { horizontalAlign: 'left' });
    const cell = document.createElement('div');
    cell.style.textAlign = 'right';
    paintCellStyle(cell, book, 0, 1);
    expect(cell.style.textAlign).toBe('');
    expect(cell.style.justifyContent).toBe('');
  });
});

describe('a fill on the grid', () => {
  it('is marked as light where dark text reads better on it, whichever way the cell got it', () => {
    const book = RsfDocument.empty('book.rsf', 1, 4, 'Sheet1');
    book.setCell(0, 2, '5');
    book.setCellStyleOn(undefined, 0, 0, { backgroundColor: '#c6efce' });
    book.setCellStyleOn(undefined, 0, 1, { backgroundColor: '#1f4e78' });
    book.setConditionalFormatsOn(undefined, [
      {
        top: 0,
        left: 2,
        bottom: 0,
        right: 2,
        rule: {
          kind: 'cellValue',
          operator: 'greaterThan',
          value1: '1',
          style: { backgroundColor: '#ffeb9c' },
        },
      },
    ]);
    const marked = [0, 1, 2, 3].map((c) => {
      const cell = document.createElement('div');
      paintCellStyle(cell, book, 0, c);
      return cell.classList.contains('light-fill');
    });
    expect(marked).toEqual([true, false, true, false]);
  });
});
