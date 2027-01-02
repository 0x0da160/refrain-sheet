// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A file without formats (CSV, TSV, a JSON table) shows the row that names its
 * columns as a heading, with the menu of each column on it, and has a choice
 * of how far apart its rows are (design system D-110). Neither is in the file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type ColumnMenuInput, type ColumnMenuResult } from '../../../src/app/commands';
import { AppState, type Tab } from '../../../src/app/state';
import { getRowSpacing, ROW_SPACINGS, type RowSpacing } from '../../../src/app/table-view';
import type { EditorDocument } from '../../../src/core/editor-document';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Grid, ROW_HEIGHT } from '../../../src/ui/grid';
import { asCsv, doc, saved, utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

const ORDERS = 'item,price,on\napple,120,2026-11-01\npear,80,2026-11-02\nfig,95,2026-11-03\n';

function setup(file: EditorDocument, result: ColumnMenuResult | null = null) {
  const chooseColumnMenu = vi.fn(async (_input: ColumnMenuInput) => result);
  const state = new AppState();
  const commands = new Commands(state, stubUi({ chooseColumnMenu }), document);
  const grid = new Grid(state, commands);
  Object.defineProperty(grid.element, 'clientHeight', { value: 520 });
  Object.defineProperty(grid.element, 'clientWidth', { value: 900 });
  document.body.append(grid.element);
  const tab = state.addTab('orders.csv', file, null);
  grid.refresh();
  return { state, commands, grid, tab, chooseColumnMenu };
}

const csv = (text: string) => doc(text, { encoding: 'utf-8', delimiter: ',' });
const cellOf = (grid: Grid, row: number, col: number): HTMLElement =>
  grid.element.querySelector<HTMLElement>(`[data-row="${row}"][data-col="${col}"]`)!;
const headingRows = (grid: Grid): number[] =>
  Array.from(grid.element.querySelectorAll<HTMLElement>('.heading'), (row) =>
    Number(row.querySelector<HTMLElement>('[data-row]')?.dataset.row),
  );
const buttonOf = (grid: Grid, row: number, col: number): HTMLElement | null =>
  cellOf(grid, row, col).querySelector<HTMLElement>('.header-filter-button');
const textAlign = (grid: Grid, row: number, col: number): string =>
  cellOf(grid, row, col).style.textAlign || 'left';
const column = (tab: Tab, col: number): string[] =>
  Array.from({ length: tab.doc.rowCount }, (_, row) => tab.doc.getValue(row, col));

describe('the heading row of a CSV file', () => {
  it('is the row that names the columns, over what is below each', () => {
    const { grid } = setup(csv(ORDERS));
    expect(headingRows(grid)).toEqual([0]);
    expect([0, 1, 2].map((col) => textAlign(grid, 0, col))).toEqual(['left', 'right', 'right']);
    expect([0, 1, 2].map((col) => textAlign(grid, 1, col))).toEqual(['left', 'right', 'right']);
  });

  it('is none in a file that starts with its values', () => {
    const { grid } = setup(csv('A-1,120\nA-2,80\nA-3,95\n'));
    expect(headingRows(grid)).toEqual([]);
    expect(grid.element.querySelector('.header-filter-button')).toBeNull();
  });

  it('follows the scroll together with the notes above it', () => {
    const notes = 'Orders of May,,\n,,\n';
    const { grid } = setup(csv(notes + ORDERS));
    expect(headingRows(grid)).toEqual([2]);
    const pinned = Array.from(grid.element.querySelectorAll('.vgrid-stickyrow'));
    expect(pinned).toHaveLength(3);
    expect(pinned[2].classList.contains('heading')).toBe(true);
  });

  it('is on no worksheet, which looks the way its formats say', () => {
    const book = RsfDocument.empty('b.rsf', 4, 3);
    ORDERS.trim()
      .split('\n')
      .forEach((line, row) => line.split(',').forEach((value, col) => book.setCell(row, col, value)));
    const { grid } = setup(book);
    expect(headingRows(grid)).toEqual([]);
    expect(grid.element.querySelector('.header-filter-button')).toBeNull();
  });

  it('goes away with its setting, and comes back with it', async () => {
    const { commands, grid } = setup(csv(ORDERS));
    await commands.run('view.headingRow');
    grid.refresh();
    expect(headingRows(grid)).toEqual([]);
    expect(textAlign(grid, 0, 1)).toBe('left');
    expect(buttonOf(grid, 0, 1)).toBeNull();
    await commands.run('view.headingRow');
    grid.refresh();
    expect(headingRows(grid)).toEqual([0]);
  });

  it('is looked for again when the first row changes', () => {
    const { state, grid, tab } = setup(csv(ORDERS));
    state.editCell(tab, 0, 1, '110');
    grid.refresh();
    expect(headingRows(grid)).toEqual([]);
    state.undo(tab);
    grid.refresh();
    expect(headingRows(grid)).toEqual([0]);
  });

  it('loses its buttons by themselves, which ends a filter', async () => {
    const { state, commands, grid, tab } = setup(csv(ORDERS));
    state.setSelection(tab, { row: 1, col: 1 });
    await commands.run('sheet.filterByCell');
    expect(tab.doc.filter).not.toBeNull();
    await commands.run('sheet.headerFilter');
    grid.refresh();
    expect(tab.doc.filter).toBeNull();
    expect(headingRows(grid)).toEqual([0]);
    expect(buttonOf(grid, 0, 1)).toBeNull();
    await commands.run('sheet.headerFilter');
    grid.refresh();
    expect(buttonOf(grid, 0, 1)).not.toBeNull();
  });

  it('stands with its numbers and dates, or not, as is chosen for each', async () => {
    const { commands, grid } = setup(csv(ORDERS));
    const aligned = () => [0, 1].map((row) => [1, 2].map((col) => textAlign(grid, row, col)));
    const after = async (command: 'view.alignHeadings' | 'view.alignDates' | 'view.alignNumbers') => {
      await commands.run(command);
      grid.refresh();
      return aligned();
    };
    expect(await after('view.alignHeadings')).toEqual([
      ['left', 'left'],
      ['right', 'right'],
    ]);
    expect(await after('view.alignHeadings')).toEqual([
      ['right', 'right'],
      ['right', 'right'],
    ]);
    expect(await after('view.alignDates')).toEqual([
      ['right', 'left'],
      ['right', 'left'],
    ]);
    expect(await after('view.alignNumbers')).toEqual([
      ['left', 'left'],
      ['left', 'left'],
    ]);
  });

  it('stays in view on its own, which a first row of values does not', async () => {
    const { grid } = setup(csv(ORDERS));
    expect(grid.element.querySelectorAll('.vgrid-stickyrow')).toHaveLength(1);
    const values = setup(csv('A-1,120\nA-2,80\nA-3,95\n'));
    expect(values.grid.element.querySelectorAll('.vgrid-stickyrow')).toHaveLength(0);
    values.state.setTabFreeze(values.tab, { rows: 1, cols: 0 });
    values.grid.refresh();
    expect(values.grid.element.querySelectorAll('.vgrid-stickyrow')).toHaveLength(1);
  });

  it('puts nothing in the file', async () => {
    const { commands, tab } = setup(csv(ORDERS));
    await commands.run('view.headingRow');
    await commands.run('view.rowSpacing.wide');
    expect(tab.doc.isDirty).toBe(false);
    expect(saved(asCsv(tab.doc))).toEqual(utf8(ORDERS));
  });
});

describe('the menu of a column on its heading', () => {
  it('has a button that keeps to itself until the column is filtered or sorted', async () => {
    const { commands, grid, tab } = setup(csv(ORDERS), { action: 'sort', ascending: true });
    expect(buttonOf(grid, 0, 1)!.classList.contains('quiet')).toBe(true);
    // Over values at the right, the name is at the right and the button at the left.
    expect(cellOf(grid, 0, 1).classList.contains('button-at-start')).toBe(true);
    expect(cellOf(grid, 0, 0).classList.contains('button-at-start')).toBe(false);
    await commands.columnMenu(tab, 1, null);
    grid.refresh();
    expect(buttonOf(grid, 0, 1)!.classList.contains('quiet')).toBe(false);
    expect(buttonOf(grid, 0, 0)!.classList.contains('quiet')).toBe(true);
  });

  it('has its button at the left on a touch screen, away from the grip of the selection', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(pointer: coarse)',
      media: query,
    }));
    const { grid } = setup(csv(ORDERS));
    expect(cellOf(grid, 0, 0).classList.contains('button-at-start')).toBe(true);
    expect(cellOf(grid, 0, 1).classList.contains('button-at-start')).toBe(true);
  });

  it('has none on a column without a name', () => {
    const { grid } = setup(csv('item,,price\napple,x,1\npear,y,2\n'));
    expect([0, 1, 2].map((col) => buttonOf(grid, 0, col) !== null)).toEqual([true, false, true]);
  });

  it('opens with Alt+Down', async () => {
    const { state, grid, tab, chooseColumnMenu } = setup(csv(ORDERS));
    state.setSelection(tab, { row: 0, col: 0 }, null);
    grid.refresh();
    grid.focusGrid();
    const key = { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true };
    grid.element.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', key));
    await vi.waitFor(() => expect(chooseColumnMenu).toHaveBeenCalledTimes(1));
    expect(chooseColumnMenu.mock.calls[0][0]).toMatchObject({
      ...{ col: 0, header: 'item', hasFilter: false, hasColumnFilter: false },
      values: ['apple', 'fig', 'pear'],
    });
  });

  it('makes a filter of the whole table when values are chosen', async () => {
    const { state, commands, tab } = setup(csv(ORDERS), { action: 'apply', values: ['apple', 'fig'] });
    expect(await commands.columnMenu(tab, 0, null)).toBe(true);
    expect(tab.doc.filter).toMatchObject({ top: 0, left: 0, bottom: 3, right: 2, headerRow: true });
    expect([...(state.hiddenRows(tab) ?? [])]).toEqual([2]);
    expect(saved(asCsv(tab.doc))).toEqual(utf8(ORDERS));
  });

  it('makes no filter when every value is kept', async () => {
    const { commands, tab } = setup(csv(ORDERS), { action: 'apply', values: null });
    expect(await commands.columnMenu(tab, 0, null)).toBe(false);
    expect(tab.doc.filter).toBeNull();
  });

  it('orders the rows without a filter, and without changing the file', async () => {
    const { commands, tab } = setup(csv(ORDERS), { action: 'sort', ascending: true });
    await commands.columnMenu(tab, 1, null);
    expect(tab.doc.filter).toBeNull();
    expect(tab.doc.sort).toMatchObject({ keys: [{ col: 1, ascending: true }] });
    expect(column(tab, 1)).toEqual(['price', '120', '80', '95']);
    expect(saved(asCsv(tab.doc))).toEqual(utf8(ORDERS));
  });
});

describe('how far apart the rows are', () => {
  it.each(Object.entries(ROW_SPACINGS) as Array<[RowSpacing, number]>)(
    'is %s: %i px in a CSV file',
    async (name, height) => {
      const { commands, grid } = setup(csv(ORDERS));
      await commands.run(`view.rowSpacing.${name}`);
      grid.refresh();
      expect(getRowSpacing()).toBe(name);
      expect(grid.element.querySelector<HTMLElement>('.vgrid-row')!.style.height).toBe(`${height}px`);
    },
  );

  it('is as it was without a choice, and always on a worksheet', () => {
    expect(ROW_SPACINGS.regular).toBe(ROW_HEIGHT);
    localStorage.setItem('refrain-csv-html.rowSpacing', 'wide');
    const { grid } = setup(RsfDocument.empty('b.rsf', 3, 3));
    expect(grid.element.querySelector<HTMLElement>('.vgrid-row')!.style.height).toBe(`${ROW_HEIGHT}px`);
  });
});
