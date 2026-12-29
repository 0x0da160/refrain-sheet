// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import type { AxisStep, SheetSteps } from '../../../../src/core/interchange/xlsx/axis-steps';
import {
  FormulaMover,
  type TableFates,
  readFileFormula,
  type SheetFate,
} from '../../../../src/core/interchange/xlsx/file-refs';

const steps = (rows: AxisStep[], cols: AxisStep[] = []): SheetSteps => ({ rows, cols });
const NONE = steps([]);
/** One row more above row 3, and the worksheets renamed, deleted or left alone. */
const FATES: Record<string, SheetFate> = {
  s: { name: 'S', steps: steps([{ kind: 'insert', at: 2, count: 1 }]) },
  'old name': { name: "It's new", steps: NONE },
  gone: { name: null, steps: NONE },
  jan: { name: 'Jan', steps: NONE },
  mar: { name: 'März', steps: NONE },
};

const mover = (fates = FATES, tables?: TableFates): FormulaMover =>
  new FormulaMover((name) => fates[name.toLowerCase()], tables);
const moved = (text: string, home = 'S'): string => mover().move(readFileFormula(text), home);

describe('formulas of an .xlsx file after a change of places', () => {
  it('follows cells, ranges, whole rows and columns', () => {
    expect(moved('A2+A3+$B$3+C$10')).toBe('A2+A4+$B$4+C$11');
    expect(moved('SUM(A1:B9,A3:A2)')).toBe('SUM(A1:B10,A4:A2)');
    expect(moved('SUM(2:5)+SUM($3:$3)+SUM(C:$E)')).toBe('SUM(2:6)+SUM($4:$4)+SUM(C:$E)');
    expect(moved('A3#')).toBe('A4#');
  });

  it('follows references that name their worksheet, under its new name', () => {
    expect(moved("S!A3+s!A3+'S'!A3", 'jan')).toBe("S!A4+S!A4+'S'!A4");
    expect(moved("'Old name'!A3:B4")).toBe("'It''s new'!A3:B4");
    expect(moved("SUM(Jan:Mar!A3)+SUM('Jan:Mar'!B1)")).toBe("SUM('Jan:März'!A3)+SUM('Jan:März'!B1)");
  });

  it('follows worksheets without the quotes they should have, and leaves names with a middle dot alone', () => {
    const fates = { ...FATES, '2024_plan': { name: '2025_plan', steps: FATES.s.steps } };
    const move = (text: string): string => mover(fates).move(readFileFormula(text), 'jan');
    expect(move('2024_plan!A3+1')).toBe("'2025_plan'!A4+1");
    expect(move('売上・A3+ﾃﾞｰﾀ･A3+S!A3')).toBe('売上・A3+ﾃﾞｰﾀ･A3+S!A4');
    expect(move('SUM(_xlfn._TRO_ALL(S!A1:B9))')).toBe('SUM(_xlfn._TRO_ALL(S!A1:B10))');
  });

  it('writes #REF! for what is gone', () => {
    expect(moved('Gone!A3+SUM(gone!A:B)+1')).toBe('#REF!+SUM(#REF!)+1');
    const deleted = { s: { name: 'S', steps: steps([{ kind: 'delete', at: 0, count: 3 }]) } };
    expect(mover(deleted).move(readFileFormula('A2+SUM(A1:A3)+SUM(A1:A9)'), 'S')).toBe(
      '#REF!+SUM(#REF!)+SUM(A1:A6)',
    );
    const last = { s: { name: 'S', steps: steps([{ kind: 'insert', at: 0, count: 1 }]) } };
    expect(mover(last).move(readFileFormula('A1048576'), 'S')).toBe('#REF!');
  });

  it('passes over texts, numbers, functions, names, arrays, errors and links to other files', () => {
    for (const text of [
      '"A3"&"say ""A3"""',
      'LOG10(5)+DAYS360(1,2)+_xlfn.ABC3(1)',
      '1E3+2.5e-3+.5',
      'A3B+Tax_2026+TRUE+月3+x.A3',
      '{1,2;"A3",#N/A}',
      '#REF!+#DIV/0!',
      '[1]S!A3+[1]!Total+SUM([2]S:T!A3:A9)',
      "'[Book 2.xlsx]S'!A3+'C:\\d\\[b.xlsx]S'!$A$3",
      'XFE3+A1048577+A0',
      'Sales[A3]+Sales[[#This Row],[B3]:[C3]]+[@A3]',
      '"open A3',
    ]) {
      expect(moved(text), text).toBe(text);
    }
  });

  it('leaves formulas on worksheets the file does not know alone', () => {
    expect(moved('Other!A3+A3', 'nowhere')).toBe('Other!A3+A3');
  });

  it('writes #REF! for tables, and for columns of them, that are gone', () => {
    const lost: TableFates = new Map([
      ['sales', { lost: 'all' as const }],
      ['stock', { lost: new Set(['price [€]']) }],
    ]);
    const read = readFileFormula(
      "SUM(Sales[Qty])+SUM(stock[Price '[€']])+SUM(Stock[[#All],[Qty]])+ROWS(sales)",
    );
    expect(mover(FATES, lost).move(read, 'S')).toBe(
      'SUM(#REF!)+SUM(#REF!)+SUM(Stock[[#All],[Qty]])+ROWS(#REF!)',
    );
    expect(mover(FATES, lost).reaches(read, 'jan')).toBe(true);
  });

  it('calls the columns of tables what they are called now', () => {
    const names = [
      ['qty', 'Pieces'],
      ['price [€]', "Unit's price, #1"],
      ['unit', 'x_1 個'],
    ] as const;
    const tables: TableFates = new Map([['stock', { lost: new Set<string>(), renamed: new Map(names) }]]);
    const now = (text: string): string => {
      const own = mover(FATES, tables);
      expect(own.reaches(own.read(text, 'jan'), 'jan'), text).toBe(
        own.move(own.read(text, 'jan'), 'jan') !== text,
      );
      return own.move(own.read(text, 'jan'), 'jan');
    };
    expect(now('SUM(stock[Qty])+Stock[[#This Row],[QTY]]*2')).toBe(
      'SUM(stock[Pieces])+Stock[[#This Row],[Pieces]]*2',
    );
    expect(now('SUM(Stock[[Unit]:[Qty]])+Stock[@Unit]')).toBe(
      'SUM(Stock[[x_1 個]:[Pieces]])+Stock[[#This Row],[x_1 個]]',
    );
    expect(now("SUM(Stock[Price '[€']])")).toBe("SUM(Stock[[Unit''s price, '#1]])");
    for (const text of ['Other[Qty]', 'Stock[[#Totals],[Note]]', 'Stock[#All]', '"Stock[Qty]"', 'Stock']) {
      expect(now(text), text).toBe(text);
    }
  });

  it('names the cells of a table that is only cells now', () => {
    const cells = {
      ...{ sheet: 'S', top: 1, left: 0, bottom: 4, right: 2, headerRows: 1, totalRows: 1 },
      columns: new Map([
        ['item', 0],
        ['qty', 1],
        ['price', 2],
      ]),
    };
    const own = mover(FATES, new Map([['sales', { lost: 'all' as const, cells }]]));
    const now = (text: string, home: string, row?: number): string =>
      own.move(own.read(text, home, row), home);
    // Rows go down by what FATES inserts on the worksheet S.
    const still = mover({}, new Map([['sales', { lost: 'all' as const, cells }]]));
    const plain = (text: string, home: string, row?: number): string =>
      still.move(still.read(text, home, row), home);
    expect(plain('SUM(Sales[Qty])', 'S')).toBe('SUM($B$3:$B$4)');
    expect(plain('SUM(sales[[Qty]:[Price]])+ROWS(Sales)', 'Jan')).toBe('SUM(S!$B$3:$C$4)+ROWS(S!$A$3:$C$4)');
    expect(plain('Sales[[#This Row],[Qty]]*Sales[[#Totals],[Price]]', 's', 2)).toBe('$B3*$C$5');
    expect(plain('COUNTA(Sales[#Headers])&Sales[[#All],[Item]]', 'S')).toBe('COUNTA($A$2:$C$2)&$A$2:$A$5');
    // Where it names nothing there is nothing to put in its place.
    expect(plain('Sales[[#This Row],[Qty]]+Sales[Gone]', 'S', 9)).toBe('#REF!+#REF!');
    expect(now('SUM(Sales[Qty])', 'Jan')).toBe(own.move(own.read('SUM(S!$B$3:$B$4)', 'Jan'), 'Jan'));
  });

  it('names the table a formula is in where that has no name and would not be right', () => {
    const area = { top: 1, left: 0, bottom: 4, right: 2 };
    const home = { name: 'Sales', sheet: 'S', area, stays: (row: number) => row < 4 };
    const fate = { lost: new Set(['note']), renamed: new Map([['qty', 'Pieces']]), home };
    const own = mover({}, new Map([['sales', fate]]));
    const now = (text: string, row = 2, col = 1, sheet = 's'): string =>
      own.move(own.read(text, sheet, row, col), sheet);
    expect(now('SUBTOTAL(109,[Qty])')).toBe('SUBTOTAL(109,Sales[Pieces])');
    expect(now('[@Qty]*[[#This Row],[Price]]')).toBe(
      'Sales[[#This Row],[Pieces]]*Sales[[#This Row],[Price]]',
    );
    expect(now('SUM([Note])+1')).toBe('SUM(#REF!)+1');
    // All is well with the other columns, but not in a cell that is out of the table now.
    expect(now('SUM([Price])')).toBe('SUM([Price])');
    expect(now('SUM([Price])', 4)).toBe('SUM(Sales[Price])');
    // Brackets that are a link to another file, and cells that are in no table.
    for (const text of ['[1]S!A3+[1]!Qty', '"[Qty]"', "[1]'S'!A3"]) {
      expect(now(text, 4), text).toBe(text);
    }
    expect(now('SUM([Qty])', 5)).toBe('SUM([Qty])');
    expect(now('SUM([Qty])', 2, 3)).toBe('SUM([Qty])');
    expect(now('SUM([Qty])', 2, 1, 'T')).toBe('SUM([Qty])');
  });

  it('tells what the change reaches', () => {
    const reaches = (text: string, home: string): boolean => mover().reaches(readFileFormula(text), home);
    expect(reaches('A1', 'S')).toBe(true);
    expect(reaches('A1', 'jan')).toBe(false);
    expect(reaches('jan!A1', 'mar')).toBe(true); // written in another case
    expect(reaches('Jan!A1+S!A1', 'Jan')).toBe(true);
    expect(reaches('SUM(Jan:Mar!A1)', 'Jan')).toBe(true);
    expect(reaches('Total+"S!A1"', 'Jan')).toBe(false);
  });

  it('follows a list of ranges as something over them, not a reference to them', () => {
    const away = { s: { name: 'S', steps: steps([{ kind: 'move', at: 4, count: 1, to: 9 }]) } };
    const area = readFileFormula('S!$A$1:$B$5,S!$D$1:$D$2');
    expect(mover(away).moveRanges(area)).toBe('S!$A$1:$B$4,S!$D$1:$D$2');
    expect(mover(away).move(area, '')).toBe('S!$A$1:$B$9,S!$D$1:$D$2');
  });

  it('moves a copy of a formula from where the copy is', () => {
    const read = readFileFormula('A1+$A$1');
    expect(mover().move(read, 'S', 2, 1)).toBe('B4+$A$1');
    // Going past the edge of the worksheet comes in on the other side, as the format says.
    expect(mover().move(readFileFormula('A1'), 'jan', -1, -1)).toBe('XFD1048576');
  });

  it('knows when two copies of a formula still are', () => {
    const stays = (
      text: string,
      one: [number, number],
      other: [number, number],
      apart: [number, number],
    ): boolean => mover().staysCopy(readFileFormula(text), 'S', one, other, apart);
    expect(stays('A1', [0, 0], [1, 0], [1, 0])).toBe(true);
    expect(stays('A1', [0, 0], [2, 0], [3, 0])).toBe(true); // both the cell and what it names moved
    expect(stays('A1', [0, 0], [2, 0], [2, 0])).toBe(false);
    expect(stays('A$1:A1', [0, 0], [4, 0], [5, 0])).toBe(true);
    expect(stays('gone!A1', [0, 0], [1, 0], [1, 0])).toBe(false);
  });
});
