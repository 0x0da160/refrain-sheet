// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import type { AxisStep, SheetSteps } from '../../src/core/interchange/xlsx/axis-steps';
import {
  FormulaMover,
  type LostColumns,
  readFileFormula,
  type SheetFate,
} from '../../src/core/interchange/xlsx/file-refs';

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

const mover = (fates = FATES, lost?: LostColumns): FormulaMover =>
  new FormulaMover((name) => fates[name.toLowerCase()], lost);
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
    const lost: LostColumns = new Map<string, ReadonlySet<string> | 'all'>([
      ['sales', 'all'],
      ['stock', new Set(['price [€]'])],
    ]);
    const read = readFileFormula(
      "SUM(Sales[Qty])+SUM(stock[Price '[€']])+SUM(Stock[[#All],[Qty]])+ROWS(sales)",
    );
    expect(mover(FATES, lost).move(read, 'S')).toBe(
      'SUM(#REF!)+SUM(#REF!)+SUM(Stock[[#All],[Qty]])+ROWS(#REF!)',
    );
    expect(mover(FATES, lost).reaches(read, 'jan')).toBe(true);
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
