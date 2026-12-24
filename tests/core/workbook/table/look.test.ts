// SPDX-License-Identifier: MIT
/**
 * What the parts of a table's look come to in each of its cells
 * (`src/core/workbook/table/look.ts`, `src/core/workbook/sheet/tables.ts`).
 */
import { describe, expect, it } from 'vitest';
import type { CellStyle } from '../../../../src/core/workbook/cell/style';
import { type SheetTable, type ShownLines, tablePainter } from '../../../../src/core/workbook/sheet/tables';
import { looksEqual, styleOver, type TableLook } from '../../../../src/core/workbook/table/look';

const line = (color: string): string => `#${color.repeat(6)}`;
const fill = (color: string) => ({ style: { backgroundColor: line(color) } });
const ALL: ShownLines = { hidden: null, order: null };
const lines = (hidden: number[], order: number[] | null = null): ShownLines => ({
  hidden: new Set(hidden),
  order,
});

/** A table over the cells from B2 on, with a header, `rows` × `cols` in all. */
const table = (rows: number, cols: number, look: TableLook, parts: Partial<SheetTable> = {}): SheetTable => ({
  ...{ top: 1, left: 1, bottom: rows, right: cols, look },
  ...{ header: true, totals: false, rowBands: true, columnBands: false },
  ...{ firstColumn: false, lastColumn: false },
  ...parts,
});

/** One character for each cell of the table: that of its fill, `.` for none. */
function fills(own: SheetTable, rows = ALL, cols = ALL): string[] {
  const look = tablePainter(own, rows, cols);
  return Array.from({ length: own.bottom - own.top + 1 }, (_, r) =>
    Array.from(
      { length: own.right - own.left + 1 },
      (__, c) => look(own.top + r, own.left + c)?.backgroundColor?.[1] ?? '.',
    ).join(''),
  );
}

/** The sides of a cell with a border, each with the color of its line: `t1 l2`. */
const sides = (style: CellStyle | null): string =>
  (['borderTop', 'borderRight', 'borderBottom', 'borderLeft'] as const)
    .flatMap((side) => (style?.[side] ? [side[6].toLowerCase() + style[side][1]] : []))
    .join(' ');

