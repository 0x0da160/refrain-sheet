// SPDX-License-Identifier: MIT
/**
 * The links of a worksheet (`src/core/workbook/sheet/links.ts`): what the changes to
 * the sheet make of them, and the `.rsf` key.
 */
import { describe, expect, it } from 'vitest';
import type { CellRange } from '../../../../src/core/clipboard';
import { parsePrintArea, printAreaToText } from '../../../../src/core/workbook/print-area';
import { linksFromJson, linksToJson } from '../../../../src/core/rsf/links';
import {
  blocksOf,
  linkIndex,
  linksAfterRangeMove,
  linksEqual,
  linksWithin,
  MAX_LINK_TARGET,
  MAX_LINK_TIP,
  MAX_SHEET_LINKS,
  moveLinks,
  type SheetLink,
  type SheetLinks,
  shiftLinksForDelete,
  shiftLinksForInsert,
  tidyLinks,
  withLinks,
  withoutLinkedAreas,
  withoutLinks,
  withPlaces,
} from '../../../../src/core/workbook/sheet/links';

const at = (text: string): CellRange => {
  const range = parsePrintArea(text);
  if (!range) throw new Error(`not a range: ${text}`);
  return range;
};
/** `A1:B2=x C3=y`: links to `x` and `y`. */
const links = (text: string): SheetLink[] =>
  (text === '' ? [] : text.split(' ')).map((part) => {
    const [range, target] = part.split('=');
    return { ...at(range), target };
  });
const text = (list: SheetLinks): string =>
  list.map((link) => `${printAreaToText(link)}=${link.target}`).join(' ');

const SIZE = 9;
/** The target each cell has, as the lines of the sheet: what the blocks stand for. */
const cellsOf = (list: SheetLinks, size = SIZE): string[] => {
  const cells = Array.from({ length: size }, () => Array.from({ length: size }, () => '.'));
  for (const { top, left, bottom, right, target } of list) {
    for (let r = top; r <= bottom; r++) {
      for (let c = left; c <= right; c++) {
        expect(cells[r][c], `two links on ${r},${c}`).toBe('.');
        cells[r][c] = target;
      }
    }
  }
  return cells.map((row) => row.join(''));
};

/** Pseudo-random numbers below `below`, the same in every run. */
function dice(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * below);
  };
}
const someRange = (roll: (below: number) => number): CellRange => {
  const [top, left] = [roll(SIZE), roll(SIZE)];
  return { top, left, bottom: top + roll(SIZE - top), right: left + roll(SIZE - left) };
};
const someLinks = (roll: (below: number) => number): SheetLink[] =>
  tidyLinks(
    Array.from({ length: roll(7) }, () => ({ ...someRange(roll), target: 'abc'[roll(3)] })),
    SIZE,
    SIZE,
  );

const inside = ({ top, left, bottom, right }: CellRange, row: number, col: number): boolean =>
  row >= top && row <= bottom && col >= left && col <= right;
const edit = (cells: string[], change: (row: number, col: number, was: string) => string): string[] =>
  cells.map((line, r) => [...line].map((was, c) => change(r, c, was)).join(''));

