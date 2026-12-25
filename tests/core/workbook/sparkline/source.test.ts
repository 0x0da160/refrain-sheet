// SPDX-License-Identifier: MIT
/** Which cells the values of a sparkline are in, and which entries say so. */
import { describe, expect, it } from 'vitest';
import type { Sparklines } from '../../../../src/core/workbook/sparkline/rule';
import {
  entriesOf,
  joinedSource,
  placedSparklines,
  readSource,
  sourceCells,
  sourceText,
} from '../../../../src/core/workbook/sparkline/source';

const LOOK = { kind: 'line', color: '#0000ff' } as const;
const at = (top: number, left: number, bottom = top, right = left) => ({ top, left, bottom, right });
const cells = (text: string) => readSource(text)!;
const entry = (place: ReturnType<typeof at>, source: string): Sparklines => ({ ...place, source, ...LOOK });

describe('the cells of the values', () => {
  it('are as far from each cell as those of the first are from it', () => {
    const own = entry(at(1, 5, 9), '=B2:$E2');
    expect(sourceCells(own, own.source, 1, 5)).toEqual({ ...at(1, 1, 1, 4), sheet: undefined });
    expect(sourceCells(own, own.source, 4, 6)).toEqual({ ...at(4, 2, 4, 4), sheet: undefined });
    expect(sourceCells(own, '=SUM(B2:E2)', 1, 5)).toBeNull();
    expect(sourceCells(own, '=B2:', 1, 5)).toBeNull();
  });

  it.each([
    ['B2:E9', { ...at(1, 1, 8, 4), sheet: undefined }, 'B2:E9'],
    [' =e9:b2 ', { ...at(1, 1, 8, 4), sheet: undefined }, 'B2:E9'],
    ["'My data'!C3", { ...at(2, 2), sheet: 'My data' }, "'My data'!C3"],
    ['B:C', { ...at(0, 1, Infinity, 2), sheet: undefined }, null],
    ['2:3', { ...at(1, 0, 2, Infinity), sheet: undefined }, null],
  ])('are read from %s', (text, read, written) => {
    expect(readSource(text)).toEqual(read);
    if (written) expect(sourceText(cells(text))).toBe(written);
  });
});

describe('a range of values and one of cells', () => {
  const placed = (source: string, shown: string): string[] | null =>
    placedSparklines(cells(source), cells(shown))?.map(
      (own) => `${sourceText({ ...at(own.row, own.col) })} ${sourceText(own.source)}`,
    ) ?? null;

  it.each([
    ['rows for cells one below another', 'B2:E3', 'F2:F3', ['F2 B2:E2', 'F3 B3:E3']],
    ['columns for cells side by side', 'B2:C9', 'B10:C10', ['B10 B2:B9', 'C10 C2:C9']],
    ['columns for cells one below another', 'B2:C9', 'F2:F3', ['F2 B2:B9', 'F3 C2:C9']],
    [
      'rows of a block as wide as high, for cells one below another',
      'B2:C3',
      'F2:F3',
      ['F2 B2:C2', 'F3 B3:C3'],
    ],
    [
      'columns of a block as wide as high, for cells side by side',
      'B2:C3',
      'F2:G2',
      ['F2 B2:B3', 'G2 C2:C3'],
    ],
    ['a line for one cell', 'B2:B9', 'F2', ['F2 B2:B9']],
    ['no block for one cell', 'B2:C3', 'F2', null],
    ['no block of cells', 'B2:C5', 'F2:G3', null],
    ['none where the numbers differ', 'B2:E5', 'F2:F4', null],
  ])('make %s', (_, source, shown, expected) => {
    expect(placed(source, shown)).toEqual(expected);
  });

  it('are found again from the entry they made', () => {
    for (const [source, shown] of [
      ['B2:E3', 'F2:F3'],
      ['B2:C9', 'B10:C10'],
      ['B2:B9', 'F2'],
    ]) {
      const [own, ...more] = entriesOf(LOOK, placedSparklines(cells(source), cells(shown))!, 9);
      expect(more).toEqual([]);
      const joined = joinedSource(own)!;
      expect([sourceText(joined.source), sourceText(joined.cells)]).toEqual([source, shown]);
    }
    const parted = { ...entry(at(0, 5, 3), '=A1:C1'), areas: [at(0, 5), at(2, 5, 3)] };
    expect(joinedSource(parted)).toBeNull();
  });
});

describe('the entries for many sparklines', () => {
  const one = (row: number, col: number, source: string) => ({ row, col, source: cells(source) });

  it('are one for all whose values are as far away', () => {
    const list = [one(3, 5, 'A4:C4'), one(0, 5, 'A1:C1'), one(1, 5, 'A2:C2'), one(5, 5, 'A1:C1')];
    expect(entriesOf(LOOK, list, 9)).toEqual([
      { ...entry(at(0, 5, 3), '=A1:C1'), areas: [at(0, 5, 1), at(3, 5)] },
      entry(at(5, 5), '=A1:C1'),
    ]);
  });

  it('have as many ranges as one may have', () => {
    const list = [0, 2, 4].map((row) => one(row, 5, `A${row + 1}:C${row + 1}`));
    expect(entriesOf(LOOK, list, 2).map(({ source, areas }) => [source, areas?.length ?? 1])).toEqual([
      ['=A1:C1', 2],
      ['=A5:C5', 1],
    ]);
  });
});
