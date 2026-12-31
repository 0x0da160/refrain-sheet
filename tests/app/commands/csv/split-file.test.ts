// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Split CSV File… through the command layer (`src/app/commands/csv/split-file.ts`):
 * the files it writes into a folder, or downloads in one ZIP file, and when it
 * writes nothing.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../../src/app/i18n';
import type { FileSplitDialogInput } from '../../../../src/app/ports/ui-port';
import { AppState } from '../../../../src/app/state';
import { initCsvEngine } from '../../../../src/core/csv/engine';
import type { FileSplit } from '../../../../src/core/csv/split-file';
import { ZipArchive } from '../../../../src/core/interchange/xlsx/zip';
import { asCsv, enc, utf8 } from '../../../support/helpers';
import { bytesOfBlob, takeDownloads } from '../../../support/disk';
import { memoryFolder } from '../../../support/memory-folder';
import { pauseBetweenPresses } from '../../../support/presses';
import { stubUi } from '../../../support/stub-ui';

async function open(source: string | Uint8Array, name = 'orders.csv') {
  const state = new AppState();
  const ui = stubUi();
  const commands = new Commands(state, ui, document);
  const bytes = typeof source === 'string' ? utf8(source) : source;
  await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
  vi.mocked(ui.notify).mockClear();
  return { state, commands, tab: state.activeTab!, ui };
}

/** The folders the user picks one after another, and nothing once they are used up. */
function pickFolders(...folders: { folder: unknown }[]) {
  const picker = vi.fn(async () => {
    const next = folders.shift();
    if (!next) throw new DOMException('closed', 'AbortError');
    return next.folder;
  });
  vi.stubGlobal('showDirectoryPicker', picker);
  return picker;
}

/** Answers the dialog with `split` as a user does who waits for the files, and keeps what it was asked and shown. */
function answer(ui: UiPort, split: FileSplit) {
  const seen: { input: FileSplitDialogInput | null; outline: unknown } = { input: null, outline: null };
  vi.mocked(ui.chooseFileSplit).mockImplementation(async (input) => {
    seen.input = input;
    seen.outline = await input.preview(split);
    return split;
  });
  return seen;
}

const byRows = (rows: number): FileSplit => ({ by: 'rows', rows, headerRow: true });
const byColumn = (column: number): FileSplit => ({ by: 'column', column, headerRow: true });
const notified = (ui: UiPort): string[] => vi.mocked(ui.notify).mock.calls.map(([message]) => message);

const locale = getLocale();
beforeAll(async () => {
  await initCsvEngine();
});
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ORDERS = '#2026\r\nregion,name\r\nEast,"Ann"\r\nWest, Bob\r\nEast,"C, d"\r\n';

