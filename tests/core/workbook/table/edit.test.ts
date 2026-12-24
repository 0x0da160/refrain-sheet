// SPDX-License-Identifier: MIT
/** What making and changing a table takes: its cells, its look, whether it fits, and the filter over it. */
import { describe, expect, it } from 'vitest';
import type { SheetFilter } from '../../../../src/core/workbook/filter';
import { parsePrintArea, printAreaToText } from '../../../../src/core/workbook/print-area';
import { type SheetTable, tablePainter } from '../../../../src/core/workbook/sheet/tables';
import {
  filledBlock,
  filledPart,
  filteredPart,
  filterWithTable,
  tableProblem,
} from '../../../../src/core/workbook/table/edit';
import { TABLE_PARTS } from '../../../../src/core/workbook/table/look';
import { patternLook, TABLE_PATTERNS } from '../../../../src/core/workbook/table/patterns';

const at = (text: string) => parsePrintArea(text)!;
const table = (range: string, more: Partial<SheetTable> = {}): SheetTable => ({
  ...at(range),
  header: true,
  totals: false,
  rowBands: true,
  columnBands: false,
  firstColumn: false,
  lastColumn: false,
  look: null,
  ...more,
});

describe('the cells of a new table', () => {
  const cells = ['..........', '.xx.......', '.x.x......', '...xx..xx.', '...x...xx.', '..........'];
  let looks = 0;
  const filled = (row: number, col: number): boolean => {
    looks += 1;
    return cells[row]?.[col] === 'x';
  };

  it('are the filled ones around a cell, up to the first empty row and column', () => {
    const block = (cell: string): string => {
      const { top: row, left: col } = at(cell);
      return printAreaToText(filledBlock(filled, { row, col }, cells.length, cells[0].length));
    };
    expect(block('B2')).toBe('B2:E5');
    expect(block('D5')).toBe('D3:E5');
    expect(block('H4')).toBe('H4:I5');
    expect(block('G4')).toBe('G4:I5');
    expect(block('A1')).toBe('A1:A1');
  });

  it('leave out the empty edges of whole rows and columns', () => {
    const part = (range: string): string => printAreaToText(filledPart(filled, at(range)));
    expect(part('A1:J6')).toBe('B2:I5');
    expect(part('B1:D6')).toBe('B2:D5');
    expect(part('F1:G6')).toBe('F1:G6');
    expect(part('H4:I4')).toBe('H4:I4');
  });

  it('are found without looking at a long column more than a few times', () => {
    const rows = 200_000;
    looks = 0;
    const long = (row: number, col: number): boolean => {
      looks += 1;
      return row < rows && col < 3;
    };
    expect(printAreaToText(filledBlock(long, { row: 5, col: 1 }, rows, 50))).toBe('A1:C200000');
    expect(looks).toBeLessThan(rows * 8);
  });
});

describe('a table that does not fit', () => {
  it('is past the sheet, over another one, or has no row for data', () => {
    const others = [table('D1:E5')];
    const problem = (range: string, more: Partial<SheetTable> = {}) =>
      tableProblem(table(range, more), others, 10, 8);
    expect(problem('A1:C10')).toBeNull();
    expect(problem('A1:C11')).toBe('outside');
    expect(problem('F1:I3')).toBe('outside');
    expect(problem('A5:D6')).toBe('overlap');
    expect(problem('A1:C1')).toBe('noData');
    expect(problem('A1:C2', { totals: true })).toBe('noData');
    expect(problem('A1:A1', { header: false })).toBeNull();
  });
});

describe('the filter over a table', () => {
  const filter = (range: string, ...cols: number[]): SheetFilter => ({
    ...at(range),
    headerRow: true,
    columns: cols.map((col) => ({ col, join: 'and', conditions: [], values: ['x'] })),
  });
  const after = (own: SheetFilter | null, before: SheetTable | null, now: SheetTable | null): string => {
    const made = filterWithTable(own, before, now, 20, 10);
    return made ? `${printAreaToText(made)} ${made.columns.map(({ col }) => col).join()}`.trimEnd() : '-';
  };
  const known = table('B2:D6');

  it('is over all of a table but its totals', () => {
    expect(filteredPart(known)).toEqual(at('B2:D6'));
    expect(filteredPart({ ...known, totals: true })).toEqual(at('B2:D5'));
    expect(filteredPart({ ...known, header: false })).toBeNull();
  });

  it('goes along with the table it belongs to, and ends with its header', () => {
    const own = filter('B2:D6', 1, 3);
    expect(after(own, known, table('B2:E9'))).toBe('B2:E9 1,3');
    expect(after(own, known, table('B2:C6'))).toBe('B2:C6 1');
    expect(after(own, known, table('B2:D6', { totals: true }))).toBe('B2:D5 1,3');
    expect(after(own, known, table('B2:D6', { header: false }))).toBe('-');
    expect(after(own, known, null)).toBe('B2:D6 1,3');
    expect(filterWithTable(own, known, { ...known, rowBands: false }, 20, 10)).toBe(own);
  });

  it('becomes the one of a table under it when all it filters by is there', () => {
    expect(after(filter('A2:J6', 1), null, known)).toBe('B2:D6 1');
    expect(after(filter('A2:J6', 1, 5), null, known)).toBe('A2:J6 1,5');
    expect(after(filter('A1:J6'), null, known)).toBe('A1:J6');
    expect(after(filter('B2:D4'), null, known)).toBe('B2:D4');
    expect(after({ ...filter('A2:J6'), headerRow: false }, null, known)).toBe('A2:J6');
    expect(after(null, null, known)).toBe('-');
  });
});

describe('the looks the app offers', () => {
  const TONES = { deep: '#0e599d', line: '#5b9fe9', soft: '#cae2ff', pale: '#ebf5ff' };

  it('tell every part of a table apart from the rest', () => {
    const shown = { hidden: null, order: null };
    for (const pattern of TABLE_PATTERNS) {
      const look = patternLook(pattern, TONES);
      expect(Object.keys(look).every((part) => (TABLE_PARTS as readonly string[]).includes(part))).toBe(true);
      const styleAt = (more: Partial<SheetTable>, cell: string): string => {
        const { top, left } = at(cell);
        return JSON.stringify(tablePainter(table('A1:D6', { look, ...more }), shown, shown)(top, left));
      };
      const plain = styleAt({ rowBands: false }, 'B3');
      expect(styleAt({}, 'B3'), pattern).not.toBe(plain);
      expect(styleAt({}, 'B1'), pattern).not.toBe(plain);
      expect(styleAt({ rowBands: false, columnBands: true }, 'B3'), pattern).not.toBe(plain);
      expect(styleAt({ rowBands: false, firstColumn: true }, 'A3')).not.toBe(
        styleAt({ rowBands: false }, 'A3'),
      );
      expect(styleAt({ rowBands: false, lastColumn: true }, 'D3')).not.toBe(
        styleAt({ rowBands: false }, 'D3'),
      );
      expect(styleAt({ totals: true }, 'B6')).not.toBe(styleAt({}, 'B6'));
    }
  });
});
