// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The filter commands added for the stronger filter: numbers read through
 * their number format, deleting only the rows a filter leaves visible,
 * criteria that follow inserted and deleted columns, Reapply (re-evaluate
 * and grow over rows typed below), Filter by / Hide This Cell's Value, value
 * counts and the remembered value list behind the column menu and the
 * Filter panel, and the Ctrl+Shift+L shortcut.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ColumnMenuInput,
  ColumnMenuResult,
  FilterDialogInput,
  FilterDialogResult,
} from '../../../src/app/commands';
import { resolveShortcut } from '../../../src/app/shortcuts';
import type { ColumnFilter, SheetFilter } from '../../../src/core/workbook/filter';
import { editingUi, openRsfSheet } from '../../support/command-sheet';
import { pauseBetweenPresses } from '../../support/presses';

const values = (col: number, list: string[]): ColumnFilter => ({
  col,
  join: 'and',
  conditions: [],
  values: list,
});

/** A filter over rows `0..bottom` and columns `0..right`, row 0 the header. */
const headed = (bottom: number, right: number, columns: ColumnFilter[]): SheetFilter => ({
  top: 0,
  left: 0,
  bottom,
  right,
  headerRow: true,
  columns,
});

/** The rows (by their first cell) the active filter leaves visible. */
function shownNames(env: ReturnType<typeof openRsfSheet>): string[] {
  const shown: string[] = [];
  for (let r = 0; r < env.doc.rowCount; r++) {
    if (!env.state.isRowHidden(env.tab, r)) {
      shown.push(env.doc.getValue(r, 0));
    }
  }
  return shown;
}

describe('numbers shown through a number format', () => {
  it('compares the number a formatted cell holds, not the text it shows', () => {
    const env = openRsfSheet([
      ['name', 'amount'],
      ['a', '1234.5'],
      ['b', '980'],
      ['c', '0.5'],
    ]);
    env.doc.setCellStyleOn(undefined, 1, 1, {
      numberFormat: { kind: 'number', decimals: 2, thousands: true },
    });
    env.doc.setCellStyleOn(undefined, 3, 1, {
      numberFormat: { kind: 'percent', decimals: 0, thousands: false },
    });
    expect(env.doc.getDisplayValue(1, 1)).toBe('1,234.50');
    expect(env.doc.getDisplayValue(3, 1)).toBe('50%');
    const filter = headed(3, 1, [
      { col: 1, join: 'and', conditions: [{ kind: 'number', op: 'numGreater', value: 1000 }], values: null },
    ]);
    expect(env.state.setFilter(env.tab, filter)).toBe(true);
    expect(shownNames(env)).toEqual(['name', 'a']);
  });

  it('reads typed text such as "1,200", "¥3,000" and "12%" as the numbers they show', () => {
    const env = openRsfSheet([
      ['name', 'price'],
      ['a', '1,200'],
      ['b', '¥3,000'],
      ['c', '12%'],
      ['d', 'n/a'],
    ]);
    env.state.setFilter(
      env.tab,
      headed(4, 1, [
        {
          col: 1,
          join: 'and',
          conditions: [{ kind: 'number', op: 'numGreaterEq', value: 1000 }],
          values: null,
        },
      ]),
    );
    expect(shownNames(env)).toEqual(['name', 'a', 'b']);
  });
});

