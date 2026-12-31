// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Inserting and deleting columns of an open CSV file
 * (`src/app/commands/csv/column-change.ts`): the saved bytes, one step of
 * Undo, what happens to the filter, the sort and the widths, a protected
 * file, and the files whose columns are not certain.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState, type Tab } from '../../../../src/app/state';
import { Commands, type UiPort } from '../../../../src/app/commands';
import { loggedSteps } from '../../../../src/app/csv-step-log';
import { getLocale, setLocale, t } from '../../../../src/app/i18n';
import { setMinimalEditionForTests } from '../../../../src/app/edition';
import type { GridActionsPort } from '../../../../src/app/ports/grid-actions-port';
import { KEEP_SAVE_OPTIONS, serializeDocument } from '../../../../src/core/csv/serializer';
import type { SheetFilter } from '../../../../src/core/workbook/filter';
import { asCsv, utf8 } from '../../../support/helpers';
import { stubUi } from '../../../support/stub-ui';

async function open(source: string | Uint8Array, ui: UiPort = stubUi(), name = 't.csv') {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const bytes = typeof source === 'string' ? utf8(source) : source;
  await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { state, commands, tab, ui };
}

function wouldSave(tab: Tab): string {
  const result = serializeDocument(asCsv(tab.doc), KEEP_SAVE_OPTIONS);
  if (!result.ok) throw new Error('unrepresentable');
  return new TextDecoder().decode(result.bytes);
}

const notified = (ui: UiPort): string[] => vi.mocked(ui.notify).mock.calls.map(([message]) => message);

/** Select columns `from` to `to`, as a click on their headers does. */
function selectColumns(state: AppState, tab: Tab, from: number, to = from): void {
  state.setSelection(tab, { row: 0, col: from }, { row: tab.doc.rowCount - 1, col: to }, 'col');
}

const locale = getLocale();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  setMinimalEditionForTests(false);
});

const PEOPLE = 'id,name ,"city"\r\n1, "Ann" ,"Oslo"\r\n2,Bob,\r\n3,Cy,"Rome"\r\n';

