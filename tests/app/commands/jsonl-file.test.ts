// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * JSON Lines files in the app: opened as a table, edited, saved back into the
 * same file, exported, and made anew. What a save does to the bytes of a line
 * is `tests/core/csv/jsonl.test.ts`.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import type { OpenedFile } from '../../../src/app/file-access';
import { setLocale, t } from '../../../src/app/i18n';
import { tableFormatOf } from '../../../src/app/table-format';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { compileQuery } from '../../../src/core/search';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { csvRows } from '../../../src/app/commands/tab-as-sheet';
import { asCsv, enc, utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

const LOG = '{"id": 1, "name": "Ann"}\n{"id": 2, "name": "Bo", "tags": ["x", "y"]}\n';

/** A file on disk: a handle, and what has been written through it. */
function disk(name: string) {
  const writes: string[] = [];
  const handle = {
    kind: 'file',
    name,
    isSameEntry: async () => false,
    createWritable: async () => ({
      write: async (data: Uint8Array) => void writes.push(new TextDecoder().decode(data)),
      close: async () => undefined,
    }),
  } as unknown as FileSystemFileHandle;
  return { handle, writes };
}

function file(name: string, content: string | Uint8Array, handle: FileSystemFileHandle | null = null) {
  const bytes = typeof content === 'string' ? utf8(content) : content;
  return { name, bytes, handle, size: bytes.length } satisfies OpenedFile;
}

function setup(ui: UiPort = stubUi()) {
  const state = new AppState();
  state.announce = vi.fn();
  return { ui, state, commands: new Commands(state, ui, document) };
}

/** `LOG` opened from disk and unprotected. */
async function openLog(ui?: UiPort) {
  const app = setup(ui);
  const { handle, writes } = disk('log.jsonl');
  await app.commands.openFiles([file('log.jsonl', LOG, handle)]);
  const tab = app.state.activeTab!;
  app.state.setReadOnly(tab, false);
  return { ...app, tab, writes };
}

/** Stub the browser's Save dialog; returns what it was asked for and what was written to the picked file. */
function withSaveDialog(picked: string) {
  const { handle, writes } = disk(picked);
  const dialog = vi.fn(async (_options: { suggestedName: string; types: unknown[] }) => handle);
  vi.stubGlobal('showSaveFilePicker', dialog);
  return { dialog, writes };
}

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  setLocale('en');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('opening a JSONL file', () => {
  it.each(['log.jsonl', 'LOG.NDJSON'])('shows %s as a table with the keys in row 1', async (name) => {
    const { commands, state } = setup();
    await commands.openFiles([file(name, LOG)]);
    const tab = state.activeTab!;
    expect(tableFormatOf(tab)).toBe('jsonl');
    expect(csvRows(asCsv(tab.doc))).toEqual([
      ['id', 'name', 'tags'],
      ['1', 'Ann', ''],
      ['2', 'Bo', '["x", "y"]'],
    ]);
  });

  it.each([
    ['a line that is not an object', utf8('{"a":1}\n\nhello\n'), 'line 3'],
    ['another encoding', enc('{"a":"日本"}\n', 'shift_jis'), 'UTF-8'],
    ['no lines', utf8(''), 'no keys'],
  ])('opens a file with %s as text, and says why', async (_, bytes, reason) => {
    const { commands, state, ui } = setup();
    await commands.openFiles([file('bad.jsonl', bytes)]);
    expect(state.activeTab!.textFile?.kind).toBe('text');
    expect(ui.notify).toHaveBeenLastCalledWith(expect.stringContaining(reason), 'warn');
  });

  it('reads a .json file with one object on each line as a table on Reopen as…', async () => {
    const { commands, state, ui } = setup(stubUi({ chooseFileType: vi.fn(async () => 'jsonl' as const) }));
    await commands.openFiles([file('log.json', LOG)]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    expect(tab.textFile?.kind).toBe('json');
    await commands.run('file.reopenAs');
    expect(tab.textFile).toBeNull();
    expect(tableFormatOf(tab)).toBe('jsonl');
    expect(tab.doc.getValue(1, 1)).toBe('Ann');
    expect(ui.showMessage).not.toHaveBeenCalled();
  });

  it('leaves the tab as it is when Reopen as… finds a line that cannot be a row', async () => {
    const { commands, state, ui } = setup(stubUi({ chooseFileType: vi.fn(async () => 'jsonl' as const) }));
    await commands.openFiles([file('people.csv', 'id,name\n1,Ann\n')]);
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    const before = tab.doc;
    await commands.run('file.reopenAs');
    expect(tab.doc).toBe(before);
    expect(ui.showMessage).toHaveBeenCalledWith(
      t('dialog.jsonlInvalid.title'),
      expect.stringContaining('line 1'),
    );
  });
});

describe('editing and saving a JSONL file', () => {
  it('rewrites only the edited value, and goes on with the saved file', async () => {
    const { commands, state, tab, writes, ui } = await openLog();
    state.editCell(tab, 1, 1, 'Anna');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(writes).toEqual([LOG.replace('"Ann"', '"Anna"')]);
    expect(tab.doc.isDirty).toBe(false);
    expect(tableFormatOf(tab)).toBe('jsonl');
    expect(ui.confirmJsonlTypeChange).not.toHaveBeenCalled();

    state.editCell(tab, 2, 0, '20');
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(writes[1]).toBe(LOG.replace('"Ann"', '"Anna"').replace('2,', '20,'));
  });

  it('saves the bytes as they were when nothing is edited', async () => {
    const { commands, tab, writes } = await openLog();
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(writes).toEqual([LOG]);
  });

  it('asks before a number is saved as text, and saves nothing when declined', async () => {
    const answers = [false, true];
    const confirmJsonlTypeChange = vi.fn(async () => answers.shift()!);
    const { commands, state, tab, writes } = await openLog(stubUi({ confirmJsonlTypeChange }));
    state.editCell(tab, 1, 0, 'one');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect(confirmJsonlTypeChange).toHaveBeenCalledWith([{ row: 1, col: 0 }]);
    expect(writes).toEqual([]);
    expect(tab.doc.isDirty).toBe(true);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(writes).toEqual([LOG.replace('1,', '"one",')]);
  });

  it('keeps the keys in row 1: an edit leaves them, and says so', async () => {
    const { state, tab } = await openLog();
    state.editCell(tab, 0, 0, 'number');
    expect(tab.doc.isDirty).toBe(false);
    expect(state.announce).toHaveBeenLastCalledWith(t('notify.jsonlKeysFixed'));

    const change = (row: number, after: string) => ({ row, col: 1, before: null, after });
    state.bulkEdit(tab, [change(0, 'title'), change(1, 'Zoe')], 'Paste');
    expect([tab.doc.getValue(0, 1), tab.doc.getValue(1, 1)]).toEqual(['name', 'Zoe']);
    expect(state.announce).toHaveBeenLastCalledWith(t('notify.jsonlKeysKept'));
    state.undo(tab);
    expect(tab.doc.isDirty).toBe(false);
  });

  it('leaves the keys out of Replace All', async () => {
    const { commands, tab } = await openLog();
    const query = compileQuery({ text: 'n', matchCase: false, regex: false });
    expect(await commands.replaceAll(query, 'm')).toMatchObject({ count: 2, cells: 1 });
    expect([tab.doc.getValue(0, 1), tab.doc.getValue(1, 1)]).toEqual(['name', 'Amm']);
  });

  it('deletes lines, but not the row of keys', async () => {
    const { commands, state, tab, writes, ui } = await openLog();
    state.setSelection(tab, { row: 0, col: 0 }, null);
    await commands.run('sheet.deleteRows');
    expect(tab.doc.rowCount).toBe(3);
    expect(ui.notify).toHaveBeenLastCalledWith(t('notify.jsonlKeysNotDeleted'), 'warn');

    state.setSelection(tab, { row: 1, col: 0 }, null);
    await commands.run('sheet.deleteRows');
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(writes).toEqual([LOG.slice(LOG.indexOf('\n') + 1)]);
  });

  it('has none of the commands about a CSV file’s format and check sheets', async () => {
    const { commands } = await openLog();
    for (const id of [
      'file.reopen',
      'file.saveOptions',
      'data.checkImport',
      'data.saveSteps',
      'data.runSteps',
      'sheet.exportJsonl',
    ] as const) {
      expect(commands.isEnabled(id), id).toBe(false);
    }
    for (const id of ['sheet.exportCsv', 'sheet.exportTsv', 'sheet.exportJson', 'sheet.convert'] as const) {
      expect(commands.isEnabled(id), id).toBe(true);
    }
  });
});

describe('a new JSONL file', () => {
  it('writes its rows as lines on the first save, and from then on is that file', async () => {
    const { dialog, writes } = withSaveDialog('people.jsonl');
    const { commands, state } = setup();
    await commands.run('file.newJsonl');
    const tab = state.activeTab!;
    expect(tab.name).toBe('untitled.jsonl');
    const grow = [
      'sheet.addColumn',
      'sheet.addColumn',
      'sheet.addRow',
      'sheet.addRow',
      'sheet.addRow',
    ] as const;
    for (const command of grow) {
      await commands.run(command);
    }
    const rows = [
      ['id', 'name', ''],
      ['1', 'Ann', ''],
      ['', '', ''],
      ['2', '', ''],
    ];
    rows.forEach((row, r) => row.forEach((value, c) => state.editCell(tab, r, c, value)));

    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(dialog.mock.calls[0][0]).toMatchObject({
      suggestedName: 'untitled.jsonl',
      types: [{ description: 'JSON Lines', accept: { 'application/jsonl': ['.jsonl', '.ndjson'] } }],
    });
    expect(writes).toEqual(['{"id":1,"name":"Ann"}\n{"id":2,"name":null}\n']);
    expect(tab.name).toBe('people.jsonl');
    expect(csvRows(asCsv(tab.doc))).toEqual([
      ['id', 'name'],
      ['1', 'Ann'],
      ['2', ''],
    ]);

    state.editCell(tab, 2, 1, 'Bo');
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(writes[1]).toBe('{"id":1,"name":"Ann"}\n{"id":2,"name":"Bo"}\n');
    expect(dialog).toHaveBeenCalledTimes(1);
  });

  it('is not written while it has keys only, so the keys are not lost', async () => {
    const { dialog } = withSaveDialog('people.jsonl');
    const { commands, state, ui } = setup();
    await commands.run('file.newJsonl');
    const tab = state.activeTab!;
    state.editCell(tab, 0, 0, 'id');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect(dialog).not.toHaveBeenCalled();
    expect(tab.doc.getValue(0, 0)).toBe('id');
    expect(tab.neverSaved).toBe(true);
    expect(ui.notify).toHaveBeenCalledWith(t('notify.jsonlNoRows', { name: 'untitled.jsonl' }), 'warn');
  });
});

describe('exporting', () => {
  it('writes a CSV file as JSONL: numbers, true/false and JSON as they are, the rest as text', async () => {
    const { dialog, writes } = withSaveDialog('t.jsonl');
    const { commands, ui } = setup();
    await commands.openFiles([
      file('t.csv', 'id,code,ok,tags,\n1,007,TRUE,"{""a"": [1]}",\n,,,,\n2,x,false,[1,z\n'),
    ]);
    await commands.run('sheet.exportJsonl');
    expect(ui.confirmExportJsonl).toHaveBeenCalledWith('t.csv');
    expect(dialog.mock.calls[0][0].suggestedName).toBe('t.jsonl');
    expect(writes).toEqual([
      '{"id":1,"code":"007","ok":true,"tags":{"a": [1]},"Column5":null}\n' +
        '{"id":2,"code":"x","ok":false,"tags":"[1","Column5":"z"}\n',
    ]);
  });

  it('writes a JSONL file as JSON with every line as it is, edits included', async () => {
    const { commands, state, tab } = await openLog();
    const { writes } = withSaveDialog('log.json');
    state.editCell(tab, 1, 1, '007');
    await commands.run('sheet.exportJson');
    expect(writes).toEqual([
      '[\n  {"id": 1, "name": "007"},\n  {"id": 2, "name": "Bo", "tags": ["x", "y"]}\n]',
    ]);
  });

  it('writes a JSONL file as TSV', async () => {
    const chooseExportTsv = vi.fn(async () => ({
      encoding: 'utf-8' as const,
      bom: false,
      lineEnding: 'lf' as const,
      delimiter: '\t' as const,
      quoteStyle: 'minimal' as const,
    }));
    const { commands } = await openLog(stubUi({ chooseExportTsv }));
    const { dialog, writes } = withSaveDialog('log.tsv');
    await commands.run('sheet.exportTsv');
    expect(dialog.mock.calls[0][0].suggestedName).toBe('log.tsv');
    expect(writes[0]).toMatch(/^id\tname\ttags\n1\tAnn\t\n2\tBo\t/);
  });
});