describe('deleting rows while a filter is on', () => {
  const data = [['name'], ['keep 1'], ['hide 1'], ['keep 2'], ['hide 2'], ['keep 3'], ['tail']];

  function filtered() {
    const env = openRsfSheet(data);
    env.state.setFilter(env.tab, headed(5, 0, [values(0, ['keep 1', 'keep 2', 'keep 3'])]));
    return env;
  }

  it('deletes only the visible rows in the selection, as one undoable step', async () => {
    const env = filtered();
    env.state.setSelection(env.tab, { row: 1, col: 0 }, { row: 5, col: 0 });
    await env.commands.run('sheet.deleteRows');
    expect(env.ui.confirm).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining('3 visible row'),
      expect.anything(),
      expect.anything(),
    );
    expect([0, 1, 2, 3].map((r) => env.doc.getValue(r, 0))).toEqual(['name', 'hide 1', 'hide 2', 'tail']);
    // The filter shrank by the deleted rows; the rows it hid are still hidden.
    expect(env.doc.filter).toMatchObject({ top: 0, bottom: 2 });
    expect(env.state.isRowHidden(env.tab, 1)).toBe(true);
    expect(env.state.isRowHidden(env.tab, 2)).toBe(true);
    expect(env.state.isRowHidden(env.tab, 3)).toBe(false);

    env.state.undo(env.tab);
    expect(env.doc.rowCount).toBe(data.length);
    expect(data.map((_, r) => env.doc.getValue(r, 0))).toEqual(data.map((row) => row[0]));
    expect(env.doc.filter).toMatchObject({ top: 0, bottom: 5 });
    expect(shownNames(env)).toEqual(['name', 'keep 1', 'keep 2', 'keep 3', 'tail']);
    env.state.redo(env.tab);
    expect([0, 1, 2, 3].map((r) => env.doc.getValue(r, 0))).toEqual(['name', 'hide 1', 'hide 2', 'tail']);
  });

  it('declining the confirmation deletes nothing', async () => {
    const env = filtered();
    vi.mocked(env.ui.confirm).mockResolvedValueOnce(false);
    env.state.setSelection(env.tab, { row: 1, col: 0 }, { row: 5, col: 0 });
    await env.commands.run('sheet.deleteRows');
    expect(env.doc.rowCount).toBe(data.length);
    expect(env.tab.history.canUndo).toBe(true); // only the filter itself
  });

  it('deletes the header row and the filter together, which undo brings back', async () => {
    const env = filtered();
    env.state.setSelection(env.tab, { row: 0, col: 0 }, null);
    await env.commands.run('sheet.deleteRows');
    expect(env.doc.filter).toBeNull();
    expect(env.ui.notify).toHaveBeenCalledWith(expect.stringContaining('filter was cleared'), 'info');
    env.state.undo(env.tab);
    expect(env.doc.filter).toMatchObject({ top: 0, bottom: 5 });
    expect(env.state.isRowHidden(env.tab, 2)).toBe(true);
  });
});

describe('inserting and deleting columns while a filter is on', () => {
  const data = [
    ['name', 'kind', 'qty'],
    ['a', 'x', '1'],
    ['b', 'y', '2'],
    ['c', 'x', '3'],
  ];

  it('moves the criteria with their column when a column is inserted before it', async () => {
    const env = openRsfSheet(data.map((row) => [...row, '']));
    env.state.setFilter(env.tab, headed(3, 2, [values(1, ['x'])]));
    env.state.setSelection(env.tab, { row: 0, col: 0 }, null);
    await env.commands.run('sheet.insertColRight');
    expect(env.doc.filter).toMatchObject({ left: 0, right: 3, columns: [values(2, ['x'])] });
    expect(shownNames(env)).toEqual(['name', 'a', 'c']);
    env.state.undo(env.tab);
    expect(env.doc.filter).toMatchObject({ right: 2, columns: [values(1, ['x'])] });
  });

  it("drops a deleted column's criteria and says so", async () => {
    const env = openRsfSheet(data);
    env.state.setFilter(env.tab, headed(3, 2, [values(1, ['x']), values(2, ['1', '3'])]));
    env.state.setSelection(env.tab, { row: 0, col: 1 }, null);
    await env.commands.run('sheet.deleteCols');
    expect(env.doc.filter).toMatchObject({ right: 1, columns: [values(1, ['1', '3'])] });
    expect(shownNames(env)).toEqual(['name', 'a', 'c']);
    expect(env.ui.notify).toHaveBeenCalledWith(expect.stringContaining('criteria were removed'), 'info');
  });
});