describe('columns of a CSV file', () => {
  it('are inserted without converting it, and every other byte stays', async () => {
    const { state, commands, tab, ui } = await open(PEOPLE);
    selectColumns(state, tab, 1);
    await commands.run('sheet.insertColLeft');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(tab.doc.kind).toBe('csv');
    expect(wouldSave(tab)).toBe('id,,name ,"city"\r\n1,, "Ann" ,"Oslo"\r\n2,,Bob,\r\n3,,Cy,"Rome"\r\n');
    expect(tab.doc.isDirty).toBe(true);

    state.undo(tab);
    expect(wouldSave(tab)).toBe(PEOPLE);
    expect(tab.doc.isDirty).toBe(false);
    state.redo(tab);
    expect(tab.doc.columnCount).toBe(4);
    expect(tab.doc.isDirty).toBe(true);
  });

  it('are inserted to the right, as many as are selected', async () => {
    const { state, commands, tab } = await open('a,b,c\n1,2,3\n');
    selectColumns(state, tab, 1, 2);
    await commands.run('sheet.insertColRight');
    expect(wouldSave(tab)).toBe('a,b,c,,\n1,2,3,,\n');
  });

  it('are added at the end by the plus column', async () => {
    const { state, commands, tab, ui } = await open('a,b\n1,2\n');
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('sheet.addColumn');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(wouldSave(tab)).toBe('a,b,\n1,2,\n');
  });

  it('are added next to the table when a deletion left it narrower than the notes above it', async () => {
    const { state, commands, tab, ui } = await open('# Report,,\n# May\na,b,c,d\n1,2,3,4\n5,6,7,8\n');
    expect(asCsv(tab.doc).leadingNoteRows).toBe(2);
    vi.mocked(ui.confirm).mockResolvedValue(true);
    selectColumns(state, tab, 1, 3);
    await commands.run('sheet.deleteCols');
    expect(wouldSave(tab)).toBe('# Report,,\n# May\na\n1\n5\n');
    await commands.run('sheet.addColumn');
    expect(wouldSave(tab)).toBe('# Report,,\n# May\na,\n1,\n5,\n');
  });

  it('are deleted after the question every deletion of values asks, and Undo brings them back', async () => {
    const { state, commands, tab, ui } = await open(PEOPLE);
    vi.mocked(ui.confirm).mockResolvedValue(true);
    selectColumns(state, tab, 1);
    await commands.run('sheet.deleteCols');
    expect(ui.confirmConvert).not.toHaveBeenCalled();
    expect(wouldSave(tab)).toBe('id,"city"\r\n1,"Oslo"\r\n2,\r\n3,"Rome"\r\n');
    state.undo(tab);
    expect(wouldSave(tab)).toBe(PEOPLE);
  });

  it('cannot all be deleted', async () => {
    const { state, commands, tab, ui } = await open('a,b\n1,2\n');
    selectColumns(state, tab, 0, 1);
    await commands.run('sheet.deleteCols');
    expect(notified(ui)).toContain(t('notify.cannotDeleteAll'));
    expect(wouldSave(tab)).toBe('a,b\n1,2\n');
  });

  it('take the values edited before with them', async () => {
    const { state, commands, tab } = await open('a,b\n1,2\n3,4\n');
    state.editCell(tab, 1, 1, 'x,y');
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    expect(tab.doc.getValue(1, 2)).toBe('x,y');
    expect(wouldSave(tab)).toBe(',a,b\n,1,"x,y"\n,3,4\n');
    state.undo(tab);
    state.undo(tab);
    expect(wouldSave(tab)).toBe('a,b\n1,2\n3,4\n');
  });

  it('keep the filter and the widths with the columns they belong to', async () => {
    const { state, commands, tab, ui } = await open('a,b\n1,x\n2,y\n3,x\n');
    const filter: SheetFilter = {
      top: 0,
      left: 0,
      bottom: 3,
      right: 1,
      headerRow: true,
      columns: [{ col: 1, join: 'and', conditions: [], values: ['x'] }],
    };
    state.setFilter(tab, filter);
    tab.colWidths = [50, 70];
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    expect(tab.doc.filter).toMatchObject({ left: 1, right: 2, columns: [{ col: 2 }] });
    expect([...state.hiddenRows(tab)!]).toEqual([2]);
    expect(tab.colWidths[1]).toBe(50);
    expect(tab.colWidths[2]).toBe(70);

    vi.mocked(ui.confirm).mockResolvedValue(true);
    selectColumns(state, tab, 2);
    await commands.run('sheet.deleteCols');
    expect(notified(ui)).toContain(t('notify.filterCriteriaDeleted'));
    state.undo(tab);
    state.undo(tab);
    expect(tab.doc.filter).toMatchObject({ left: 0, right: 1, columns: [{ col: 1 }] });
    expect(tab.colWidths).toEqual([50, 70]);
  });

  it('drop the sort, and say so', async () => {
    const { state, commands, tab, ui } = await open('a,b\n2,x\n1,y\n');
    const keys = [{ col: 0, ascending: true }];
    expect(state.setSort(tab, { top: 0, left: 0, bottom: 2, right: 1, headerRow: true, keys })).toBe(true);
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    expect(tab.doc.sort).toBeNull();
    expect(notified(ui)).toContain(t('notify.sortClearedByStructure'));
  });

  it('are changed in a protected file once the user starts to edit it', async () => {
    const { state, commands, tab, ui } = await open('a,b\n1,2\n');
    state.setReadOnly(tab, true);
    selectColumns(state, tab, 0);
    vi.mocked(ui.requestEditing).mockResolvedValue(false);
    await commands.run('sheet.insertColLeft');
    expect(wouldSave(tab)).toBe('a,b\n1,2\n');
    vi.mocked(ui.requestEditing).mockResolvedValue(true);
    await commands.run('sheet.insertColLeft');
    expect(tab.readOnly).toBe(false);
    expect(wouldSave(tab)).toBe(',a,b\n,1,2\n');
  });

  it('are back as the file has them after all changes are reverted, in one step', async () => {
    const { state, commands, tab, ui } = await open(PEOPLE);
    state.editCell(tab, 1, 0, '9');
    vi.mocked(ui.confirm).mockResolvedValue(true);
    selectColumns(state, tab, 2);
    await commands.run('sheet.deleteCols');
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    await commands.run('edit.revertAll');
    expect(wouldSave(tab)).toBe(PEOPLE);
    expect(tab.doc.isDirty).toBe(false);
    expect(notified(ui)).toContain(t('notify.reverted'));
    state.undo(tab);
    expect(wouldSave(tab)).toBe(',id,name \r\n,9, "Ann" \r\n,2,Bob\r\n,3,Cy\r\n');
  });

  it('leave a table that is in no file unsaved after all changes are reverted', async () => {
    const { state, commands, tab } = await open('a,b\n1,2\n', stubUi(), 'joined.csv');
    asCsv(tab.doc).markUnsaved();
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    await commands.run('edit.revertAll');
    expect(wouldSave(tab)).toBe('a,b\n1,2\n');
    expect(tab.doc.isDirty).toBe(true);
  });

  it('are the ones of the file once it is saved', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:fake');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {});
    const { state, commands, tab } = await open('a,b\n1,2\n');
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    expect(asCsv(tab.doc).columns).toMatchObject({ from: [-1, 0, 1] });
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    click.mockRestore();
    expect(tab.doc.isDirty).toBe(false);
    expect(asCsv(tab.doc).columns).toBeNull();
    expect(new TextDecoder().decode(asCsv(tab.doc).bytes)).toBe(',a,b\n,1,2\n');
  });
});

