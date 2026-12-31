// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The open files across a reload of the page (src/app/commands/open-again.ts):
 * every kind of file is open again afterwards, as it was shown, still tied to
 * its file, and without repeating what opening it said the first time.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { openAgain, packOpenFiles } from '../../../src/app/commands/open-again';
import { setLocale } from '../../../src/app/i18n';
import { AppState, type Tab } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { isCsv, isWorkbook } from '../../../src/core/editor-document';
import { RsfDocument } from '../../../src/core/rsf/document';
import { takeDownloads } from '../../support/disk';
import { stubUi } from '../../support/stub-ui';
import { rowsXml, xlsxFile } from '../../support/xlsx-files';

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

/** A file on disk, with a handle as the File System Access API gives one. */
function onDisk(name: string, bytes: Uint8Array) {
  const disk = { bytes, lastModified: 1, written: [] as Uint8Array[] };
  const handle = {
    kind: 'file',
    name,
    getFile: async () => new File([disk.bytes.slice()], name, { lastModified: disk.lastModified }),
    isSameEntry: async (other: unknown) => other === handle,
    createWritable: async () => ({
      write: async (data: Uint8Array) => void (disk.bytes = data.slice()),
      close: async () => {
        disk.lastModified += 1;
        disk.written.push(disk.bytes);
      },
    }),
  } as unknown as FileSystemFileHandle;
  const stamp = { lastModified: 1, size: bytes.length };
  return { disk, handle, opened: { name, bytes, handle, size: bytes.length, stamp } };
}

const dropped = (name: string, bytes: Uint8Array) => ({ name, bytes, handle: null, size: bytes.length });

function app(overrides: Partial<UiPort> = {}) {
  const state = new AppState();
  const ui = stubUi(overrides);
  return { state, ui, commands: new Commands(state, ui, document) };
}

/** Packs what `before` has open and opens it in a new page. */
async function reload(before: { state: AppState; ui: UiPort }, overrides: Partial<UiPort> = {}) {
  const packed = await packOpenFiles(before.ui, before.state);
  const after = app(overrides);
  const opened = await openAgain(after.ui, after.state, document, packed);
  return { ...after, packed, opened };
}

const values = ({ doc }: Tab): string[][] =>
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

