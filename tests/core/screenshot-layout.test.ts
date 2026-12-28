// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { literalToValue } from '../../src/core/formula/value';
import { layoutStyledRangeForImage, type VisualDisplaySource } from '../../src/core/screenshot-layout';
import type { CellStyle } from '../../src/core/workbook/cell/style';
import type { HiddenSpans } from '../../src/core/workbook/hidden-lines';
import type { MergedRange } from '../../src/core/workbook/merged-cells';

/** A minimal fake `VisualDisplaySource` for pure, DOM-free unit tests. */
function fakeSource(opts: {
  rows: string[][];
  styles?: Record<string, CellStyle>;
  merges?: MergedRange[];
  hiddenRows?: HiddenSpans;
  hiddenCols?: HiddenSpans;
}): VisualDisplaySource {
  const key = (row: number, col: number): string => `${row},${col}`;
  return {
    getDisplayValue: (row, col) => opts.rows[row]?.[col] ?? '',
    getStyle: (row, col) => opts.styles?.[key(row, col)] ?? null,
    evaluateCell: (row, col) => literalToValue(opts.rows[row]?.[col] ?? ''),
    rowCount: opts.rows.length,
    columnCount: opts.rows[0]?.length ?? 0,
    merges: opts.merges,
    hiddenRows: opts.hiddenRows,
    hiddenCols: opts.hiddenCols,
  };
}

