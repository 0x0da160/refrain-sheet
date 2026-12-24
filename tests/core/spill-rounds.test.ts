// SPDX-License-Identifier: MIT
/**
 * Formulas that fill several cells and read the cells others fill: whatever
 * the order they are in, each shows what it gives for the values around it.
 */
import { describe, expect, it } from 'vitest';
import { CellMarks } from '../../src/core/workbook/cell-marks';
import { RsfDocument } from '../../src/core/workbook/rsf-document';

const SIZE = 9;
const LETTERS = 'ABCDEFGHI';

/** Repeatable random whole numbers below `n`. */
function randomFrom(seed: number): (n: number) => number {
  let state = seed;
  return (n) => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

/** The formulas and numbers of one small worksheet, by `"row,col"`. */
function randomCells(random: (n: number) => number): Map<string, string> {
  const name = (row: number, col: number): string =>
    `${LETTERS[Math.min(col, SIZE - 1)]}${Math.min(row, SIZE - 1) + 1}`;
  const cell = (): string => name(random(SIZE), random(SIZE));
  const range = (rows = 4, cols = 3): string => {
    const [row, col] = [random(SIZE), random(SIZE)];
    return `${name(row, col)}:${name(row + random(rows), col + random(cols))}`;
  };
  const column = range(5, 1);
  const formulas = [
    () => `=SEQUENCE(${random(3) + 1},${random(3) + 1})`,
    () => `=SEQUENCE(MIN(3,ABS(MAX(${range()})))+1)`,
    () => `=${range()}+1`,
    () => `=${range()}*${cell()}`,
    () => `=SORT(${range()},1,-1)`,
    () => `=FILTER(${column},${column}>${random(4)})`,
    () => `=SUM(${range()})`,
    () => `=UNIQUE(${range()})`,
    () => `=TRANSPOSE(${range()})`,
    () => `=${cell()}+1`,
    () => `=IF(${cell()}>2,${range()},${range()})`,
  ];
  const cells = new Map<string, string>();
  for (let i = 0; i < 8; i++) {
    const text = i < 6 ? formulas[random(formulas.length)]() : String(random(6));
    cells.set(`${random(SIZE)},${random(SIZE)}`, text);
  }
  return cells;
}

function sheetOf(cells: ReadonlyMap<string, string>): RsfDocument {
  const doc = RsfDocument.empty('t.rsf', SIZE, SIZE);
  for (const [key, text] of cells) {
    const [row, col] = key.split(',').map(Number);
    doc.setCell(row, col, text);
  }
  return doc;
}

/** What every cell shows, by `"row,col"`. */
function shownBy(doc: RsfDocument): Map<string, string> {
  const shown = new Map<string, string>();
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      shown.set(`${row},${col}`, doc.getDisplayValue(row, col));
    }
  }
  return shown;
}

/** The cells as they show, but for one formula and what it fills: the formula is left to give that itself. */
function withOnly(key: string, cells: ReadonlyMap<string, string>, doc: RsfDocument): Map<string, string> {
  const alone = new Map<string, string>();
  for (const [place, text] of shownBy(doc)) {
    const [row, col] = place.split(',').map(Number);
    const anchor = doc.spillAnchorAt(doc.activeSheet.id, row, col);
    if (place !== key && text !== '' && !(anchor && `${anchor.row},${anchor.col}` === key)) {
      alone.set(place, text.startsWith('#') ? `=${text}` : text);
    }
  }
  return alone.set(key, cells.get(key) ?? '');
}

describe('formulas that read what others fill', () => {
  it('agree with one another on random worksheets', () => {
    let compared = 0;
    let chained = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const cells = randomCells(randomFrom(seed));
      const doc = sheetOf(cells);
      const shown = shownBy(doc);
      if (Array.from(shown.values()).includes('#CYCLE!')) {
        continue;
      }
      for (const [key, text] of cells) {
        if (text.startsWith('=')) {
          const alone = withOnly(key, cells, doc);
          expect(shownBy(sheetOf(alone)), `${seed}: ${key} in ${JSON.stringify([...cells])}`).toEqual(shown);
          compared += 1;
          chained += alone.size > cells.size ? 1 : 0;
        }
      }
    }
    expect(compared).toBeGreaterThan(1000);
    expect(chained).toBeGreaterThan(500);
  });

  it('settle when what they fill depends on what others fill', () => {
    const doc = RsfDocument.empty('t.rsf', 60, 70);
    // Every row counts what the one below it fills, and fills one cell more.
    for (let row = 0; row < 60; row++) {
      doc.setCell(row, 0, row === 59 ? '=SEQUENCE(1,3)' : `=SEQUENCE(1,COUNT(B${row + 2}:BR${row + 2})+2)`);
    }
    expect(doc.getDisplayValue(0, 61)).toBe('62');
    expect(doc.getDisplayValue(0, 62)).toBe('');
  });

  it('are circular references when they never settle', () => {
    const doc = RsfDocument.empty('t.rsf', 20, 10);
    // Each fills three cells while the other fills one, and the other way round.
    doc.setCell(0, 0, '=SEQUENCE(IF(ISNUMBER(C2),1,3))');
    doc.setCell(0, 2, '=SEQUENCE(IF(ISNUMBER(A2),3,1))');
    doc.setCell(0, 4, '=SEQUENCE(2)');
    expect([doc.getDisplayValue(0, 0), doc.getDisplayValue(0, 2)]).toEqual(['#CYCLE!', '#CYCLE!']);
    expect(doc.getDisplayValue(1, 4)).toBe('2');
  });

  it('are none for formulas that take one cell of a range they are in', () => {
    const doc = RsfDocument.empty('t.rsf', 60, 6);
    doc.setCell(0, 0, '5');
    for (let row = 1; row < 60; row++) {
      doc.setCell(row, 0, '=INDEX(A:A,ROW()-1)+1');
    }
    doc.setCell(1, 2, '=SUM(INDEX(A1:F9,1,1),INDEX(A2:F2,1))');
    doc.setCell(0, 4, '=A1:A2*2');
    expect([doc.getDisplayValue(59, 0), doc.getDisplayValue(1, 0)]).toEqual(['64', '6']);
    expect([doc.getDisplayValue(1, 2), doc.getDisplayValue(1, 4)]).toEqual(['11', '12']);
    doc.setCell(2, 2, '=INDEX(C1:C9,3)');
    expect(doc.getDisplayValue(2, 2)).toBe('#CYCLE!');
  });
});

describe('marks on cells', () => {
  it('are found by column and taken away', () => {
    const marks = new CellMarks();
    for (const [row, col] of [
      [0, 0],
      [31, 0],
      [32, 0],
      [5000, 0],
      [1023, 2],
      [1024, 2],
      [7, 16383],
    ]) {
      marks.add(row, col);
    }
    expect(marks.takeIn({ top: 1, bottom: 4999, left: 0, right: 3 })).toEqual([
      { top: 31, bottom: 32, left: 0, right: 0 },
      { top: 1023, bottom: 1024, left: 2, right: 2 },
    ]);
    expect(marks.takeIn({ top: 0, bottom: 1_048_575, left: 0, right: 16383 })).toEqual([
      { top: 0, bottom: 5000, left: 0, right: 0 },
      { top: 7, bottom: 7, left: 16383, right: 16383 },
    ]);
    expect(marks.takeIn({ top: 0, bottom: 1_048_575, left: 0, right: 16383 })).toEqual([]);
  });
});
