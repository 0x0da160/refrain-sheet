// SPDX-License-Identifier: MIT
/** Text that goes on over the blank cells beside its own. */
import { describe, expect, it } from 'vitest';
import type { CellStyle, HorizontalAlign } from '../../../../src/core/workbook/cell/style';
import { type SpillRow, spillsIn } from '../../../../src/core/workbook/cell/text-spill';

type Look = CellStyle & { number?: true };

/** A row of columns 50 px wide, 10 px for a character. An empty text is a blank cell. */
function rowOf(cells: ReadonlyArray<string | readonly [string, Look]>, wraps = false): SpillRow {
  const at = (col: number): readonly [string, Look] | undefined => {
    const cell = cells[col];
    return typeof cell === 'string' ? [cell, {}] : cell;
  };
  return {
    blank: (col) => at(col)?.[0] === '',
    look: (col) => at(col)?.[1] ?? null,
    text: (col) => {
      const [shown, look] = at(col) ?? ['', {}];
      const align: HorizontalAlign = look.horizontalAlign ?? 'left';
      return shown === '' || look.number ? null : { shown, align };
    },
    width: () => 50,
    measure: (text) => text.length * 10,
    size: () => 12,
    chrome: () => 0,
    wraps,
  };
}

/** Which columns the texts cover: `[own, first, last]`. */
const covered = (row: SpillRow, from = 0, to = 6): number[][] =>
  spillsIn(row, from, to).map((spill) => [spill.col, spill.from, spill.to]);

describe('text beside blank cells', () => {
  it('goes over as many as it needs, and stops at one that is not blank', () => {
    expect(covered(rowOf(['twelve chars', '', '', '', '', '']))).toEqual([[0, 0, 2]]);
    expect(covered(rowOf(['twelve chars', '', 'x', '', '', '']))).toEqual([[0, 0, 1]]);
    expect(covered(rowOf(['twelve chars', 'x', '', '', '', '']))).toEqual([]);
    expect(covered(rowOf(['short', '', '', '', '', '']))).toEqual([]);
  });

  it('goes the way it is aligned: left, right, or both', () => {
    const cells = (horizontalAlign: HorizontalAlign) =>
      rowOf(['', '', ['twelve chars', { horizontalAlign }], '', '', '']);
    expect(covered(cells('left'))).toEqual([[2, 2, 4]]);
    expect(covered(cells('right'))).toEqual([[2, 0, 2]]);
    expect(covered(cells('center'))).toEqual([[2, 1, 3]]);
  });

  it('stays in its cell when that lays it out in another way', () => {
    const looks: Look[] = [
      { number: true },
      { wrap: true },
      { shrink: true },
      { rotation: 45 },
      { spread: 'fill' },
      { spread: 'justify' },
    ];
    for (const look of looks) {
      expect(covered(rowOf([['twelve chars', look], '', '', '', '', '']))).toEqual([]);
    }
    expect(covered(rowOf(['twelve chars', '', '', '', '', ''], true))).toEqual([]);
    expect(covered(rowOf([['twelve chars', { wrap: false }], '', '', '', '', ''], true))).toEqual([
      [0, 0, 2],
    ]);
    expect(covered(rowOf(['two\nlines of it', '', '', '', '', '']))).toEqual([]);
  });

  it('is centered over the cells that say so, however short', () => {
    const across: Look = { spread: 'across' };
    const row = rowOf([['Title', across], ['', across], ['', across], '', '', '']);
    expect(spillsIn(row, 0, 6)).toEqual([{ col: 0, from: 0, to: 2, align: 'center' }]);
  });

  it('reaches into the window from outside it, from both sides', () => {
    const right: Look = { horizontalAlign: 'right' };
    const row = rowOf(['a text of 25 characters it', '', '', '', '', '', ['twelve chars', right]]);
    expect(covered(row, 2, 5)).toEqual([
      [0, 0, 5],
      [6, 4, 6],
    ]);
    // Away from both, nothing covers the window.
    expect(covered(rowOf(['twelve chars', '', '', '', '', '', '']), 4, 6)).toEqual([]);
  });
});