describe('opening the files again after a reload', () => {
  it('opens a file of every kind as the kind it was, in the same order, with the same one shown', async () => {
    const book = RsfDocument.fromSheetValues('book.rsf', [
      { name: 'S', rows: [['cell', '=1+1']], columnCount: 2 },
    ]);
    const before = app();
    await before.commands.openFiles([
      dropped('a.csv', utf8('a,b\r\n1,2\r\n')),
      dropped('t.tsv', utf8('a\tb\n1\t2\n')),
      dropped('l.jsonl', utf8('{"a":1}\n{"a":2}\n')),
      dropped('book.rsf', book.toBytes()),
      dropped('note.md', utf8('# Title\n')),
      dropped('data.json', utf8('{"a": 1}\n')),
      dropped('conf.yaml', utf8('a: 1\n')),
      dropped('plain.txt', utf8('text\n')),
      dropped('x.xlsx', await xlsxFile({ sheets: [{ name: 'S', xml: rowsXml([['<c><v>5</v></c>']]) }] })),
    ]);
    before.state.activateTab(before.state.tabs[2].id);
    const { state, ui, opened } = await reload(before);
    expect(opened).toBe(9);
    expect(state.tabs.map(({ name }) => name)).toEqual(before.state.tabs.map(({ name }) => name));
    expect(state.tabs.map(values)).toEqual(before.state.tabs.map(values));
    const kinds = (tab: Tab): unknown[] => [isCsv(tab.doc), tab.textFile?.kind, !!tab.xlsx, tab.doc.isDirty];
    expect(state.tabs.map(kinds)).toEqual(before.state.tabs.map(kinds));
    expect(state.activeTab?.name).toBe('l.jsonl');
    // It was all said when the files were opened the first time.
    expect(ui.notify).not.toHaveBeenCalled();
    expect(ui.showMessage).not.toHaveBeenCalled();
    expect(ui.chooseFileType).not.toHaveBeenCalled();
  });

  it('shows a table as it was: its encoding and delimiter, place, widths, freeze, sort, filter and protection', async () => {
    const before = app();
    await before.commands.openFiles([dropped('a.csv', utf8('a;b\n3;4\n1;2\n'))]);
    const tab = before.state.activeTab!;
    if (!isCsv(tab.doc)) {
      throw new Error('not a table');
    }
    before.state.setBaseline(tab, tab.doc.reinterpret({ encoding: 'shift_jis', delimiter: ',' }));
    const doc = tab.doc;
    doc.sort = {
      ...{ top: 1, left: 0, bottom: 2, right: 0, headerRow: false },
      keys: [{ col: 0, ascending: true }],
    };
    before.state.setReadOnly(tab, false);
    before.state.setSelection(tab, { row: 2, col: 0 }, { row: 1, col: 0 });
    Object.assign(tab, { colWidths: [150], zoom: 80, freeze: { rows: 1, cols: 0 } });
    const { state } = await reload(before);
    const again = state.activeTab!;
    expect(isCsv(again.doc) && [again.doc.encoding, again.doc.delimiter]).toEqual(['shift_jis', ',']);
    expect(isCsv(again.doc) && again.doc.sort).toEqual(doc.sort);
    expect(again).toMatchObject({
      selection: { row: 2, col: 0 },
      anchor: { row: 1, col: 0 },
      colWidths: [150],
      zoom: 80,
      freeze: { rows: 1, cols: 0 },
      readOnly: false,
    });
  });

  it('shows the worksheet of a workbook that was shown', async () => {
    const book = RsfDocument.fromSheetValues('book.rsf', [
      { name: 'First', rows: [['1']], columnCount: 1 },
      { name: 'Second', rows: [['2']], columnCount: 1 },
    ]);
    const before = app();
    await before.commands.openFiles([dropped('book.rsf', book.toBytes())]);
    const tab = before.state.activeTab!;
    before.state.setActiveSheet(tab, (tab.doc as RsfDocument).sheets[1].id);
    const { state } = await reload(before);
    const { doc } = state.activeTab!;
    expect(isWorkbook(doc) && doc.activeSheet.name).toBe('Second');
  });

  it('keeps each file tied to its place: a save writes to the same file, or the same Drive file', async () => {
    const { disk, handle, opened } = onDisk('a.csv', utf8('a,b\n1,2\n'));
    const before = app();
    await before.commands.openFiles([opened, dropped('d.csv', utf8('x\n'))]);
    before.state.tabs[1].drive = { fileId: 'id', name: 'd.csv' };
    const { state, commands } = await reload(before);
    const [first, second] = state.tabs;
    expect(first.handle).toBe(handle);
    expect(second.drive).toEqual({ fileId: 'id', name: 'd.csv' });
    state.setReadOnly(first, false);
    state.editCell(first, 1, 0, '9');
    expect(await commands.save(first, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(new TextDecoder().decode(disk.bytes)).toBe('a,b\n9,2\n');
  });

  it('keeps how the last save of each file ended, which Details and the tab show', async () => {
    takeDownloads();
    const before = app();
    await before.commands.openFiles([onDisk('a.csv', utf8('a\n')).opened, dropped('d.csv', utf8('x\n'))]);
    const [written, downloaded] = before.state.tabs;
    await before.commands.save(written, KEEP_SAVE_OPTIONS);
    await before.commands.save(downloaded, KEEP_SAVE_OPTIONS);
    const { state } = await reload(before);
    expect(state.tabs.map(({ lastSave }) => lastSave)).toEqual([written.lastSave, downloaded.lastSave]);
    expect(state.tabs.map(({ lastSave }) => lastSave?.how)).toEqual(['written', 'downloaded']);
    expect(state.tabs.map(({ isUnconfirmed }) => isUnconfirmed)).toEqual([false, true]);
  });

  it('opens what the tab showed when the file on disk is another by now, and a save still asks first', async () => {
    const { disk, opened } = onDisk('a.csv', utf8('a,b\n1,2\n'));
    const before = app();
    await before.commands.openFiles([opened]);
    disk.bytes = utf8('changed,elsewhere\n');
    disk.lastModified = 5;
    const { state, commands, ui } = await reload(before, {
      confirmChangedOnDisk: vi.fn(async () => 'cancel' as const),
    });
    const tab = state.activeTab!;
    expect(values(tab)).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    state.setReadOnly(tab, false);
    state.editCell(tab, 1, 0, '9');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect(ui.confirmChangedOnDisk).toHaveBeenCalledWith('a.csv');
    expect(disk.written).toEqual([]);
  });

  it('asks for permission to look at the file before a save, which the reload may have taken away', async () => {
    const { disk, handle, opened } = onDisk('a.csv', utf8('a\n'));
    const before = app();
    await before.commands.openFiles([opened]);
    const { state, commands, ui } = await reload(before, {
      confirmChangedOnDisk: vi.fn(async () => 'cancel' as const),
    });
    let allowed = false;
    const readable = handle.getFile;
    Object.assign(handle, {
      queryPermission: async () => (allowed ? 'granted' : 'prompt'),
      requestPermission: async () => {
        allowed = true;
        return 'granted';
      },
      getFile: async () =>
        allowed ? readable() : Promise.reject(new DOMException('not allowed', 'NotAllowedError')),
    });
    disk.bytes = utf8('changed elsewhere\n');
    disk.lastModified = 5;
    const tab = state.activeTab!;
    state.setReadOnly(tab, false);
    state.editCell(tab, 0, 0, '9');
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect(ui.confirmChangedOnDisk).toHaveBeenCalledTimes(1);
    expect(disk.written).toEqual([]);
  });

  it('opens two new documents that hold the same as two tabs', async () => {
    const before = app();
    const [first, second] = [before.commands.newCsvDocument(), before.commands.newCsvDocument()];
    second.name = first.name;
    expect(before.state.tabs.some(({ doc }) => doc.isDirty)).toBe(false);
    const { state, opened } = await reload(before);
    expect(opened).toBe(2);
    expect(state.tabs.map(({ neverSaved }) => neverSaved)).toEqual([true, true]);
  });

  it('opens the rest when one file cannot be read any more, or came from a version it does not know', async () => {
    const before = app();
    await before.commands.openFiles([dropped('a.csv', utf8('a\n')), dropped('b.csv', utf8('b\n'))]);
    const packed = (await packOpenFiles(before.ui, before.state)) as Array<{ file: Blob }>;
    packed[0].file.arrayBuffer = async () => Promise.reject(new DOMException('gone', 'NotReadableError'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const after = app();
    const opened = await openAgain(after.ui, after.state, document, [
      ...packed,
      { ...packed[1], shape: 99 },
      'nonsense',
      null,
    ]);
    logged.mockRestore();
    expect(opened).toBe(1);
    expect(after.state.tabs.map(({ name }) => name)).toEqual(['b.csv']);
  });
});