describe('splitting a CSV file into files of a folder', () => {
  it('writes each part with the notes and headings, and leaves the file as it is', async () => {
    const { state, commands, tab, ui } = await open(ORDERS);
    const { folder, written } = memoryFolder('parts', { 'other.csv': 'x\n' });
    pickFolders({ folder });
    state.setSelection(tab, { row: 3, col: 1 }, { row: 3, col: 1 });
    const seen = answer(ui, byRows(2));
    await commands.run('file.splitCsv');

    expect(seen.input).toMatchObject({ column: 1, rows: 4, toFolder: true });
    expect(seen.input?.columns).toEqual([
      { letter: 'A', heading: 'region' },
      { letter: 'B', heading: 'name' },
    ]);
    expect(seen.outline).toEqual({
      count: 2,
      files: [
        { name: 'orders-01.csv', rows: 2 },
        { name: 'orders-02.csv', rows: 1 },
      ],
    });
    expect([...written]).toEqual([
      ['orders-01.csv', '#2026\r\nregion,name\r\nEast,"Ann"\r\nWest, Bob\r\n'],
      ['orders-02.csv', '#2026\r\nregion,name\r\nEast,"C, d"\r\n'],
    ]);
    expect(notified(ui)).toEqual([t('notify.csvSplit', { n: 2, folder: 'parts' })]);
    // The file itself is only read, so a protected one, as every opened file is, needs no question.
    expect(tab.readOnly).toBe(true);
    expect(ui.requestEditing).not.toHaveBeenCalled();
    expect(tab.doc.isDirty).toBe(false);
  });

  it('puts the rows with one value into one file, and takes unsaved edits along', async () => {
    const { state, commands, tab, ui } = await open(ORDERS);
    state.setReadOnly(tab, false);
    state.editCell(tab, 3, 0, 'East', 'history.editCell');
    state.editCell(tab, 4, 0, 'West', 'history.editCell');
    const { folder, written } = memoryFolder('parts', {});
    pickFolders({ folder });
    answer(ui, byColumn(0));
    await commands.run('file.splitCsv');
    expect([...written]).toEqual([
      ['orders-East.csv', '#2026\r\nregion,name\r\nEast,"Ann"\r\nEast, Bob\r\n'],
      ['orders-West.csv', '#2026\r\nregion,name\r\nWest,"C, d"\r\n'],
    ]);
    expect(tab.doc.isDirty).toBe(true); // it is still not saved
  });

  it('never replaces a file, and offers another folder', async () => {
    const { commands, ui } = await open(ORDERS);
    const taken = memoryFolder('taken', { 'orders-West.csv': 'mine\n' });
    const free = memoryFolder('free', {});
    const picker = pickFolders(taken, free);
    answer(ui, byColumn(0));
    await commands.run('file.splitCsv');
    expect(ui.confirm).toHaveBeenCalledWith(
      t('splitFile.inFolder.title'),
      t('splitFile.inFolder.message', { folder: 'taken', name: 'orders-West.csv' }),
      t('splitFile.inFolder.other'),
      t('removeDuplicates.cancel'),
    );
    expect(picker).toHaveBeenCalledTimes(2);
    expect(taken.written.size).toBe(0);
    expect([...free.written.keys()]).toEqual(['orders-East.csv', 'orders-West.csv']);
  });

  it('writes nothing when the dialog, the folder picker or that question is closed', async () => {
    const { commands, ui } = await open(ORDERS);
    const taken = memoryFolder('taken', { 'orders-01.csv': 'mine\n' });
    const picker = pickFolders(taken);
    await commands.run('file.splitCsv'); // the dialog is closed
    expect(picker).not.toHaveBeenCalled();

    answer(ui, byRows(2));
    vi.mocked(ui.confirm).mockResolvedValue(false);
    pauseBetweenPresses();
    await commands.run('file.splitCsv');
    expect(ui.confirm).toHaveBeenCalledOnce();
    pauseBetweenPresses();
    await commands.run('file.splitCsv'); // no folder is picked
    expect(picker).toHaveBeenCalledTimes(2);
    expect(taken.written.size).toBe(0);
    expect(notified(ui)).toEqual([]);
  });

  it('stops at the first file that cannot be written, and says how many were', async () => {
    const { commands, ui } = await open(ORDERS);
    const { folder, written, failing } = memoryFolder('parts', {});
    failing.add('orders-02.csv');
    pickFolders({ folder });
    answer(ui, byRows(1));
    await commands.run('file.splitCsv');
    expect([...written.keys()]).toEqual(['orders-01.csv']);
    expect(ui.showMessage).toHaveBeenCalledWith(
      t('splitFile.notAll.title'),
      t('splitFile.notAll.message', {
        folder: 'parts',
        saved: 1,
        n: 3,
        name: 'orders-02.csv',
        error: 'The disk is full.',
      }),
    );
    expect(notified(ui)).toEqual([]);
  });

  it('stops when the user says so, and says how many files there are', async () => {
    const { commands, ui } = await open(ORDERS);
    const { folder, written } = memoryFolder('parts', {});
    pickFolders({ folder });
    answer(ui, byRows(1));
    vi.mocked(ui.setBusy).mockImplementation((_label, _progress, onCancel) => {
      if (written.size === 2) onCancel?.();
    });
    await commands.run('file.splitCsv');
    expect([...written.keys()]).toEqual(['orders-01.csv', 'orders-02.csv']);
    expect(notified(ui)).toEqual([t('notify.csvSplitStopped', { folder: 'parts', saved: 2, n: 3 })]);
  });

  it('tells why a folder cannot be used', async () => {
    const { commands, ui } = await open(ORDERS);
    vi.stubGlobal(
      'showDirectoryPicker',
      vi.fn(async () => {
        throw new DOMException('Not allowed.', 'SecurityError');
      }),
    );
    answer(ui, byRows(2));
    await commands.run('file.splitCsv');
    expect(notified(ui)).toEqual([t('csvSteps.batch.pickFailed', { error: 'Not allowed.' })]);
  });
});

