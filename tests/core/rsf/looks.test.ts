// SPDX-License-Identifier: MIT
/**
 * How cells look in a `.rsf` file: each style once with the blocks of cells
 * that have it (`looks`), and the style object for every cell that version 1
 * files hold (`styles`), in the workbook and in the versions it keeps.
 */
import { describe, expect, it } from 'vitest';
import {
  decodeRsfHistorySnapshot,
  decodeRsfWorkbook,
  encodeRsfWorkbook,
  type RsfWorkbookData,
  type RsfWorksheetData,
} from '../../../src/core/rsf/codec';
import type { CellStyle } from '../../../src/core/workbook/cell/style';
import { stylesOf } from '../../support/rsf-data';
import { rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';

type Cell = [number, number, CellStyle];

const BOLD: CellStyle = { bold: true };
const RED: CellStyle = { textColor: '#ff0000' };

const bookOf = (styles: Cell[], extra: Partial<RsfWorksheetData> = {}): RsfWorkbookData => ({
  delimiter: ',',
  activeSheetId: 's1',
  sheets: [
    { id: 's1', name: 'S', rowCount: 100, columnCount: 30, cells: [], styles: stylesOf(styles), ...extra },
  ],
});

const looksOf = (styles: Cell[], extra?: Partial<RsfWorksheetData>): unknown =>
  rsfTree(encodeRsfWorkbook(bookOf(styles, extra))).sheets[0].looks;

/** The styles that are read back, by row and then column. */
function readBack(file: Uint8Array): Cell[] {
  const decoded = decodeRsfWorkbook(file);
  if (!decoded.ok) {
    throw new Error(decoded.error);
  }
  return decoded.data.sheets[0].styles?.collect() ?? [];
}

const sorted = (cells: Cell[]): Cell[] => [...cells].sort((a, b) => a[0] - b[0] || a[1] - b[1]);

function block(top: number, left: number, bottom: number, right: number, style: CellStyle): Cell[] {
  const cells: Cell[] = [];
  for (let row = top; row <= bottom; row++) {
    for (let col = left; col <= right; col++) cells.push([row, col, { ...style }]);
  }
  return cells;
}

describe('the looks of cells: writing', () => {
  it('puts cells with the same style into blocks, whichever order they were styled in', () => {
    const cells = [...block(1, 0, 5, 2, BOLD), ...block(1, 3, 5, 3, RED), ...block(9, 27, 9, 27, BOLD)];
    const looks = [
      { cells: ['A2:C6', 'AB10'], style: { bold: true } },
      { cells: ['D2:D6'], style: { textColor: '#ff0000' } },
    ];
    expect(looksOf(cells)).toEqual(looks);
    expect(looksOf([...cells].reverse())).toEqual(looks);
  });

  it('starts a new block where a row is wider, narrower or left out', () => {
    expect(
      looksOf([...block(0, 0, 1, 1, BOLD), ...block(2, 0, 2, 2, BOLD), ...block(4, 0, 5, 2, BOLD)]),
    ).toEqual([{ cells: ['A1:B2', 'A3:C3', 'A5:C6'], style: { bold: true } }]);
  });

  it('leaves out a style that says nothing, and a cell outside the worksheet', () => {
    expect(looksOf([[0, 0, {}]])).toBeUndefined();
    expect(looksOf([[100, 0, BOLD], [0, 30, RED]])).toBeUndefined(); // prettier-ignore
  });

  it('writes parts of a text with a look of their own only where they spell the text', () => {
    const runs = [{ text: 'Red', textColor: '#ff0000' }, { text: ' ink' }];
    const cells: Array<[number, number, string]> = [
      [0, 0, 'Red ink'],
      [1, 0, 'Red ink'],
      [2, 0, 'Blue ink'],
    ];
    expect(looksOf(block(0, 0, 2, 0, { bold: true, runs }), { cells })).toEqual([
      { cells: ['A1:A2'], style: { bold: true, runs } },
      { cells: ['A3'], style: { bold: true } },
    ]);
  });

  it('writes how a text is read aloud only where the parts spell the text', () => {
    const reading = [{ text: '東京', reading: 'トウキョウ' }, { text: 'タワー' }];
    const cells: Array<[number, number, string]> = [
      [0, 0, '東京タワー'],
      [1, 0, '東京'],
      [2, 0, '="東京タワー"'],
    ];
    expect(looksOf(block(0, 0, 2, 0, { reading }), { cells })).toEqual([
      { cells: ['A1'], style: { reading } },
    ]);
  });
});

describe('the looks of cells: reading', () => {
  const readingOf = (reading: unknown) => {
    const tree = rsfTree(encodeRsfWorkbook(bookOf([], { cells: [[0, 0, '東京']] })));
    tree.sheets[0].looks = [{ cells: ['A1'], style: { reading } }];
    const read = decodeRsfWorkbook(rsfFromTree(tree));
    return read.ok ? read.data.sheets[0].styles?.collect() : read.error;
  };

  it('gives back how a text is read aloud, and refuses what is none', () => {
    const reading = [{ text: '東', reading: 'トウ' }, { text: '京' }];
    expect(readingOf(reading)).toEqual([[0, 0, { reading }]]);
    expect(readingOf('トウキョウ')).toBe('bad-shape');
    expect(readingOf(['東'])).toBe('bad-shape');
    expect(readingOf([{ reading: 'トウ' }])).toBe('bad-shape');
    expect(readingOf([{ text: '東', reading: 1 }])).toBe('bad-shape');
    expect(readingOf([{ text: '東', reading: 'ア'.repeat(2_000_000) }])).toBe('too-large');
    expect(readingOf(Array.from({ length: 10_001 }, () => ({ text: '' })))).toBe('too-large');
  });

  it('gives back every cell its style, for any pattern of cells', () => {
    let seed = 7;
    const next = (n: number): number => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const palette: CellStyle[] = [BOLD, RED, { italic: true }, { wrap: true, bold: true }];
    for (let round = 0; round < 60; round++) {
      const cells = new Map<number, Cell>();
      for (let i = next(12); i >= 0; i--) {
        const [top, left] = [next(90), next(26)];
        const style = palette[next(palette.length)];
        for (const cell of block(top, left, top + next(10), left + next(4), style)) {
          cells.set(cell[0] * 100 + cell[1], cell);
        }
      }
      const styled = [...cells.values()];
      expect(readBack(encodeRsfWorkbook(bookOf(styled)))).toEqual(sorted(styled));
    }
  });

  const withLooks = (looks: unknown): Uint8Array => {
    const tree = rsfTree(encodeRsfWorkbook(bookOf([])));
    tree.sheets[0].looks = looks;
    return rsfFromTree(tree);
  };

  it('reads blocks in any order', () => {
    const file = withLooks([
      { cells: ['C3', 'A1:B2'], style: { bold: true } },
      { cells: ['C1:C2', 'A3'], style: { textColor: '#ff0000' } },
    ]);
    expect(readBack(file)).toEqual(
      sorted([
        ...block(0, 0, 1, 1, BOLD),
        ...block(0, 2, 1, 2, RED),
        ...block(2, 0, 2, 0, RED),
        ...block(2, 2, 2, 2, BOLD),
      ]),
    );
  });

  it.each([
    ['not a list', { cells: ['A1'], style: {} }],
    ['a look without cells', [{ style: {} }]],
    ['a style that is not one', [{ cells: ['A1'], style: { textColor: 'red' } }]],
    ['two blocks over one cell', [{ cells: ['A1:B2', 'B2:C3'], style: { bold: true } }]],
    [
      'a cell with two looks',
      [
        { cells: ['A1'], style: { bold: true } },
        { cells: ['A1'], style: {} },
      ],
    ],
    ['a row outside the worksheet', [{ cells: ['A101'], style: {} }]],
    ['a column outside the worksheet', [{ cells: ['A1:AE1'], style: {} }]],
    ['corners the other way around', [{ cells: ['B2:A1'], style: {} }]],
    ['a block of one cell written as two', [{ cells: ['A1:A1'], style: {} }]],
    ['small letters', [{ cells: ['a1'], style: {} }]],
    ['a row with a zero in front', [{ cells: ['A01'], style: {} }]],
    ['row 0', [{ cells: ['A0'], style: {} }]],
    ['no row', [{ cells: ['A'], style: {} }]],
    ['no column', [{ cells: ['1'], style: {} }]],
    ['something after the block', [{ cells: ['A1:B2 '], style: {} }]],
    ['a number', [{ cells: [1], style: {} }]],
  ])('refuses %s', (_label, looks) => {
    expect(decodeRsfWorkbook(withLooks(looks))).toEqual({ ok: false, error: 'bad-shape' });
  });

  it('refuses more styled cells than a workbook may have, without making them', () => {
    const tree = rsfTree(encodeRsfWorkbook(bookOf([])));
    Object.assign(tree.sheets[0], { rows: 1_000_000, cols: 20 });
    tree.sheets[0].looks = [{ cells: ['A1:T1000000'], style: { bold: true } }];
    tree.sheets.push({
      ...tree.sheets[0],
      id: 's2',
      name: 'T',
      rows: 1,
      looks: [{ cells: ['A1'], style: {} }],
    });
    expect(decodeRsfWorkbook(rsfFromTree(tree))).toEqual({ ok: false, error: 'too-large' });
  });
});

describe('the styles of cells in version 1 files', () => {
  /** A version 1 file: a style for every cell, here and in the versions it keeps. */
  const versionOne = (): ReturnType<typeof rsfTree> => {
    const tree = rsfTree(encodeRsfWorkbook(bookOf([], { cells: [[0, 0, 'now']] })));
    tree.version = 1;
    tree.sheets[0].styles = {
      A1: { bold: true },
      B1: { bold: true },
      A2: { bold: true },
      B2: { bold: true },
    };
    tree.sheets[0].comments = { A1: 'note' };
    const sheet = (delta: unknown): unknown => ({ o: { sheets: { a: [[0, delta]] } } });
    tree.history = {
      enabled: true,
      deltas: [
        // The oldest had one more styled cell, the next one another text.
        {
          at: '2026-01-01T00:00:00.000Z',
          delta: sheet({ o: { styles: { o: { C9: { v: { italic: true } } } } } }),
        },
        { at: '2026-01-02T00:00:00.000Z', delta: sheet({ o: { cells: { v: [['before']] } } }) },
        { at: '2026-01-03T00:00:00.000Z', delta: { o: {} } },
      ],
    };
    return tree;
  };

  it('are read, and saved as looks', () => {
    const decoded = decodeRsfWorkbook(rsfFromTree(versionOne()));
    if (!decoded.ok) throw new Error(decoded.error);
    expect(decoded.data.sheets[0].styles?.collect()).toEqual(block(0, 0, 1, 1, BOLD));
    const saved = rsfTree(encodeRsfWorkbook(decoded.data));
    expect(saved.version).toBe(2);
    expect(saved.sheets[0]).toMatchObject({ looks: [{ cells: ['A1:B2'], style: { bold: true } }] });
    expect(saved.sheets[0].styles).toBeUndefined();
  });

  it('are read in every version it keeps, which a save tells by what changed', () => {
    const decoded = decodeRsfWorkbook(rsfFromTree(versionOne()));
    if (!decoded.ok) throw new Error(decoded.error);
    const again = decodeRsfWorkbook(encodeRsfWorkbook(decoded.data));
    if (!again.ok) throw new Error(again.error);
    for (const { history } of [decoded.data, again.data]) {
      const sheets = history!.map((version) => {
        const old = decodeRsfHistorySnapshot(version);
        return old.ok ? old.data.sheets[0] : null;
      });
      expect(sheets.map((sheet) => sheet?.cells[0][2])).toEqual(['before', 'before', 'now']);
      expect(sheets.map((sheet) => sheet?.styles?.cellCount)).toEqual([5, 4, 4]);
      expect(sheets.map((sheet) => sheet?.comments)).toEqual([0, 1, 2].map(() => [[0, 0, 'note']]));
    }
    const { deltas } = rsfTree(encodeRsfWorkbook(decoded.data)).history;
    expect(deltas[2].delta).toEqual({ o: {} });
    expect(JSON.stringify(deltas).length).toBeLessThan(400);
  });

  it('are refused next to looks, and where they do not fit', () => {
    const both = versionOne();
    both.sheets[0].looks = [];
    expect(decodeRsfWorkbook(rsfFromTree(both))).toEqual({ ok: false, error: 'bad-shape' });
    const outside = versionOne();
    outside.sheets[0].styles = { A101: { bold: true } };
    expect(decodeRsfWorkbook(rsfFromTree(outside))).toEqual({ ok: false, error: 'bad-shape' });
  });
});
