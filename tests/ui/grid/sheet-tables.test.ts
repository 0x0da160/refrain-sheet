// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Tables on screen and on paper: the fills, the text and the lines the cells of one are drawn with. */
import { beforeEach, describe, expect, it } from 'vitest';
import type { CellRange } from '../../../src/core/clipboard';
import { DEFAULT_PRINT_SETTINGS } from '../../../src/core/print-layout';
import { parsePrintArea } from '../../../src/core/workbook/print-area';
import type { SheetTable } from '../../../src/core/workbook/sheet/tables';
import { Grid } from '../../../src/ui/grid';
import { printTab } from '../../../src/ui/print-view';
import { openRsfSheet } from '../../support/command-sheet';

const at = (text: string): CellRange => {
  const range = parsePrintArea(text);
  if (!range) throw new Error(`not a range: ${text}`);
  return range;
};
const TABLE: SheetTable = {
  ...at('B2:C5'),
  ...{ header: true, totals: false, rowBands: true, columnBands: false },
  ...{ firstColumn: true, lastColumn: false },
  look: {
    whole: { style: { borderTop: '#ff0000', borderBottom: '#ff0000' }, inside: { borderTop: '#00ff00' } },
    header: { style: { bold: true, textColor: '#ffffff', backgroundColor: '#112233' } },
    firstColumn: { style: { bold: true } },
    rowBand: { style: { backgroundColor: '#ddeeff' } },
  },
};

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

function open(rows: number, cols: number) {
  const sheet = openRsfSheet(
    Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (__, c) => `${r}:${c}`)),
  );
  const { state, commands, tab, doc } = sheet;
  doc.setTablesOn(undefined, [TABLE]);
  tab.readOnly = false;
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 520, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 900, configurable: true });
  document.body.append(grid.element);
  state.subscribe(() => grid.refresh());
  grid.refresh();
  return {
    ...sheet,
    grid,
    cell: (text: string) =>
      grid.element.querySelector<HTMLElement>(
        `.vcell[data-row="${at(text).top}"][data-col="${at(text).left}"]`,
      )!,
  };
}

describe('a table', () => {
  it('is drawn over its cells, blank ones too, and not beside them', () => {
    const { cell, doc, grid } = open(7, 4);
    const fills = (row: number): string[] =>
      ['A', 'B', 'C', 'D'].map((col) => cell(`${col}${row}`).style.backgroundColor);
    expect(fills(2)).toEqual(['', 'rgb(17, 34, 51)', 'rgb(17, 34, 51)', '']);
    expect(fills(3)).toEqual(['', 'rgb(221, 238, 255)', 'rgb(221, 238, 255)', '']);
    expect(fills(4)).toEqual(['', '', '', '']);
    expect(cell('C2').style.color).toBe('rgb(255, 255, 255)');
    expect(cell('B4').classList.contains('cell-bold')).toBe(true);
    expect(cell('C4').classList.contains('cell-bold')).toBe(false);
    // The dark look's light text could not be read on the light band.
    expect(cell('C3').classList.contains('light-fill')).toBe(true);
    expect(cell('C2').classList.contains('light-fill')).toBe(false);
    // Lines between two rows are drawn once, at the bottom of the upper one.
    expect([cell('C1'), cell('C3'), cell('C5')].map((el) => el.style.borderBottomColor)).toEqual([
      'rgb(255, 0, 0)',
      'rgb(0, 255, 0)',
      'rgb(255, 0, 0)',
    ]);

    doc.setCellStyleOn(undefined, 2, 2, { backgroundColor: '#ffff00' });
    doc.setCell(2, 1, '');
    grid.refresh();
    expect(fills(3)).toEqual(['', 'rgb(221, 238, 255)', 'rgb(255, 255, 0)', '']);
  });

  it('is printed as it is drawn, with the rows of it that hold nothing', () => {
    const { state, tab, doc } = open(9, 4);
    for (let row = 0; row < 9; row++) {
      for (let col = 0; col < 4; col++) doc.setCell(row, col, row === 1 && col === 1 ? 'Item' : '');
    }
    const drawn: string[][] = [];
    const win = {
      document,
      onafterprint: null,
      addEventListener: window.addEventListener.bind(window),
      removeEventListener: window.removeEventListener.bind(window),
      print: () => {
        for (const row of document.querySelectorAll('.print-table tr')) {
          drawn.push([...row.querySelectorAll<HTMLElement>('td')].map((el) => el.style.backgroundColor));
        }
        window.dispatchEvent(new Event('afterprint'));
      },
    } as unknown as Window;
    expect(printTab(state, tab, DEFAULT_PRINT_SETTINGS, win)).toBeNull();
    const [dark, band] = ['rgb(17, 34, 51)', 'rgb(221, 238, 255)'];
    expect(drawn).toEqual([
      ['', '', ''],
      ['', dark, dark],
      ['', band, band],
      ['', '', ''],
      ['', band, band],
    ]);
  });
});
