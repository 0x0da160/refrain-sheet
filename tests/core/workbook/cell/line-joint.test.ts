// SPDX-License-Identifier: MIT
/** Where the lines around cells meet, and what joins them there. */
import { describe, expect, it } from 'vitest';
import { type CellLines, lineJoints } from '../../../../src/core/workbook/cell/line-joint';
import type { BorderSideValue } from '../../../../src/core/workbook/cell/style';

const line = (more: Partial<BorderSideValue> = {}): BorderSideValue => ({
  color: '#000000',
  lineStyle: 'solid',
  width: 'thin',
  ...more,
});
const thick = line({ width: 'thick' });
const double = line({ width: 'thick', lineStyle: 'double' });
const dashed = line({ lineStyle: 'dashed' });

/** The four cells round the top left corner of a box: its lines are those of the cells over it and before it. */
const cornerOf = (own: BorderSideValue): ReturnType<typeof lineJoints> =>
  lineJoints(1, [null, { borderBottom: own }], [{ borderRight: own }]);

describe('the lines around cells, where they meet', () => {
  it('fills the corner of a box in the cell that has neither of its lines', () => {
    const at = { at: 'bottom', from: 0, to: 0, color: '#000000', on: true };
    expect(cornerOf(line())).toEqual([{ ...at, width: 1, height: 1, double: [] }]);
    expect(cornerOf(thick)).toEqual([{ ...at, width: 3, height: 3, double: [] }]);
    // Of a double line the corner stays open on the inside.
    expect(cornerOf(double)).toMatchObject([{ width: 3, height: 3, double: ['borderTop', 'borderLeft'] }]);
    // Dashes meet in one.
    expect(cornerOf(dashed)).toMatchObject([{ width: 1, height: 1, double: [] }]);
  });

  it('leaves the corner to a cell that has both lines itself', () => {
    const both: CellLines = { borderRight: thick, borderBottom: thick };
    expect(lineJoints(1, [both, null], [null])).toEqual([]);
    expect(lineJoints(2, [both, both, null], [both, both])).toEqual([]);
  });

  it('covers a corner that two lines of one cell share by halves with the stronger one', () => {
    const cell: CellLines = { borderRight: line({ color: '#999999' }), borderBottom: thick };
    expect(lineJoints(1, [cell, null], [])).toMatchObject([
      { width: 1, height: 3, color: '#000000', double: [] },
    ]);
  });

  it('runs along a line over the gridlines in one piece, as far as the line stays the same', () => {
    const under = (own: BorderSideValue): CellLines => ({ borderBottom: own });
    expect(lineJoints(4, [under(line()), under(line()), under(line()), under(line())], [])).toEqual([
      { at: 'bottom', from: 0, to: 3, width: 1, height: 1, color: '#000000', double: [], on: false },
    ]);
    const red = line({ color: '#cc0000' });
    expect(lineJoints(4, [under(line()), under(line()), under(red), under(red)], [])).toMatchObject([
      { from: 0, to: 1, color: '#000000' },
      { from: 2, to: 3, color: '#cc0000' },
    ]);
    expect(lineJoints(2, [under(double), under(double)], [])).toMatchObject([
      { from: 0, to: 1, height: 3, double: ['borderBottom'] },
    ]);
  });

  it('goes over the gridline a line down crosses, and not past its end', () => {
    expect(lineJoints(1, [{ borderRight: thick }], [{ borderRight: thick }])).toMatchObject([
      { width: 3, height: 1 },
    ]);
    expect(lineJoints(1, [{ borderRight: double }], [])).toMatchObject([{ double: ['borderRight'] }]);
    // It only starts under this row: there is nothing to join.
    expect(lineJoints(1, [{ borderTop: null }], [{ borderRight: thick }])).toEqual([]);
  });

  it('leaves the gaps of a line of dashes alone', () => {
    const dash = line({ lineStyle: 'dashed', dash: 'dashDot' });
    expect(lineJoints(2, [{ borderBottom: dash }, { borderBottom: dash }], [])).toEqual([]);
    expect(lineJoints(1, [{ borderRight: dashed }], [{ borderRight: dashed }])).toEqual([]);
  });

  it('joins the lines at the top and the left of a sheet, which are those of its first cells', () => {
    const first: CellLines = { borderTop: thick, borderLeft: thick };
    expect(lineJoints(2, [first, { borderTop: thick }], [{ borderLeft: thick }])).toMatchObject([
      { at: 'top', from: 0, to: 1, height: 3 },
      { at: 'left', width: 3, height: 1 },
    ]);
  });
});