describe('changing cells that have links', () => {
  it('does to each cell what it says, whatever the blocks are', () => {
    const roll = dice(20261224);
    for (let round = 0; round < 1500; round++) {
      const before = someLinks(roll);
      const cells = cellsOf(before);
      const range = someRange(roll);

      expect(cellsOf(withoutLinks(before, range))).toEqual(
        edit(cells, (r, c, was) => (inside(range, r, c) ? '.' : was)),
      );
      expect(cellsOf(withLinks(before, [{ ...range, target: 'n' }]))).toEqual(
        edit(cells, (r, c, was) => (inside(range, r, c) ? 'n' : was)),
      );
      const added = someLinks(roll).map((link) => ({ ...link, target: link.target.toUpperCase() }));
      const over = cellsOf(added);
      expect(cellsOf(withLinks(before, added))).toEqual(
        edit(cells, (r, c, was) => (over[r][c] === '.' ? was : over[r][c])),
      );

      const emptied = Array.from({ length: roll(6) }, () => someRange(roll)).map(({ top, left }) => ({
        ...{ top, left, bottom: top, right: left },
      }));
      expect(cellsOf(withoutLinkedAreas(before, emptied))).toEqual(
        edit(cells, (r, c, was) => (emptied.some((area) => inside(area, r, c)) ? '.' : was)),
      );
    }
  });

  it('moves them with rows, columns and blocks of cells', () => {
    const roll = dice(7);
    for (let round = 0; round < 800; round++) {
      const before = someLinks(roll);
      const cells = cellsOf(before);
      const [index, count] = [roll(SIZE), 1 + roll(3)];

      // A block takes a row inserted in the middle of it, so only its own rows are compared.
      const inserted = shiftLinksForInsert(before, 'row', index, count);
      const now = cellsOf(inserted, SIZE + count);
      expect(now.filter((_, r) => r < index || r >= index + count).map((l) => l.slice(0, SIZE))).toEqual(
        cells,
      );
      const last = Math.min(SIZE, index + count) - index;
      const deleted = shiftLinksForDelete(before, 'row', index, last);
      expect(cellsOf(deleted).slice(0, SIZE - last)).toEqual(
        cells.filter((_, r) => r < index || r >= index + last),
      );

      const source = someRange(roll);
      const target = {
        top: roll(SIZE - (source.bottom - source.top)),
        left: roll(SIZE - (source.right - source.left)),
      };
      const [down, across] = [target.top - source.top, target.left - source.left];
      const to = {
        ...target,
        bottom: source.bottom + down,
        right: source.right + across,
      };
      expect(cellsOf(linksAfterRangeMove(before, source, to))).toEqual(
        edit(cells, (r, c, was) =>
          inside(to, r, c) ? cells[r - down][c - across] : inside(source, r, c) ? '.' : was,
        ),
      );
    }
  });

  it('gives a copy the links of the rows that are taken, from its first cell', () => {
    const roll = dice(99);
    for (let round = 0; round < 600; round++) {
      const before = someLinks(roll);
      const cells = cellsOf(before);
      const range = someRange(roll);
      const rows = Array.from({ length: range.bottom - range.top + 1 }, (_, i) => range.top + i).filter(
        () => roll(3) > 0,
      );
      const copied = cellsOf(linksWithin(before, range, rows));
      expect(copied.slice(0, rows.length)).toEqual(
        rows.map((r) => cells[r].slice(range.left, range.right + 1).padEnd(SIZE, '.')),
      );
      expect(copied.slice(rows.length).join('')).toMatch(/^\.*$/);
    }
  });

  it('is the same list, so that nothing is saved or undone, when no link is touched', () => {
    const list = links('B2:C3=a E5=b');
    expect(withoutLinks(list, at('D1:D9'))).toBe(list);
    expect(withoutLinkedAreas(list, [at('D4')])).toBe(list);
    expect(withLinks(list, [])).toBe(list);
    expect(shiftLinksForInsert(list, 'row', 5, 2)).toBe(list);
    expect(shiftLinksForDelete(list, 'col', 6, 1)).toBe(list);
    expect(moveLinks(list, 'row', 6, 1, 8)).toBe(list);
    expect(withPlaces(list, (formula) => formula)).toBe(list);
  });

  it('keeps a link whose row or column moves, and one a move goes through', () => {
    expect(text(moveLinks(links('A2=a C5=b'), 'row', 1, 1, 6))).toBe('C4:C4=b A6:A6=a');
    expect(text(moveLinks(links('A2=a C5=b'), 'col', 2, 1, 0))).toBe('B2:B2=a A5:A5=b');
  });
});

