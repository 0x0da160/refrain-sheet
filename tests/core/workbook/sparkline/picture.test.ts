// SPDX-License-Identifier: MIT
/** What the small charts in cells show: their points, bars, marks, limits and gaps. */
import { describe, expect, it } from 'vitest';
import { RsfDocument } from '../../../../src/core/rsf/document';
import { sparklinePicture } from '../../../../src/core/workbook/sparkline/picture';
import type { Sparklines } from '../../../../src/core/workbook/sparkline/rule';

function sheetOf(rows: ReadonlyArray<readonly string[]>): RsfDocument {
  const doc = RsfDocument.empty('b.rsf', rows.length + 2, 12);
  rows.forEach((row, r) => row.forEach((text, c) => doc.setCell(r, c, text)));
  return doc;
}
const at = (row: number, col: number) => ({ top: row, left: col, bottom: row, right: col });
/** Sparklines in L1 of the values in A1:E1. */
const line = (more: Partial<Sparklines> = {}): Sparklines => ({
  ...at(0, 11),
  source: '=A1:E1',
  kind: 'line',
  color: '#112233',
  ...more,
});
const shown = (doc: RsfDocument, own: Sparklines, row = own.top, col = own.left) =>
  sparklinePicture(doc, doc.activeSheet, own, row, col);

describe('a line in a cell', () => {
  it('goes through its values, evenly apart, from the smallest at the bottom to the largest at the top', () => {
    const doc = sheetOf([['1', '3', '2', '=A1*5', '1']]);
    expect(shown(doc, line())).toEqual({
      lines: [
        [
          [0, 1],
          [0.25, 0.5],
          [0.5, 0.75],
          [0.75, 0],
          [1, 1],
        ],
      ],
      dots: [],
      bars: [],
      axis: null,
      color: '#112233',
      width: 0.75,
    });
  });

  it('stands in the middle when all values are the same, and is a point when there is one', () => {
    expect(shown(sheetOf([['4', '4']]), line({ source: '=A1:B1' }))?.lines).toEqual([
      [
        [0, 0.5],
        [1, 0.5],
      ],
    ]);
    const one = shown(sheetOf([['4']]), line({ width: 2 }));
    expect([one?.lines, one?.dots, one?.width]).toEqual([[], [{ x: 0, y: 0.5, color: '#112233' }], 2]);
  });

  it('has nothing to show without a number, or without cells', () => {
    const doc = sheetOf([['', '', '=1/0']]);
    expect(shown(doc, line())).toBeNull();
    expect(shown(doc, line({ source: '=#REF!' }))).toBeNull();
    expect(shown(doc, line({ source: '=Gone!A1:B1' }))).toBeNull();
  });

  it('leaves a gap at a blank cell, goes over it, or takes it for 0; text is 0, an error blank', () => {
    const doc = sheetOf([['2', '2', '', '2', '2']]);
    expect(shown(doc, line())?.lines.map((part) => part.length)).toEqual([2, 2]);
    expect(shown(doc, line({ blanks: 'span' }))?.lines.map((part) => part.length)).toEqual([4]);
    expect(shown(doc, line({ blanks: 'zero' }))?.lines[0][2]).toEqual([0.5, 1]);
    const mixed = sheetOf([['2', 'x', '=NA()', '1', '2']]);
    expect(shown(mixed, line({ blanks: 'zero' }))?.lines).toEqual([
      [
        [0, 0],
        [0.25, 1],
      ],
      [
        [0.75, 0.5],
        [1, 0],
      ],
    ]);
  });

  it('marks points in the color of the first kind they are, and draws the axis only across 0', () => {
    const marks = { first: '#000001', high: '#000002', low: '#000003', negative: '#000004', all: '#000005' };
    const doc = sheetOf([['3', '3', '-1', '-2', '0']]);
    const picture = shown(doc, line({ marks, axis: '#000009' }));
    expect(picture?.dots.map(({ color }) => color.slice(-1))).toEqual(['1', '2', '4', '3', '5']);
    expect(picture?.axis).toEqual({ y: 0.6, color: '#000009' });
    expect(shown(sheetOf([['1', '2']]), line({ axis: '#000009' }))?.axis).toBeNull();
  });

  it('starts on the right when it is turned, with its first value there', () => {
    const doc = sheetOf([['1', '2', '3', '4', '5']]);
    const picture = shown(doc, line({ reverse: true, marks: { first: '#000001' } }));
    expect(picture?.lines[0][0]).toEqual([0, 0]);
    expect(picture?.dots).toEqual([{ x: 1, y: 1, color: '#000001' }]);
  });

  it('leaves out hidden rows and columns unless they are asked for', () => {
    const doc = sheetOf([['1', '9', '2']]);
    doc.setHiddenLinesOn(undefined, 'col', [{ from: 1, to: 1 }]);
    expect(shown(doc, line())?.lines[0]).toHaveLength(2);
    expect(shown(doc, line({ withHidden: true }))?.lines[0]).toHaveLength(3);
  });

  it('puts its values as far apart as their dates are', () => {
    const doc = sheetOf([
      ['1', '2', '3', '4'],
      ['5', '1', '2', ''],
    ]);
    const picture = shown(doc, line({ source: '=A1:D1', dates: '=$A$2:$D$2' }));
    expect(picture?.lines[0].map(([x]) => x)).toEqual([0, 0.25, 1]);
  });
});