describe('a CSV file whose columns are not certain', () => {
  const RAGGED = 'a,b\n1,2\n3\n4,5\n';

  it('shows the rows that keep them from being changed, and goes to the one that is clicked', async () => {
    const ui = stubUi({ showUnsoundRows: vi.fn(async () => ({ row: 2 })) });
    const { state, commands, tab } = await open(RAGGED, ui);
    const goToCell = vi.fn();
    commands.gridActions = { goToCell } as unknown as GridActionsPort;
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    expect(ui.showUnsoundRows).toHaveBeenCalledWith({
      problems: [expect.objectContaining({ row: 3 })],
      canConvert: true,
    });
    expect(goToCell).toHaveBeenCalledWith(2, 0);
    expect(wouldSave(tab)).toBe(RAGGED);
  });

  it('can be converted from there', async () => {
    const ui = stubUi({ showUnsoundRows: vi.fn(async () => 'convert' as const) });
    const { state, commands, tab } = await open(RAGGED, ui);
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    expect(ui.confirmConvert).toHaveBeenCalledWith('columns', 't.csv');
    expect(tab.doc.kind).toBe('rsf');
    expect(tab.doc.columnCount).toBe(3);
  });

  it('is only told of them where there are no spreadsheets', async () => {
    const { state, commands, tab, ui } = await open(RAGGED);
    setMinimalEditionForTests(true);
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    expect(ui.showUnsoundRows).toHaveBeenCalledWith(expect.objectContaining({ canConvert: false }));
    expect(wouldSave(tab)).toBe(RAGGED);
  });

  it('has its columns changed once the rows are deleted', async () => {
    const { state, commands, tab, ui } = await open(RAGGED);
    vi.mocked(ui.confirm).mockResolvedValue(true);
    state.setSelection(tab, { row: 2, col: 0 }, { row: 2, col: 1 }, 'row');
    await commands.run('sheet.deleteRows');
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    expect(ui.showUnsoundRows).not.toHaveBeenCalled();
    expect(wouldSave(tab)).toBe(',a,b\n,1,2\n,4,5\n');
  });

  it('is converted when a line break byte can be part of a character', async () => {
    // "日" in ISO-2022-JP, and a byte that is in no encoding the app reads.
    const bytes = new Uint8Array([27, 36, 66, 70, 124, 27, 40, 66, 44, 97, 10, 0x80, 44, 50, 10]);
    const ui = stubUi({ confirmConvert: vi.fn(async () => false) });
    const { state, commands, tab } = await open(bytes, ui);
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    expect(ui.confirmConvert).toHaveBeenCalledWith('columns', 't.csv');
    setMinimalEditionForTests(true);
    await commands.run('sheet.insertColLeft');
    expect(notified(ui)).toContain(t('notify.csvColumnsNotChanged.encoding', { encoding: 'ISO-2022-JP' }));
  });
});

describe('a file that is not a CSV file', () => {
  it('has its columns changed in a spreadsheet when it holds JSON lines', async () => {
    const ui = stubUi({ confirmConvert: vi.fn(async () => false) });
    const { state, commands, tab } = await open('{"a":1}\n{"a":2}\n', ui, 't.jsonl');
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    expect(ui.confirmConvert).toHaveBeenCalledWith('structure', 't.jsonl');
  });
});

describe('steps done to the values', () => {
  const DOUBLED = 'a,b\n1,2\n1,2\n3,4\n3,4\n';
  const allColumns = async (state: AppState, commands: Commands, tab: Tab): Promise<void> => {
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('sheet.removeDuplicateRows');
  };

  it('are not saved after a change to the columns, which another file has as they were', async () => {
    const ui = stubUi({ chooseRemoveDuplicates: vi.fn(async () => ({ columns: [0], headerRow: true })) });
    const { state, commands, tab } = await open(DOUBLED, ui);
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    vi.mocked(ui.chooseRemoveDuplicates).mockResolvedValue({ columns: [1], headerRow: true });
    await allColumns(state, commands, tab);
    expect(loggedSteps(tab)).toMatchObject([{ unsavable: 'columns' }]);
  });

  it('are saved when they came before it', async () => {
    const ui = stubUi({ chooseRemoveDuplicates: vi.fn(async () => ({ columns: [0], headerRow: true })) });
    const { state, commands, tab } = await open(DOUBLED, ui);
    await allColumns(state, commands, tab);
    selectColumns(state, tab, 0);
    await commands.run('sheet.insertColLeft');
    expect(loggedSteps(tab)).toMatchObject([{ unsavable: null }]);
  });
});