describe('splitting a CSV file where no folder can be picked', () => {
  it('downloads the files in one ZIP file', async () => {
    const { commands, ui } = await open(enc('都市\t人口\r\n東京\t1\r\n大阪\t2\r\n', 'shift_jis'), '都市.tsv');
    const names = takeDownloads();
    const seen = answer(ui, byColumn(0));
    await commands.run('file.splitCsv');
    expect(seen.input?.toFolder).toBe(false);
    expect(names).toEqual(['都市.zip']);

    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    const zip = ZipArchive.open(await bytesOfBlob(blob))!;
    expect([...zip.names()]).toEqual(['都市-東京.tsv', '都市-大阪.tsv']);
    expect(zip.read('都市-東京.tsv')).toMatchObject({
      ok: true,
      bytes: enc('都市\t人口\r\n東京\t1\r\n', 'shift_jis'),
    });
    expect(notified(ui)).toEqual([t('notify.csvSplitDownload', { n: 2, name: '都市.zip' })]);
  });

  it('downloads nothing when the user stops it', async () => {
    const { commands, ui } = await open(ORDERS);
    const names = takeDownloads();
    answer(ui, byRows(1));
    vi.mocked(ui.setBusy).mockImplementation((_label, _progress, onCancel) => onCancel?.());
    await commands.run('file.splitCsv');
    expect(names).toEqual([]);
    expect(notified(ui)).toEqual([]);
  });
});

describe('a file that is not split', () => {
  it('has characters its encoding does not have', async () => {
    const { state, commands, tab, ui } = await open(enc('名前,x\r\n東,1\r\n', 'shift_jis'));
    state.setReadOnly(tab, false);
    state.editCell(tab, 1, 1, '😀', 'history.editCell');
    await commands.run('file.splitCsv');
    expect(ui.chooseFileSplit).not.toHaveBeenCalled();
    expect(notified(ui)).toEqual([
      t('notify.csvNotSplit.characters', { n: 1, encoding: t('encoding.shift_jis') }),
    ]);
  });

  it('may be in UTF-16, where a line-break byte can be part of a character', async () => {
    const utf16 = new Uint8Array([0xff, 0xfe, 0x61, 0x00, 0x0a, 0x00, 0x62, 0x00, 0x0a, 0x00]);
    const { state, commands, tab, ui } = await open(utf16);
    // Opened as Shift_JIS by hand (File > Reopen with Encoding).
    state.setBaseline(tab, asCsv(tab.doc).reinterpret({ encoding: 'shift_jis' }));
    await commands.run('file.splitCsv');
    expect(ui.chooseFileSplit).not.toHaveBeenCalled();
    expect(notified(ui)).toEqual([t('notify.csvNotSplit.encoding', { encoding: 'UTF-16' })]);
  });

  it('is a JSON Lines file', async () => {
    const { commands } = await open('{"a":1}\n{"a":2}\n', 'log.jsonl');
    expect(commands.isEnabled('file.splitCsv')).toBe(false);
    expect(commands.disabledReason('file.splitCsv')).toBe(t('splitFile.csvOnly'));
  });
});