describe('bars in a cell', () => {
  it('stand on 0 where values are on both sides of it, and otherwise a little below the smallest', () => {
    const both = shown(sheetOf([['3', '-1', '0']]), line({ kind: 'bars', source: '=A1:C1' }));
    expect(both?.bars.map(({ y, height }) => [y, height])).toEqual([
      [0, 0.75],
      [0.75, 0.25],
    ]);
    const above = shown(sheetOf([['10', '20']]), line({ kind: 'bars', source: '=A1:B1' }))!;
    expect(above.bars[0].height).toBeCloseTo(1 / 11);
    expect(above.bars[1]).toMatchObject({ y: 0, height: 1, width: 0.4 });
    expect(above.bars.map(({ x }) => x)).toEqual([0.05, 0.55].map((x) => expect.closeTo(x)));
    const from0 = shown(sheetOf([['10', '20']]), line({ kind: 'bars', source: '=A1:B1', min: 0 }))!;
    expect(from0.bars[0].height).toBeCloseTo(0.5);
    const below = shown(sheetOf([['-10', '-20']]), line({ kind: 'bars', source: '=A1:B1' }))!;
    expect(below.bars.map(({ y }) => y)).toEqual([0, 0]);
    expect(below.bars[0].height).toBeCloseTo(1 / 11);
  });

  it('are all of one size when they only say above or below 0', () => {
    const marks = { negative: '#ff0000' };
    const picture = shown(
      sheetOf([['5', '-1', '0', '2']]),
      line({ kind: 'winLoss', marks, axis: '#000000' }),
    );
    expect(picture?.bars.map(({ y, height, color }) => [y, height, color])).toEqual([
      [0, 0.5, '#112233'],
      [0.5, 0.5, '#ff0000'],
      [0, 0.5, '#112233'],
    ]);
    expect(picture?.axis?.y).toBe(0.5);
  });

  it('share their limits with the other cells when they are to', () => {
    const doc = sheetOf([
      ['1', '2'],
      ['5', '10'],
    ]);
    const own = line({ source: '=A1:B1', bottom: 1, min: 0, max: 'same', kind: 'bars' });
    expect(shown(doc, own)?.bars.map(({ height }) => height)).toEqual(
      [0.1, 0.2].map((h) => expect.closeTo(h)),
    );
    expect(shown(doc, own, 1)?.bars.map(({ height }) => height)).toEqual([0.5, 1]);
    doc.setCell(1, 1, '20');
    expect(shown(doc, own)?.bars[1].height).toBeCloseTo(0.1);
  });
});