describe('the list of links', () => {
  it('is in the order of the cells, on the sheet, and has one link for a cell', () => {
    const list = tidyLinks(links('C3:F9=c A1=a B1:B9=b B2=x Z1=z'), 5, 4);
    expect(text(list)).toBe('A1:A1=a B1:B5=b C3:D5=c');
    expect(linkIndex(list).at(3, 1)?.target).toBe('b');
    expect(linkIndex(list).at(1, 0)).toBeNull();
    expect(linksEqual(list, tidyLinks([...list].reverse(), 5, 4))).toBe(true);
    expect(linksEqual(list, links('A1=a B1:B5=b C3:D5=x'))).toBe(false);
    expect(linksEqual(links('A1=a'), [{ ...links('A1=a')[0], tip: 'note' }])).toBe(false);
  });

  it('joins cells with the same link into blocks', () => {
    const cells = ['A1', 'B1', 'A2', 'B2', 'D2', 'A3', 'C3'].map((cell) => {
      const { top: row, left: col } = at(cell);
      return { row, col, value: cell === 'D2' ? 'y' : 'x' };
    });
    const joined = blocksOf(cells).map(({ value, ...block }) => `${printAreaToText(block)}=${value}`);
    expect(joined).toEqual(['A1:B2=x', 'D2:D2=y', 'A3:A3=x', 'C3:C3=x']);
  });

  it('follows places in the file, and keeps the name of one that is gone', () => {
    const list = links('A1=#S!A5 B1=https://example.com/#S!A5 C1=#Gone!A1');
    const seen: string[] = [];
    const after = withPlaces(list, (formula) => {
      seen.push(formula);
      return formula === '=S!A5' ? '=S!A6' : '=#REF!';
    });
    expect(seen).toEqual(['=S!A5', '=Gone!A1']);
    expect(text(after)).toBe('A1:A1=#S!A6 B1:B1=https://example.com/#S!A5 C1:C1=#Gone!A1');
  });
});

describe('links in an .rsf file', () => {
  const read = (value: unknown, rows = 9, cols = 9): SheetLink[] =>
    linksFromJson(value, rows, cols, (reason) => {
      throw new Error(reason ?? 'bad-shape');
    });
  const one = { range: 'B2:C3', target: 'https://example.com/' };

  it('come back as they were written', () => {
    const list: SheetLink[] = [
      { ...at('A1'), target: "#'My Sheet'!B5" },
      { ...at('B2:C3'), target: 'https://example.com/', tip: 'メモ' },
    ];
    expect(linksToJson(list)).toEqual([
      { range: 'A1:A1', target: "#'My Sheet'!B5" },
      { ...one, tip: 'メモ' },
    ]);
    expect(read(linksToJson(list))).toEqual(list);
  });

  it('are cut to the worksheet, and never share a cell', () => {
    expect(text(read([one, { ...one, range: 'C3:D4', target: 'x' }], 2, 3))).toBe(
      'B2:C2=https://example.com/',
    );
    expect(text(read([{ range: 'A1:C1', target: 'x' }, one, { ...one, range: 'C1:C2' }]))).toBe(
      'A1:C1=x B2:C3=https://example.com/',
    );
  });

  it('are refused in a shape no version writes', () => {
    const wrong = [
      {},
      'A1',
      [null],
      ['A1'],
      [{ range: 'A1:A1' }],
      [{ ...one, target: '' }],
      [{ ...one, target: 5 }],
      [{ ...one, tip: 5 }],
      [{ ...one, range: 'B2' }],
      [{ ...one, range: 'b2:c3' }],
      [{ ...one, range: 'C3:B2' }],
      [{ ...one, range: 5 }],
    ];
    for (const value of wrong) expect(() => read(value), JSON.stringify(value)).toThrow('bad-shape');
    const large = [
      [{ ...one, target: 'x'.repeat(MAX_LINK_TARGET + 1) }],
      [{ ...one, tip: 'x'.repeat(MAX_LINK_TIP + 1) }],
      Array.from({ length: MAX_SHEET_LINKS + 1 }, () => one),
    ];
    for (const value of large) expect(() => read(value)).toThrow('too-large');
  });
});