describe('Reapply', () => {
  it('re-evaluates rows edited since the filter was applied, without an undo step', async () => {
    const env = openRsfSheet([
      ['name', 'qty'],
      ['a', '10'],
      ['b', '3'],
      ['c', '20'],
    ]);
    env.state.setFilter(
      env.tab,
      headed(3, 1, [
        {
          col: 1,
          join: 'and',
          conditions: [{ kind: 'number', op: 'numGreaterEq', value: 10 }],
          values: null,
        },
      ]),
    );
    expect(shownNames(env)).toEqual(['name', 'a', 'c']);
    env.state.editCell(env.tab, 1, 1, '1');
    // Edits leave what is shown alone until the filter is reapplied.
    expect(shownNames(env)).toEqual(['name', 'a', 'c']);
    const filter = env.doc.filter;
    await env.commands.run('sheet.filterReapply');
    expect(shownNames(env)).toEqual(['name', 'c']);
    expect(env.doc.filter).toBe(filter);
    expect(env.ui.notify).toHaveBeenCalledWith(expect.stringContaining('Reapplied'), 'info');
    // Not an undo step: the next undo takes back the edit itself.
    env.state.undo(env.tab);
    expect(env.doc.getValue(1, 1)).toBe('10');
    expect(env.doc.filter).toBe(filter);
  });

  it('counts again in the subtotals below, which it does not take for data', async () => {
    const env = openRsfSheet([
      ['name', 'qty'],
      ['a', '1'],
      ['b', '20'],
      ['a', '300'],
      ['Total', '=SUBTOTAL(9,B2:B4)'],
      ['Highest', '=SUBTOTAL(4,B2:B4)'],
    ]);
    const totals = (): string[] => [4, 5].map((row) => env.doc.getDisplayValue(row, 1));
    env.state.setSelection(env.tab, { row: 1, col: 0 }, null);
    await env.commands.run('sheet.headerFilter');
    expect(env.doc.filter).toMatchObject({ top: 0, bottom: 3 });
    env.state.setFilter(env.tab, headed(3, 1, [values(0, ['a'])]));
    expect(totals()).toEqual(['301', '300']);
    env.state.editCell(env.tab, 2, 0, 'a');
    env.state.editCell(env.tab, 3, 0, 'b');
    expect(totals()).toEqual(['301', '300']);
    await env.commands.run('sheet.filterReapply');
    expect(env.doc.filter).toMatchObject({ bottom: 3 });
    expect(totals()).toEqual(['21', '20']);
    env.state.undo(env.tab);
    env.state.undo(env.tab);
    env.state.undo(env.tab);
    expect(totals()).toEqual(['321', '300']);
    env.state.redo(env.tab);
    expect(totals()).toEqual(['21', '20']);
  });

  it('grows over rows typed directly below the range (undoable), up to the first empty row', async () => {
    const env = openRsfSheet([
      ['name', 'qty'],
      ['a', '10'],
      ['b', '3'],
      ['', ''],
      ['', ''],
      ['', ''],
    ]);
    env.state.setFilter(env.tab, headed(2, 1, [values(0, ['a', 'd'])]));
    env.state.editCell(env.tab, 3, 0, 'd');
    env.state.editCell(env.tab, 4, 0, 'e');
    await env.commands.run('sheet.filterReapply');
    expect(env.doc.filter).toMatchObject({ bottom: 4 });
    expect(shownNames(env)).toEqual(['name', 'a', 'd', '']);
    env.state.undo(env.tab);
    expect(env.doc.filter).toMatchObject({ bottom: 2 });
  });

  it('is offered only while a filter is on', async () => {
    const env = openRsfSheet([['a'], ['b']]);
    env.state.setSelection(env.tab, { row: 0, col: 0 }, null);
    expect(env.commands.isEnabled('sheet.filterReapply')).toBe(false);
    await env.commands.run('sheet.filterReapply');
    expect(env.doc.filter).toBeNull();
    env.state.setFilter(env.tab, headed(1, 0, []));
    expect(env.commands.isEnabled('sheet.filterReapply')).toBe(true);
  });
});

