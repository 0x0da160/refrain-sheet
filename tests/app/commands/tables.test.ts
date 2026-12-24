// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Making, changing and removing a table: what is asked, and what the answer does to the worksheet. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TableDialogInput, TableDialogResult } from '../../../src/app/ports/ui-port';
import { AppState } from '../../../src/app/state';
import { Commands } from '../../../src/app/commands';
import { parsePrintArea, printAreaToText } from '../../../src/core/workbook/print-area';
import type { RsfDocument } from '../../../src/core/rsf/document';
import { MAX_SHEET_TABLES, type SheetTable } from '../../../src/core/workbook/sheet/tables';
import { patternLook } from '../../../src/core/workbook/table/patterns';
import { editingUi, openRsfSheet } from '../../support/command-sheet';
import { doc as csvDoc } from '../../support/helpers';

const at = (text: string) => parsePrintArea(text)!;
const LOOK = patternLook('header', { deep: '#0e599d', line: '#5b9fe9', soft: '#cae2ff', pale: '#ebf5ff' });
const VALUES = [
  ['Item', 'Qty', '', 'Note', '1', ''],
  ['a', '1', '', 'x', '2', ''],
  ['b', '2', '', '', '', ''],
  ['', '', '', '', '', ''],
  ['Sum', '3', '', '', '', ''],
];

type Answer = (input: TableDialogInput) => TableDialogResult | null;
const accept: Answer = ({ table }) => ({ action: 'set', table: { ...table, look: table.look ?? LOOK } });
const change =
  (more: Partial<SheetTable>): Answer =>
  ({ table }) => ({ action: 'set', table: { ...table, ...more } });

/** An open worksheet, and `ask`, which runs Table… on a selection with an answer and tells what was asked. */
function open(values = VALUES) {
  const notify = vi.fn();
  const chooseTable = vi.fn(async (_input: TableDialogInput): Promise<TableDialogResult | null> => null);
  const sheet = openRsfSheet(values, editingUi({ notify, chooseTable, confirm: vi.fn(async () => true) }));
  const { state, commands, tab, doc } = sheet;
  return {
    ...sheet,
    notify,
    chooseTable,
    async ask(range: string, answer: Answer = accept): Promise<TableDialogInput> {
      const { top, left, bottom, right } = at(range);
      state.setSelection(tab, { row: bottom, col: right }, { row: top, col: left });
      chooseTable.mockImplementationOnce(async (input) => answer(input));
      await commands.run('insert.table');
      return chooseTable.mock.lastCall![0];
    },
    tables: () =>
      doc.activeSheet.tables.map((own) => {
        const flags = `${own.header ? 'h' : ''}${own.totals ? 't' : ''}`;
        return `${printAreaToText(own)} ${flags}`.trimEnd();
      }),
  };
}
const asked = ({ table, isNew }: TableDialogInput): string =>
  `${isNew ? 'new ' : ''}${printAreaToText(table)}${table.header ? ' h' : ''}`;

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
});

