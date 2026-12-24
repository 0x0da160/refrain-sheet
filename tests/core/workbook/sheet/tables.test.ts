// SPDX-License-Identifier: MIT
/**
 * The tables of a worksheet (`src/core/workbook/sheet/tables.ts`): what changes to the
 * sheet make of them, and the `.rsf` key.
 */
import { describe, expect, it } from 'vitest';
import type { CellRange } from '../../../../src/core/clipboard';
import { parsePrintArea, printAreaToText } from '../../../../src/core/workbook/print-area';
import { tablesFromJson, tablesToJson } from '../../../../src/core/rsf/tables';
import {
  MAX_SHEET_TABLES,
  MAX_TABLE_NAME,
  moveTables,
  type SheetTable,
  type SheetTables,
  shiftTablesForDelete,
  shiftTablesForInsert,
  tableIndex,
  tablesAfterRangeMove,
  tablesEqual,
  tidyTables,
} from '../../../../src/core/workbook/sheet/tables';

const at = (text: string): CellRange => {
  const range = parsePrintArea(text);
  if (!range) throw new Error(`not a range: ${text}`);
  return range;
};
/** `A1:C4` with a header, `A1:C4+` with totals too, `A1:C4-` with neither. */
const tables = (text: string): SheetTable[] =>
  text.split(' ').map((part) => ({
    ...at(part.replace(/[+-]$/, '')),
    ...{ header: !part.endsWith('-'), totals: part.endsWith('+') },
    ...{ rowBands: true, columnBands: false, firstColumn: false, lastColumn: false, look: null },
  }));
const text = (list: SheetTables): string =>
  list
    .map((own) => printAreaToText(own) + (own.totals ? (own.header ? '+' : '_') : own.header ? '' : '-'))
    .join(' ');

describe('the tables of a worksheet', () => {
  it('are in the order of the cells, on the sheet, and never over each other', () => {
    const list = tidyTables(tables('C6:D9+ A1:B3 B3:C4 E1:Z3 Q1:R2'), 8, 7);
    // What is cut off at the bottom takes the totals along.
    expect(text(list)).toBe('A1:B3 E1:G3 C6:D8');
    expect(tableIndex(list).at(2, 1)).toBe(list[0]);
    expect(tableIndex(list).at(3, 1)).toBeNull();
    expect(tidyTables(tables('B2:C3'), 9, 9)).toEqual(tables('B2:C3'));
  });

  it('take rows and columns that are inserted inside them', () => {
    const insert = (own: string, axis: 'row' | 'col', index: number, count: number): string =>
      text(shiftTablesForInsert(tables(own), axis, index, count));
    expect(insert('B2:D6+', 'row', 3, 2)).toBe('B2:D8+');
    expect(insert('B2:D6+', 'row', 1, 1)).toBe('B3:D7+');
    expect(insert('B2:D6+', 'row', 6, 1)).toBe('B2:D6+');
    expect(insert('B2:D6+', 'col', 2, 1)).toBe('B2:E6+');
    expect(insert('B2:D6+', 'col', 1, 1)).toBe('C2:E6+');
  });

  it('lose their header and their totals with the row, and are gone with the last one', () => {
    const remove = (own: string, axis: 'row' | 'col', index: number, count: number): string =>
      text(shiftTablesForDelete(tables(own), axis, index, count));
    expect(remove('B2:D6+', 'row', 1, 1)).toBe('B2:D5_');
    expect(remove('B2:D6+', 'row', 5, 1)).toBe('B2:D5');
    expect(remove('B2:D6+', 'row', 2, 2)).toBe('B2:D4+');
    expect(remove('B2:D6+', 'col', 1, 1)).toBe('B2:C6+');
    expect(remove('B2:D6+ F1:G2', 'row', 1, 5)).toBe('F1:G1');
    expect(remove('B2:D6+', 'col', 0, 9)).toBe('');
  });

  it('keep their place when rows only change theirs inside them, and their header on top', () => {
    const move = (own: string, axis: 'row' | 'col', from: number, count: number, to: number): string =>
      text(moveTables(tables(own), axis, from, count, to));
    expect(move('B2:D6+', 'row', 2, 1, 5)).toBe('B2:D6+');
    expect(move('B2:D6-', 'row', 1, 1, 6)).toBe('B2:D6-');
    expect(move('B2:D6', 'col', 1, 1, 4)).toBe('B2:D6');
    // As a whole, and another row from one side of it to the other.
    expect(move('B2:D6+', 'row', 1, 5, 9)).toBe('B5:D9+');
    expect(move('B2:D6+', 'row', 0, 1, 9)).toBe('B1:D5+');
  });

  it('go along with their cells when all of them are moved, and replace the ones there', () => {
    const move = (own: string, from: string, to: string): string =>
      text(tablesAfterRangeMove(tables(own), at(from), at(to)));
    expect(move('A1:B3+ E1:F2', 'A1:C4', 'D6:F9')).toBe('E1:F2 D6:E8+');
    expect(move('A1:B3 E1:F2', 'A1:B3', 'E1:F3')).toBe('E1:F3');
    // Not with a part of its cells, and not into a part of another one.
    expect(move('A1:B3', 'A1:B2', 'D1:E2')).toBe('A1:B3');
    expect(move('A1:B3 E1:H9', 'A1:B3', 'E2:F4')).toBe('E1:H9');
  });

  it('are the same list, so that nothing is saved or undone, when none is touched', () => {
    const list = tables('B2:D6+');
    expect(shiftTablesForInsert(list, 'row', 7, 1)).toBe(list);
    expect(shiftTablesForDelete(list, 'col', 5, 1)).toBe(list);
    expect(moveTables(list, 'row', 7, 1, 9)).toBe(list);
    expect(moveTables(list, 'row', 2, 1, 5)).toBe(list);
    expect(tablesAfterRangeMove(list, at('F1:G2'), at('F3:G4'))).toBe(list);
    expect(tablesEqual(list, tables('B2:D6+'))).toBe(true);
    expect(tablesEqual(list, tables('B2:D6'))).toBe(false);
    expect(tablesEqual(list, [{ ...list[0], name: 'Sales' }])).toBe(false);
    expect(tablesEqual(list, [{ ...list[0], look: {} }])).toBe(false);
  });
});