describe("Filter by / Hide This Cell's Value", () => {
  afterEach(() => vi.restoreAllMocks());

  const data = [
    ['fruit', 'color'],
    ['apple', 'red'],
    ['banana', 'yellow'],
    ['cherry', 'red'],
    ['lemon', 'yellow'],
  ];

  it('makes a filter over the data block and keeps only rows showing the value', async () => {
    const env = openRsfSheet(data);
    env.state.setSelection(env.tab, { row: 1, col: 1 }, null);
    await env.commands.run('sheet.filterByCell');
    expect(env.doc.filter).toEqual(headed(4, 1, [values(1, ['red'])]));
    expect(shownNames(env)).toEqual(['fruit', 'apple', 'cherry']);
    env.state.undo(env.tab);
    expect(env.doc.filter).toBeNull();
  });

  it('hides a value: out of the value list when there is one, else a "does not equal" condition', async () => {
    const env = openRsfSheet(data);
    env.state.setSelection(env.tab, { row: 2, col: 1 }, null);
    await env.commands.run('sheet.filterExcludeCell');
    expect(env.doc.filter?.columns).toEqual([
      { col: 1, join: 'and', conditions: [{ kind: 'text', op: 'notEquals', value: 'yellow' }], values: null },
    ]);
    expect(shownNames(env)).toEqual(['fruit', 'apple', 'cherry']);

    env.state.setFilter(env.tab, headed(4, 1, [values(0, ['apple', 'banana', 'cherry'])]));
    env.state.setSelection(env.tab, { row: 2, col: 0 }, null);
    pauseBetweenPresses();
    await env.commands.run('sheet.filterExcludeCell');
    expect(env.doc.filter?.columns).toEqual([values(0, ['apple', 'cherry'])]);
  });

  it('hiding a blank cell keeps the rows that are not blank', async () => {
    const env = openRsfSheet([
      ['fruit', 'note'],
      ['apple', ''],
      ['banana', 'ripe'],
    ]);
    env.state.setFilter(env.tab, headed(2, 1, []));
    env.state.setSelection(env.tab, { row: 1, col: 1 }, null);
    await env.commands.run('sheet.filterExcludeCell');
    expect(env.doc.filter?.columns[0].conditions).toEqual([{ kind: 'text', op: 'notBlank', value: '' }]);
    expect(shownNames(env)).toEqual(['fruit', 'banana']);
  });

  it("keeps the column's other AND conditions and its case choice", async () => {
    const env = openRsfSheet(data);
    env.state.setFilter(
      env.tab,
      headed(4, 1, [
        {
          col: 0,
          join: 'and',
          conditions: [{ kind: 'text', op: 'contains', value: 'A' }],
          values: null,
          fold: true,
        },
      ]),
    );
    expect(shownNames(env)).toEqual(['fruit', 'apple', 'banana']);
    env.state.setSelection(env.tab, { row: 2, col: 0 }, null);
    await env.commands.run('sheet.filterExcludeCell');
    expect(env.doc.filter?.columns[0]).toEqual({
      col: 0,
      join: 'and',
      conditions: [
        { kind: 'text', op: 'contains', value: 'A' },
        { kind: 'text', op: 'notEquals', value: 'banana' },
      ],
      values: null,
      fold: true,
    });
    expect(shownNames(env)).toEqual(['fruit', 'apple']);
  });

  it('refuses the header row and cells outside the range, changing nothing', async () => {
    const env = openRsfSheet(data.map((row) => [...row, '']));
    env.state.setFilter(env.tab, headed(4, 1, []));
    const before = env.doc.filter;
    env.state.setSelection(env.tab, { row: 0, col: 0 }, null);
    await env.commands.run('sheet.filterByCell');
    expect(env.ui.notify).toHaveBeenLastCalledWith(expect.stringContaining('header row'), 'warn');
    env.state.setSelection(env.tab, { row: 1, col: 2 }, null);
    await env.commands.run('sheet.filterByCell');
    expect(env.ui.notify).toHaveBeenLastCalledWith(
      expect.stringContaining('outside the filtered range'),
      'warn',
    );
    expect(env.doc.filter).toBe(before);
  });
});