describe('making a table', () => {
  it('is over the filled cells around the active one, as one step that can be undone', async () => {
    const sheet = open();
    expect(asked(await sheet.ask('B2'))).toBe('new A1:B3 h');
    expect(sheet.tables()).toEqual(['A1:B3 h']);
    expect(sheet.doc.activeSheet.tables[0]).toMatchObject({ rowBands: true, look: LOOK });
    expect(sheet.doc.getValue(1, 0)).toBe('a');
    expect(sheet.doc.getStyle(0, 0)).toBeNull();
    expect(sheet.doc.isDirty).toBe(true);
    sheet.state.undo(sheet.tab);
    expect(sheet.tables()).toEqual([]);
    sheet.state.redo(sheet.tab);
    expect(sheet.tables()).toEqual(['A1:B3 h']);
  });

  it('takes the selected cells, with a header where the first row holds only texts', async () => {
    const sheet = open();
    expect(asked(await sheet.ask('A2:B3', () => null))).toBe('new A2:B3');
    expect(asked(await sheet.ask('A1:B5', () => null))).toBe('new A1:B5 h');
    expect(asked(await sheet.ask('A1:B1', () => null))).toBe('new A1:B1');
    expect(asked(await sheet.ask('D1', () => null))).toBe('new D1:E2');
    expect(asked(await sheet.ask('F4', () => null))).toBe('new F4:F4');
    expect(sheet.tables()).toEqual([]);
    expect(sheet.tab.history.entries).toHaveLength(0);
  });

  it('leaves the empty rows out when whole columns are selected', async () => {
    const sheet = open([...VALUES, ['', '', '', '', '', '']]);
    sheet.state.setSelection(sheet.tab, { row: 0, col: 0 }, { row: 5, col: 0 }, 'col');
    await sheet.commands.run('insert.table');
    expect(asked(sheet.chooseTable.mock.lastCall![0])).toBe('new A1:A5 h');
  });

  it('stops at a table that is there', async () => {
    const sheet = open();
    await sheet.ask('A1:B2');
    const input = await sheet.ask('B3', () => null);
    expect(asked(input)).toBe('new A3:B3');
    expect(input.others).toEqual(sheet.doc.activeSheet.tables);
    // The popover takes no such answer; one that comes all the same does nothing.
    await sheet.ask('B3', change({ ...at('A2:B3'), look: LOOK }));
    expect(sheet.tables()).toEqual(['A1:B2 h']);
  });

  it('is said to be too much for a sheet that has as many as it can', async () => {
    const sheet = open(Array.from({ length: MAX_SHEET_TABLES + 1 }, () => ['a']));
    await sheet.ask('A2');
    const [own] = sheet.doc.activeSheet.tables;
    sheet.doc.setTablesOn(
      undefined,
      Array.from({ length: MAX_SHEET_TABLES }, (_, i) => ({ ...own, top: i + 1, bottom: i + 1 })),
    );
    sheet.chooseTable.mockClear();
    sheet.state.setSelection(sheet.tab, { row: 0, col: 0 });
    await sheet.commands.run('insert.table');
    expect(sheet.chooseTable).not.toHaveBeenCalled();
    expect(sheet.notify).toHaveBeenCalledOnce();
  });

  it('asks to convert a CSV file first', async () => {
    const chooseTable = vi.fn(async (input: TableDialogInput) => accept(input));
    const confirmConvert = vi.fn(async () => true);
    const state = new AppState();
    const commands = new Commands(state, editingUi({ chooseTable, confirmConvert }), document);
    const tab = state.addTab('a.csv', csvDoc('Name,Qty\na,1\n'), null);
    state.setSelection(tab, { row: 0, col: 0 });
    await commands.run('insert.table');
    expect(confirmConvert).toHaveBeenCalledWith('table', 'a.csv');
    expect((tab.doc as RsfDocument).activeSheet.tables.map(printAreaToText)).toEqual(['A1:B2']);
  });
});

describe('changing a table', () => {
  it('is asked for from any of its cells, and starts from what it is', async () => {
    const sheet = open();
    await sheet.ask('A1:B3');
    const [own] = sheet.doc.activeSheet.tables;
    const input = await sheet.ask('B3', change({ ...at('A1:B5'), totals: true }));
    expect(input).toMatchObject({ isNew: false, table: own, others: [], rows: 5, cols: 6 });
    expect(sheet.tables()).toEqual(['A1:B5 ht']);
    sheet.state.undo(sheet.tab);
    expect(sheet.tables()).toEqual(['A1:B3 h']);
    // The same answer again is no change.
    const steps = sheet.tab.history.entries.length;
    await sheet.ask('A1');
    expect(sheet.tab.history.entries).toHaveLength(steps);
  });

  it('takes its filter along, and undoing brings both back', async () => {
    const sheet = open();
    await sheet.ask('A1:B3');
    const filter = { ...at('A1:B3'), headerRow: true, columns: [] };
    sheet.state.setFilter(sheet.tab, filter);
    await sheet.ask('A1', change({ ...at('A1:B5'), totals: true }));
    expect(sheet.doc.filter).toEqual({ ...filter, bottom: 3 });
    await sheet.ask('A1', change({ header: false }));
    expect(sheet.doc.filter).toBeNull();
    sheet.state.undo(sheet.tab);
    sheet.state.undo(sheet.tab);
    expect([sheet.doc.filter, sheet.tables()]).toEqual([filter, ['A1:B3 h']]);
  });

  it('removes only the look', async () => {
    const sheet = open();
    await sheet.ask('A1:B3');
    await sheet.ask('B2', () => ({ action: 'remove' }));
    expect(sheet.tables()).toEqual([]);
    expect(sheet.doc.getValue(1, 1)).toBe('1');
    sheet.state.undo(sheet.tab);
    expect(sheet.tables()).toEqual(['A1:B3 h']);
  });

  it('does nothing when the sheet was changed while the question was open', async () => {
    const sheet = open();
    await sheet.ask('A1:B3');
    await sheet.ask('A1', (input) => {
      sheet.state.deleteRows(sheet.tab, 2, 1);
      return change({ totals: true })(input);
    });
    expect(sheet.tables()).toEqual(['A1:B2 h']);
  });
});
