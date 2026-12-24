// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Tables while a person works on the sheet: how their cells look, and what moving, inserting and undoing do. */
import { describe, expect, it } from 'vitest';
import { sheetLook, shownLook } from '../../../src/app/state/shown-look';
import type { CellRange } from '../../../src/core/clipboard';
import { parsePrintArea, printAreaToText } from '../../../src/core/workbook/print-area';
import type { SheetTable } from '../../../src/core/workbook/sheet/tables';
import { openRsfSheet } from '../../support/command-sheet';

const at = (text: string): CellRange => {
  const range = parsePrintArea(text);
  if (!range) throw new Error(`not a range: ${text}`);
  return range;
};
const fill = (digit: string) => ({ style: { backgroundColor: `#${digit.repeat(6)}` } });
/** A table with a header (1), rows in turns (a, b) and totals (9). */
const table = (range: string, more: Partial<SheetTable> = {}): SheetTable => ({
  ...at(range),
  ...{ header: true, totals: false, rowBands: true, columnBands: false },
  ...{ firstColumn: false, lastColumn: false },
  look: { header: fill('1'), totals: fill('9'), rowBand: fill('a'), rowBandNext: fill('b') },
  ...more,
});

/** A sheet of 8 × 5 cells that hold their row, from 8 down to 1, with `tables`. */
function open(...tables: SheetTable[]) {
  const sheet = openRsfSheet(
    Array.from({ length: 8 }, (_, r) => Array.from({ length: 5 }, () => String(8 - r))),
  );
  const { state, tab, doc } = sheet;
  doc.setTablesOn(undefined, tables);
  doc.markSaved();
  return {
    ...sheet,
    /** The first digit of the fill of each cell of a column, from the top row to the last. */
    fills: (col = 0, look = shownLook(state, tab)) =>
      Array.from({ length: doc.rowCount }, (_, row) => look(row, col)?.backgroundColor?.[1] ?? '.').join(''),
    ranges: () => doc.activeSheet.tables.map((own) => printAreaToText(own)).join(' '),
  };
}

describe('the cells of a table', () => {
  it('look as the table says, under their own style, which stays theirs', () => {
    const { doc, state, tab, fills } = open(table('A2:B6', { totals: true }));
    expect(fills()).toBe('.1aba9..');
    expect(fills(2)).toBe('........');
    doc.setCellStyleOn(undefined, 2, 0, { backgroundColor: '#cccccc' });
    doc.setCellStyleOn(undefined, 3, 0, { bold: true });
    expect(fills()).toBe('.1cba9..');
    expect(shownLook(state, tab)(3, 0)).toEqual({ bold: true, backgroundColor: '#bbbbbb' });
    // A table never writes to the cells.
    expect(doc.activeSheet.getStyle(3, 0)).toEqual({ bold: true });
    expect(doc.activeSheet.getStyle(4, 0)).toBeNull();
  });

  it('keep their bands in turns while the sheet is filtered, sorted, or has hidden rows', () => {
    const { doc, state, tab, fills } = open(table('A1:B8'));
    expect(fills()).toBe('1abababa');
    doc.setHiddenLinesOn(undefined, 'row', [{ from: 2, to: 2 }]);
    expect(fills().replace(/^(..)./, '$1_')).toBe('1a_babab');
    // Another sheet's print goes by what is hidden there, too.
    expect(fills(0, sheetLook(doc, doc.activeSheet)).replace(/^(..)./, '$1_')).toBe('1a_babab');
    doc.setHiddenLinesOn(undefined, 'row', []);
    state.setFilter(tab, {
      ...at('A1:B8'),
      headerRow: true,
      columns: [{ col: 0, join: 'and', conditions: [], values: ['6', '5', '3', '1'] }],
    });
    // The shown rows are 1, 3, 4, 6 and 8.
    expect([...fills()].filter((_, row) => [0, 2, 3, 5, 7].includes(row)).join('')).toBe('1abab');
    state.setFilter(tab, null);
    state.setSort(tab, { ...at('A1:B8'), headerRow: true, keys: [{ col: 0, ascending: true }] });
    const order = state.sortOrder(tab)!;
    expect(order[1]).toBe(7);
    expect(order.map((row) => fills()[row]).join('')).toBe('1abababa');
  });
});

describe('a table', () => {
  it('goes along with its rows and columns, and comes back by undoing', () => {
    const { state, tab, ranges, fills } = open(table('B2:C5'));
    state.insertRows(tab, 3, 2);
    expect([ranges(), fills(1)]).toEqual(['B2:C7', '.1ababa...']);
    state.insertCols(tab, 0, 1);
    expect(ranges()).toBe('C2:D7');
    state.deleteRows(tab, 1, 1);
    // The header is gone with its row, so the bands start with the first one that is left.
    expect([ranges(), fills(2)]).toEqual(['C2:D6', '.ababa...']);
    state.moveAxis(tab, 'row', 0, 1, 7);
    expect(ranges()).toBe('C1:D5');
    for (let step = 0; step < 4; step++) state.undo(tab);
    expect([ranges(), fills(1)]).toEqual(['B2:C5', '.1aba...']);
    for (let step = 0; step < 4; step++) state.redo(tab);
    expect(ranges()).toBe('C1:D5');
    expect(tab.doc.isDirty).toBe(true);
  });

  it('is moved with its cells when all of them are moved, in the same undo step', async () => {
    const { commands, state, tab, ranges } = open(table('A1:B3'), table('D1:E3', { name: 'Other' }));
    expect(await commands.moveRange(tab, at('A1:B3'), 4, 1)).toBe(true);
    expect(ranges()).toBe('D1:E3 B5:C7');
    state.undo(tab);
    expect(ranges()).toBe('A1:B3 D1:E3');
    expect(await commands.moveRange(tab, at('A1:B3'), 0, 3)).toBe(true);
    expect(ranges()).toBe('D1:E3');
    expect(tab.doc.kind === 'rsf' && tab.doc.activeSheet.tables[0].name).toBeFalsy();
    state.undo(tab);
    expect(await commands.moveRange(tab, at('A1:A3'), 4, 0)).toBe(true);
    expect(ranges()).toBe('A1:B3 D1:E3');
  });

  it('comes along with a copy of its sheet', () => {
    const { state, tab, doc } = open(table('A1:B3', { name: 'Sales' }));
    state.duplicateSheet(tab, doc.sheets[0].id, 'Copy');
    expect(doc.sheets[1].tables).toEqual(doc.sheets[0].tables);
    state.setActiveSheet(tab, doc.sheets[1].id);
    state.insertRows(tab, 0, 1);
    expect(doc.sheets.map(({ tables }) => tables[0].top)).toEqual([0, 1]);
  });
});