describe('value counts and the remembered value list', () => {
  const data = [
    ['fruit', 'color'],
    ['apple', 'red'],
    ['banana', 'yellow'],
    ['cherry', 'red'],
    ['lemon', 'yellow'],
    ['plum', 'red'],
  ];

  it('the column menu lists how many rows hold each value', async () => {
    const chooseColumnMenu = vi.fn(async (_input: ColumnMenuInput): Promise<ColumnMenuResult | null> => null);
    const env = openRsfSheet(data, editingUi({ chooseColumnMenu }));
    env.state.setFilter(env.tab, headed(5, 1, []));
    await env.commands.columnMenu(env.tab, 1, null);
    expect(chooseColumnMenu.mock.calls[0][0]).toMatchObject({ values: ['red', 'yellow'], counts: [3, 2] });
  });

  it('counts only rows the other columns leave visible', async () => {
    const chooseColumnMenu = vi.fn(async (_input: ColumnMenuInput): Promise<ColumnMenuResult | null> => null);
    const env = openRsfSheet(data, editingUi({ chooseColumnMenu }));
    env.state.setFilter(env.tab, headed(5, 1, [values(0, ['apple', 'banana', 'cherry'])]));
    await env.commands.columnMenu(env.tab, 1, null);
    expect(chooseColumnMenu.mock.calls[0][0]).toMatchObject({ values: ['red', 'yellow'], counts: [2, 1] });
    // The column's own criteria do not narrow its list.
    await env.commands.columnMenu(env.tab, 0, null);
    expect(chooseColumnMenu.mock.calls[1][0].values).toEqual(['apple', 'banana', 'cherry', 'lemon', 'plum']);
  });

  it('reuses the list while nothing changed, and reads it again after an edit', async () => {
    const chooseColumnMenu = vi.fn(async (_input: ColumnMenuInput): Promise<ColumnMenuResult | null> => null);
    const env = openRsfSheet(data, editingUi({ chooseColumnMenu }));
    env.state.setFilter(env.tab, headed(5, 1, []));
    await env.commands.columnMenu(env.tab, 1, null);
    await env.commands.columnMenu(env.tab, 1, null);
    const [first, second] = chooseColumnMenu.mock.calls.map((call) => call[0]);
    expect(second.values).toBe(first.values);
    env.state.editCell(env.tab, 1, 1, 'green');
    await env.commands.columnMenu(env.tab, 1, null);
    const third = chooseColumnMenu.mock.calls[2][0];
    expect(third.values).toEqual(['green', 'red', 'yellow']);
    expect(third.counts).toEqual([1, 2, 2]);
  });

  it('the Filter panel gets counts too', async () => {
    const chooseFilter = vi.fn(async (_input: FilterDialogInput): Promise<FilterDialogResult | null> => null);
    const env = openRsfSheet(data, editingUi({ chooseFilter }));
    env.state.setSelection(env.tab, { row: 1, col: 1 }, null);
    await env.commands.filterDialog(env.tab);
    expect(chooseFilter.mock.calls[0][0]).toMatchObject({ values: ['red', 'yellow'], counts: [3, 2] });
  });

  it('the column menu reapplies on request', async () => {
    const chooseColumnMenu = vi.fn(async (_input: ColumnMenuInput): Promise<ColumnMenuResult | null> => ({
      action: 'reapply',
    }));
    const env = openRsfSheet(data, editingUi({ chooseColumnMenu }));
    env.state.setFilter(env.tab, headed(5, 1, [values(1, ['red'])]));
    env.state.editCell(env.tab, 2, 1, 'red');
    await env.commands.columnMenu(env.tab, 1, null);
    expect(shownNames(env)).toEqual(['fruit', 'apple', 'banana', 'cherry', 'plum']);
  });
});

describe('a new filter and its headings', () => {
  it('asks the grid to widen headings that no longer fit beside their buttons, only when a filter starts', async () => {
    const env = openRsfSheet([
      ['region', 'amount'],
      ['East', '10'],
      ['West', '20'],
    ]);
    const fitFilterHeadings = vi.fn();
    env.commands.gridActions = {
      autoFitSelectedColumns: vi.fn(),
      autoFitAllColumns: vi.fn(),
      refitColumns: vi.fn(),
      fitFilterHeadings,
      goToCell: vi.fn(),
      commitTyping: vi.fn(),
      finishTyping: vi.fn(() => true),
    };
    env.state.setSelection(env.tab, { row: 1, col: 0 });
    await env.commands.run('sheet.headerFilter');
    expect(env.doc.filter).not.toBeNull();
    expect(fitFilterHeadings).toHaveBeenCalledTimes(1);
    expect(fitFilterHeadings).toHaveBeenCalledWith(env.tab);
    await env.commands.run('sheet.headerFilter');
    expect(env.doc.filter).toBeNull();
    expect(fitFilterHeadings).toHaveBeenCalledTimes(1);
  });
});

describe('Ctrl+Shift+L', () => {
  const key = (code: string, extra: Partial<{ metaKey: boolean; ctrlKey: boolean }> = { ctrlKey: true }) => ({
    key: 'L',
    code,
    ctrlKey: false,
    metaKey: false,
    shiftKey: true,
    altKey: false,
    ...extra,
  });

  it('turns the header filter buttons on and off from the grid, on any layout', () => {
    const grid = { inTextField: false, isComposing: false };
    expect(resolveShortcut(key('KeyL'), grid)).toBe('sheet.headerFilter');
    expect(resolveShortcut(key('KeyL', { metaKey: true }), grid)).toBe('sheet.headerFilter');
    expect(resolveShortcut(key('KeyL'), { inTextField: true, isComposing: false })).toBeNull();
  });
});