describe('the tables in an .rsf file', () => {
  const fail = (reason = 'bad-shape'): never => {
    throw new Error(reason);
  };
  const read = (value: unknown): SheetTable[] => tablesFromJson(value, 20, 10, fail);
  const list: SheetTable[] = [
    {
      ...at('A3:C9'),
      ...{ name: '売上', header: true, totals: true, rowBands: true, columnBands: false },
      ...{ firstColumn: true, lastColumn: false },
      look: {
        whole: {
          style: {
            textColor: '#112233',
            borderTop: '#000000',
            borderTopStyle: 'dashed',
            borderTopWidth: 'medium',
          },
          inside: { borderLeft: '#445566' },
        },
        header: { style: { bold: true, backgroundColor: '#3366cc' } },
        rowBand: { style: { backgroundColor: '#eeeeee' }, size: 2 },
      },
    },
    { ...tables('E1:F2-')[0], rowBands: false },
  ];

  it('are written without what goes without saying, and read back as they were', () => {
    const json = tablesToJson(list);
    expect(json[0]).toMatchObject({ range: 'A3:C9', name: '売上', totals: true, rowBands: true });
    expect(json[0]).not.toHaveProperty('header');
    expect(json[0].look).toMatchObject({
      header: { backgroundColor: '#3366cc' },
      rowBand: { size: 2 },
      whole: { inside: { borderLeft: '#445566' } },
    });
    expect(json[1]).toEqual({ range: 'E1:F2', header: false });
    const back = read(JSON.parse(JSON.stringify(json)));
    expect(tablesEqual(back, tidyTables(list, 20, 10))).toBe(true);
    expect(back).toEqual(tidyTables(list, 20, 10));
  });

  it('are cut to the sheet, without what is over another one or not known', () => {
    const back = read([
      { range: 'I18:Z99', totals: true, look: { glitter: { bold: true }, rowBand: { shine: 1 } } },
      { range: 'I19:J20' },
      { range: 'L1:M2' },
    ]);
    expect(text(back)).toBe('I18:J20');
    expect(back[0].look).toEqual({ rowBand: { style: {} } });
  });

  it('are refused when they are none', () => {
    const wrong: unknown[] = [
      ...[{}, 'A1:B2', [null], ['A1:B2'], [{}], [{ range: 'a1:b2' }], [{ range: 'B2:A1' }], [{ range: 5 }]],
      ...[{ name: 5 }, { header: 1 }, { look: 'blue' }, { look: null }, { look: { header: [] } }].map(
        (own) => [{ range: 'A1:B2', ...own }],
      ),
      ...[{ size: 0 }, { size: 1.5 }, { size: 10 }, { backgroundColor: 'red' }, { inside: 'x' }].map(
        (own) => [{ range: 'A1:B2', look: { rowBand: own } }],
      ),
    ];
    for (const value of wrong) {
      expect(() => read(value), JSON.stringify(value)).toThrow('bad-shape');
    }
    const many = Array.from({ length: MAX_SHEET_TABLES + 1 }, () => ({ range: 'A1:A1' }));
    expect(() => read(many)).toThrow('too-large');
    expect(() => read([{ range: 'A1:B2', name: 'n'.repeat(MAX_TABLE_NAME + 1) }])).toThrow('too-large');
  });
});