describe('layoutStyledRangeForImage', () => {
  it('extracts the display-value matrix, passing through the given col widths and row height', () => {
    const source = fakeSource({
      rows: [
        ['a', 'b'],
        ['1', '2'],
      ],
    });
    const layout = layoutStyledRangeForImage(
      source,
      { top: 0, left: 0, bottom: 1, right: 1 },
      null,
      [50, 60],
      30,
    );
    expect(layout.matrix).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(layout.colWidths).toEqual([50, 60]);
    expect(layout.rowHeight).toBe(30);
  });

  it('excludes rows hidden by an active filter, matching copyRows', () => {
    const source = fakeSource({ rows: [['a'], ['b'], ['c']] });
    const layout = layoutStyledRangeForImage(
      source,
      { top: 0, left: 0, bottom: 2, right: 0 },
      new Set([1]),
      [50],
      20,
    );
    expect(layout.matrix).toEqual([['a'], ['c']]);
    expect(layout.styles.length).toBe(2);
  });

  it('leaves out the rows and columns a person hid, and draws the line beside them', () => {
    const line = '#111111';
    const side = expect.objectContaining({ color: line });
    const source = fakeSource({
      rows: [
        ['a', 'b', 'c', 'd'],
        ['e', 'f', 'g', 'h'],
        ['i', 'j', 'k', 'l'],
      ],
      styles: { '0,2': { borderLeft: line }, '2,0': { borderTop: line } },
      hiddenRows: [{ from: 1, to: 1 }],
      hiddenCols: [{ from: 1, to: 1 }],
    });
    const all = { top: 0, left: 0, bottom: 2, right: 3 };
    const layout = layoutStyledRangeForImage(source, all, null, [10, 20, 30, 40], 20);
    expect(layout.matrix).toEqual([
      ['a', 'c', 'd'],
      ['i', 'k', 'l'],
    ]);
    expect(layout.colWidths).toEqual([10, 30, 40]);
    expect(layout.styles[0][0]).toMatchObject({ borderRight: side, borderBottom: side });
    const onlyHidden = { top: 0, left: 1, bottom: 2, right: 1 };
    expect(layoutStyledRangeForImage(source, onlyHidden, null, [20], 20).matrix).toEqual([]);
  });

  it('resolves bold/italic/underline and colors from a cell style', () => {
    const source = fakeSource({
      rows: [['a']],
      styles: {
        '0,0': {
          bold: true,
          italic: true,
          underline: true,
          textColor: '#ff0000',
          backgroundColor: '#00ff00',
        },
      },
    });
    const layout = layoutStyledRangeForImage(
      source,
      { top: 0, left: 0, bottom: 0, right: 0 },
      null,
      [50],
      20,
    );
    expect(layout.styles[0][0]).toMatchObject({
      bold: true,
      italic: true,
      underline: true,
      textColor: '#ff0000',
      backgroundColor: '#00ff00',
    });
  });

  it('defaults to unstyled (false/null) when a cell carries no style', () => {
    const source = fakeSource({ rows: [['a']] });
    const layout = layoutStyledRangeForImage(
      source,
      { top: 0, left: 0, bottom: 0, right: 0 },
      null,
      [50],
      20,
    );
    expect(layout.styles[0][0]).toMatchObject({
      bold: false,
      italic: false,
      underline: false,
      textColor: null,
      backgroundColor: null,
    });
  });

  it('only paints a top/left border directly on the sheet-edge row/column', () => {
    const source = fakeSource({
      rows: [
        ['a', 'b'],
        ['c', 'd'],
      ],
      styles: {
        '0,0': { borderTop: '#111111', borderLeft: '#111111' },
        '1,1': { borderTop: '#222222', borderLeft: '#222222' },
      },
    });
    const layout = layoutStyledRangeForImage(
      source,
      { top: 0, left: 0, bottom: 1, right: 1 },
      null,
      [50, 50],
      20,
    );
    expect(layout.styles[0][0].borderTop).toEqual({ color: '#111111', lineStyle: 'solid', width: 'thin' });
    expect(layout.styles[0][0].borderLeft).toEqual({ color: '#111111', lineStyle: 'solid', width: 'thin' });
    // Row 1 / col 1 is not the sheet's first row/column, so its own borderTop/
    // borderLeft never paints directly — that edge belongs to the neighboring
    // cell's bottom/right (mirroring `Grid.paintCell`).
    expect(layout.styles[1][1].borderTop).toBeNull();
    expect(layout.styles[1][1].borderLeft).toBeNull();
  });

  it('has the lines over and before its first cells, whichever of the two cells they are of', () => {
    const [own, over] = ['#111111', '#222222'];
    const source = fakeSource({
      rows: [
        ['a', 'b', 'c'],
        ['d', 'e', 'f'],
        ['g', 'h', 'i'],
      ],
      styles: {
        '0,2': { borderBottom: over },
        '1,1': { borderTop: own, borderLeft: own },
        '2,2': { borderTop: own, borderLeft: own },
      },
    });
    const range = { top: 1, left: 1, bottom: 2, right: 2 };
    const { styles } = layoutStyledRangeForImage(source, range, null, [50, 50], 20);
    expect(styles[0][0]).toMatchObject({ borderTop: { color: own }, borderLeft: { color: own } });
    expect(styles[0][1]).toMatchObject({ borderTop: { color: over }, borderLeft: null });
    // Inside the picture the cell before has it.
    expect(styles[1][1]).toMatchObject({ borderTop: null, borderLeft: null });
    // A row that is not shown has no line for the one after it.
    const hidden = { ...source, hiddenRows: [{ from: 0, to: 0 }] };
    const under = layoutStyledRangeForImage(hidden, range, null, [50, 50], 20);
    expect(under.styles[0][1].borderTop).toBeNull();
  });

  it('resolves a shared bottom/right border from either neighbor, matching resolveSharedBorder', () => {
    const source = fakeSource({
      rows: [['a'], ['b']],
      styles: {
        '0,0': { borderBottom: '#111111', borderBottomWidth: 'thick' },
      },
    });
    const layout = layoutStyledRangeForImage(
      source,
      { top: 0, left: 0, bottom: 1, right: 0 },
      null,
      [50],
      20,
    );
    expect(layout.styles[0][0].borderBottom).toEqual({
      color: '#111111',
      lineStyle: 'solid',
      width: 'thick',
    });
  });

  it('returns an empty matrix and styles when every row in the range is hidden', () => {
    const source = fakeSource({ rows: [['a'], ['b']] });
    const layout = layoutStyledRangeForImage(
      source,
      { top: 0, left: 0, bottom: 1, right: 0 },
      new Set([0, 1]),
      [50],
      20,
    );
    expect(layout.matrix).toEqual([]);
    expect(layout.styles).toEqual([]);
  });

  it('puts a number or a date on the right when the cell sets no alignment, as on screen', () => {
    const source = fakeSource({
      rows: [['Item', '12', '2026-12-08', 'x']],
      styles: { '0,3': { horizontalAlign: 'center' } },
    });
    const layout = layoutStyledRangeForImage(
      source,
      { top: 0, left: 0, bottom: 0, right: 3 },
      null,
      [50, 50, 50, 50],
      24,
    );
    expect(layout.styles[0]!.map((style) => style.align)).toEqual(['left', 'right', 'right', 'center']);
  });

  it('gives merged cells their first value and look, and the far edges of their last cells', () => {
    const block = { top: 0, left: 1, bottom: 2, right: 2 };
    const source = fakeSource({
      rows: [
        ['a', 'Title', 'covered', ''],
        ['b', '', '', ''],
        ['c', '', '', ''],
      ],
      styles: {
        '0,1': { bold: true, verticalAlign: 'bottom' },
        '0,2': { borderRight: '#111111' },
        '2,1': { borderBottom: '#222222' },
      },
      merges: [block],
    });
    const layout = layoutStyledRangeForImage(
      source,
      { top: 0, left: 0, bottom: 2, right: 3 },
      new Set([1]),
      [50, 50, 50, 50],
      20,
    );
    expect([...layout.joined]).toEqual(
      expect.arrayContaining([
        [1, { block, rowSpan: 2, colSpan: 2 }],
        [2, null],
        [5, null],
        [6, null],
      ]),
    );
    expect(layout.joined.size).toBe(4);
    expect(layout.matrix[0].slice(0, 2)).toEqual(['a', 'Title']);
    expect(layout.styles[0][1]).toMatchObject({
      bold: true,
      verticalAlign: 'bottom',
      borderRight: { color: '#111111' },
      borderBottom: { color: '#222222' },
    });
  });

  it('hands on what a cell needs to be laid out: its look, its value, and the heights set', () => {
    const look: CellStyle = { rotation: 45, fillPattern: 'gray125' };
    const source: VisualDisplaySource = {
      ...fakeSource({
        rows: [
          ['a', ''],
          ['1', 'b'],
        ],
        styles: { '0,0': look },
      }),
      getInput: (row, col) => (row === 0 && col === 1 ? '' : 'x'),
      rowHeights: new Map([[1, 40]]),
    };
    const layout = layoutStyledRangeForImage(
      source,
      { top: 0, left: 0, bottom: 1, right: 1 },
      null,
      [80, 80],
      24,
    );
    expect(layout.styles[0][0]).toMatchObject({ look, blank: false });
    expect(layout.styles[0][1]).toMatchObject({ look: null, blank: true });
    expect(layout.styles[1][0].value).toEqual({ type: 'number', value: 1 });
    expect(layout.setHeights).toEqual([null, 40]);
  });

  it('covers the gridlines around a filled cell', () => {
    const source = fakeSource({
      rows: [['a', 'b', 'c']],
      styles: { '0,1': { backgroundColor: '#ffeeaa' } },
    });
    const range = { top: 0, left: 0, bottom: 0, right: 2 };
    const [row] = layoutStyledRangeForImage(source, range, null, [80, 80, 80], 24).styles;
    expect(row.map((cell) => cell.lineRight)).toEqual(['#ffeeaa', 'transparent', null]);
    expect(row.map((cell) => cell.lineBottom)).toEqual([null, 'transparent', null]);
  });
});
