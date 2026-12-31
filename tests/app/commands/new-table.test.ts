// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A new CSV, TSV or JSONL table that is in no file yet: whatever is done to
 * it, what was typed counts as unsaved until a save, so that nothing is closed
 * without a question. Inserting or deleting rows or columns makes another
 * document of the whole table (`StructuralOpsState`), which has no edits.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setLocale, t } from '../../../src/app/i18n';
import { AppState, type Tab } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { Disk, withSaveDialog } from '../../support/disk';
import { stubUi } from '../../support/stub-ui';

/** A new table of the kind `command` makes, with `typed` in its first cell. */
async function typedInto(command: 'file.newCsv' | 'file.newTsv' | 'file.newJsonl', ui: Partial<UiPort> = {}) {
  const state = new AppState();
  const port = stubUi({ confirmUnsaved: vi.fn(async () => 'cancel' as const), ...ui });
  const commands = new Commands(state, port, document);
  await commands.run(command);
  const tab = state.activeTab!;
  state.editCell(tab, 0, 0, 'typed');
  state.setSelection(tab, { row: 0, col: 0 });
  return { state, commands, tab, confirmUnsaved: port.confirmUnsaved, ui: port };
}

const rowsOf = ({ doc }: Tab): string[][] =>
  Array.from({ length: doc.rowCount }, (_, row) =>
    Array.from({ length: doc.columnCount }, (_, col) => doc.getValue(row, col)),
  );

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  localStorage.clear();
  setLocale('en');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a new table whose rows or columns were changed', () => {
  it.each([
    ['file.newCsv', 'sheet.insertRowBelow', 'untitled.csv'],
    ['file.newCsv', 'sheet.insertColRight', 'untitled.csv'],
    ['file.newTsv', 'sheet.insertRowBelow', 'untitled.tsv'],
    ['file.newJsonl', 'sheet.insertColRight', 'untitled.jsonl'],
  ] as const)('%s and then %s: closing it asks first', async (command, change, name) => {
    const { state, commands, tab, confirmUnsaved } = await typedInto(command);
    await commands.run(change);
    expect(rowsOf(tab)[0][0]).toBe('typed');
    expect(tab.doc.isDirty).toBe(true);
    await commands.run('file.closeTab');
    expect(confirmUnsaved).toHaveBeenCalledExactlyOnceWith([name]);
    expect(state.tabs).toEqual([tab]);
  });

  it('is saved after its first save', async () => {
    const disk = new Disk('people.csv');
    withSaveDialog(disk);
    const { state, commands, tab, confirmUnsaved } = await typedInto('file.newCsv');
    await commands.run('sheet.insertRowBelow');
    await commands.run('file.save');
    expect(disk.text).toBe('typed\n\n');
    expect(tab.doc.isDirty).toBe(false);
    await commands.run('file.closeTab');
    expect(confirmUnsaved).not.toHaveBeenCalled();
    expect(state.tabs).toEqual([]);
  });

  it('has something to discard only once a cell is edited again, and stays unsaved without it', async () => {
    const { state, commands, tab, ui } = await typedInto('file.newCsv');
    expect(commands.isEnabled('edit.revertAll')).toBe(true);
    await commands.run('sheet.insertRowBelow');
    expect(commands.isEnabled('edit.revertAll')).toBe(false);
    state.editCell(tab, 1, 0, 'more');
    expect(commands.isEnabled('edit.revertAll')).toBe(true);
    await commands.run('edit.revertAll');
    expect(ui.notify).toHaveBeenLastCalledWith(t('notify.reverted'), 'info');
    expect(rowsOf(tab)).toEqual([['typed'], ['']]);
    expect(tab.doc.isDirty).toBe(true);
  });

  it('is still unsaved when it is read again with another delimiter', async () => {
    const chooseReopen = vi.fn(async () => ({ encoding: 'utf-8', delimiter: ';' }) as const);
    const { commands, tab } = await typedInto('file.newCsv', { chooseReopen });
    await commands.run('sheet.insertRowBelow');
    await commands.run('file.reopen');
    expect(chooseReopen).toHaveBeenCalledOnce();
    expect(rowsOf(tab)[0]).toEqual(['typed']);
    expect(tab.doc.isDirty).toBe(true);
  });

  it.each(['text', 'csv'] as const)('is still unsaved when it is read again as %s', async (kind) => {
    const { commands, tab } = await typedInto('file.newCsv', { chooseFileType: vi.fn(async () => kind) });
    await commands.run('sheet.insertRowBelow');
    await commands.run('file.reopenAs');
    expect(rowsOf(tab)[0][0]).toMatch(/^typed/);
    expect(tab.doc.isDirty).toBe(true);
  });
});

describe('a new table nobody typed into', () => {
  it('is closed without a question, also after its rows were changed and that was undone', async () => {
    const { state, commands, tab, confirmUnsaved } = await typedInto('file.newCsv');
    await commands.run('sheet.insertRowBelow');
    state.undo(tab);
    state.undo(tab);
    await commands.run('file.closeTab');
    expect(confirmUnsaved).not.toHaveBeenCalled();
    expect(state.tabs).toEqual([]);
  });
});