describe('the look of a table', () => {
  it('has bands of rows below its header, and none behind its last row', () => {
    const look = { header: fill('1'), totals: fill('9'), rowBand: fill('a'), rowBandNext: fill('b') };
    expect(fills(table(6, 2, look))).toEqual(['11', 'aa', 'bb', 'aa', 'bb', 'aa']);
    expect(fills(table(5, 2, look, { totals: true }))).toEqual(['11', 'aa', 'bb', 'aa', '99']);
    expect(fills(table(3, 2, look, { header: false }))).toEqual(['aa', 'bb', 'aa']);
    expect(fills(table(3, 2, look, { rowBands: false }))).toEqual(['11', '..', '..']);
  });

  it('has bands of the size it says', () => {
    const look = { rowBand: { ...fill('a'), size: 2 }, rowBandNext: { ...fill('b'), size: 3 } };
    expect(fills(table(9, 1, look)).join('')).toBe('.aabbbaab');
    const columns = { columnBand: { ...fill('c'), size: 2 }, columnBandNext: fill('d') };
    expect(fills(table(2, 7, columns, { columnBands: true }))[1]).toBe('ccdccdc');
  });

  it('puts its parts over each other: bands, the last and the first column, the header, the corners', () => {
    const look = {
      ...{ whole: fill('0'), columnBand: fill('c'), rowBand: fill('a') },
      ...{ firstColumn: fill('f'), lastColumn: fill('e'), header: fill('1'), totals: fill('9') },
      ...{ headerFirst: fill('2'), headerLast: fill('3'), totalsFirst: fill('4'), totalsLast: fill('5') },
    };
    const parts = { totals: true, columnBands: true, firstColumn: true, lastColumn: true };
    expect(fills(table(5, 4, look, parts))).toEqual(['2113', 'faae', 'f0ce', 'faae', '4995']);
    expect(fills(table(5, 4, look, { ...parts, firstColumn: false }))).toEqual([
      ...['1113', 'aaae', 'c0ce', 'aaae', '9995'],
    ]);
  });

  it('goes by the rows and columns that are shown, in the order they are shown in', () => {
    const look = { header: fill('1'), rowBand: fill('a'), rowBandNext: fill('b') };
    const own = table(7, 1, look);
    // Rows 3 and 4 are hidden, so what is behind them moves up.
    expect(fills(own, lines([2, 3])).filter((_, r) => r !== 1 && r !== 2)).toEqual(['1', 'a', 'b', 'a', 'b']);
    // Sorted: the last row is shown first.
    expect(fills(own, lines([], [0, 1, 7, 6, 5, 4, 3, 2]))).toEqual(['1', 'b', 'a', 'b', 'a', 'b', 'a']);
    const columns = table(2, 4, { columnBand: fill('c') }, { columnBands: true, rowBands: false });
    expect(fills(columns, ALL, lines([2]))[1].replace(/^(.)./, '$1')).toBe('c.c');
  });

  it('draws the lines around a part at its edges, and the ones inside it between', () => {
    const edge = (c: string): CellStyle => ({
      ...{ borderTop: line(c), borderRight: line(c), borderBottom: line(c), borderLeft: line(c) },
    });
    const look: TableLook = {
      whole: { style: edge('1'), inside: { borderTop: line('2'), borderLeft: line('3') } },
      header: { style: { borderBottom: line('4') } },
    };
    const at = tablePainter(table(3, 3, look), ALL, ALL);
    expect([1, 2, 3].map((r) => [1, 2, 3].map((c) => sides(at(r, c))))).toEqual([
      ['t1 r3 b4 l1', 't1 r3 b4 l3', 't1 r1 b4 l3'],
      ['t2 r3 b2 l1', 't2 r3 b2 l3', 't2 r1 b2 l3'],
      ['t2 r3 b1 l1', 't2 r3 b1 l3', 't2 r1 b1 l3'],
    ]);
    // The lines of a band are around it, not around each of its rows.
    const banded = tablePainter(
      table(5, 1, { rowBand: { style: edge('5'), size: 2 } }, { left: 1, right: 1 }),
      ALL,
      ALL,
    );
    expect([2, 3, 4, 5].map((r) => sides(banded(r, 1)))).toEqual(['t5 r5 l5', 'r5 b5 l5', '', 't5 r5 b5 l5']);
  });

  it('is nothing without a style, and shares one style among cells that look the same', () => {
    expect(fills(table(3, 2, {}))).toEqual(['..', '..', '..']);
    expect(tablePainter({ ...table(3, 2, {}), look: null }, ALL, ALL)(1, 1)).toBeNull();
    const at = tablePainter(table(9, 5, { rowBand: fill('a') }), ALL, ALL);
    expect(at(4, 2)).toBe(at(6, 4));
  });
});

describe('a cell in a table', () => {
  it('keeps its own style over the one of the table', () => {
    const base: CellStyle = {
      ...{ bold: true, textColor: '#ffffff', backgroundColor: '#112233' },
      ...{ borderTop: '#000000', borderTopStyle: 'dashed', borderTopWidth: 'medium' },
    };
    expect(styleOver(base, { backgroundColor: '#ffffff', borderTop: '#ff0000' })).toEqual({
      ...{ bold: true, textColor: '#ffffff', backgroundColor: '#ffffff', borderTop: '#ff0000' },
      // The line is the cell's own as a whole, a thin one here.
      ...{ borderTopStyle: undefined, borderTopWidth: undefined },
    });
    expect(styleOver(base, null)).toBe(base);
    expect(styleOver(null, base)).toBe(base);
  });
});

describe('two looks', () => {
  it('are the same when each of their parts is', () => {
    const look = (): TableLook => ({ header: fill('1'), rowBand: { ...fill('a'), size: 2 } });
    expect(looksEqual(look(), look())).toBe(true);
    expect(looksEqual(look(), { ...look(), whole: fill('0') })).toBe(false);
    expect(looksEqual(look(), { ...look(), rowBand: fill('a') })).toBe(false);
    expect(
      looksEqual(look(), { ...look(), header: { ...fill('1'), inside: { borderTop: '#000000' } } }),
    ).toBe(false);
    expect(looksEqual(look(), null)).toBe(false);
    expect(looksEqual(null, null)).toBe(true);
  });
});
