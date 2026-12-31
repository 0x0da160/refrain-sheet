// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Saving to Google Drive while an upload is under way: one file, and nothing typed meanwhile is lost. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

interface Uploaded {
  name: string;
  bytes: Uint8Array;
  fileId?: string;
}
const drive = vi.hoisted(() => ({
  uploads: [] as unknown[],
  waiting: [] as Array<() => void>,
  /** What the next upload fails with. */
  failure: null as Error | null,
}));

vi.mock('../../../src/app/drive/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/app/drive/config')>()),
  driveConfigured: () => true,
}));
vi.mock('../../../src/app/drive/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/app/drive/auth')>()),
  getAccessToken: async () => 'token',
}));
vi.mock('../../../src/app/drive/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/app/drive/client')>()),
  uploadFile: async (file: Uploaded) => {
    if (drive.failure) throw drive.failure;
    drive.uploads.push(file);
    await new Promise<void>((resolve) => drive.waiting.push(resolve));
    return { id: file.fileId ?? `new-${drive.uploads.length}`, name: file.name };
  },
}));

import { Commands, type UiPort } from '../../../src/app/commands';
import { AppState } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { Disk, withSaveDialog } from '../../support/disk';
import { stubUi } from '../../support/stub-ui';

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

async function open(name = 'a.csv', content = 'a,b\n', overrides: Partial<UiPort> = {}) {
  const state = new AppState();
  const promptDriveName = vi.fn(async (asked: string) => asked);
  const commands = new Commands(state, stubUi({ promptDriveName, ...overrides }), document);
  const bytes = new TextEncoder().encode(content);
  await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { state, commands, tab, promptDriveName, uploads: drive.uploads as Uploaded[] };
}

const uploading = () => vi.waitFor(() => expect(drive.waiting).toHaveLength(1));
const finishUpload = (): void => drive.waiting.shift()!();

beforeAll(async () => {
  await initCsvEngine();
});

/** The files downloaded to the device, which a Drive file's save must not be. */
let downloads: string[];

beforeEach(() => {
  localStorage.clear();
  downloads = [];
  URL.createObjectURL = () => 'blob:download';
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
  drive.uploads.length = 0;
  drive.waiting.length = 0;
  drive.failure = null;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a file that is on Google Drive or on this device', () => {
  const crlf = {
    chooseSaveOptions: vi.fn(async () => ({ ...KEEP_SAVE_OPTIONS, lineEnding: 'crlf' as const })),
  };

  it('is the one on this device once a file was picked there', async () => {
    const { commands, tab, uploads } = await open('a.md', '# a\n', crlf);
    tab.drive = { fileId: 'd1', name: 'a.md' };
    const picked = new Disk('b.md');
    withSaveDialog(picked);
    await commands.run('file.saveOptions');
    expect([picked.text, tab.name, tab.drive]).toEqual(['# a\r\n', 'b.md', null]);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect([picked.writes, uploads]).toEqual([2, []]);
  });

  it('is the one on Google Drive once it was saved there, and the one on this device is left', async () => {
    const { state, commands, tab } = await open('a.csv', 'a,b\n', crlf);
    const local = new Disk('a.csv', tab.doc.kind === 'csv' ? tab.doc.bytes : undefined);
    tab.handle = local.handle;
    const saving = commands.run('drive.saveAs');
    await uploading();
    finishUpload();
    await saving;
    state.editCell(tab, 0, 0, 'for Drive');
    await commands.run('file.saveOptions');
    expect([local.text, local.writes]).toEqual(['a,b\n', 0]);
    expect(downloads).toEqual(['a.csv']);
    expect([tab.handle, tab.doc.isDirty]).toEqual([null, true]);
  });
});

describe('saving to Google Drive', () => {
  it('makes one new file, and asks for its name once, when pressed again during the upload', async () => {
    const { commands, tab, promptDriveName, uploads } = await open();
    const saves = [commands.run('drive.saveAs'), commands.run('drive.saveAs')];
    await uploading();
    finishUpload();
    await Promise.all(saves);
    expect(uploads).toHaveLength(1);
    expect(promptDriveName).toHaveBeenCalledTimes(1);
    expect(tab.drive).toEqual({ fileId: 'new-1', name: 'a.csv' });
  });

  it('keeps what is typed during the upload as unsaved, and the next save writes it to the same file', async () => {
    const { state, commands, tab, uploads } = await open();
    tab.drive = { fileId: 'd1', name: 'a.csv' };
    state.editCell(tab, 0, 0, 'first');
    const saving = commands.save(tab, KEEP_SAVE_OPTIONS);
    await uploading();
    state.editCell(tab, 0, 1, 'second');
    finishUpload();
    expect(await saving).toBe(false);
    expect(tab.doc.isDirty).toBe(true);
    const again = commands.save(tab, KEEP_SAVE_OPTIONS);
    await uploading();
    finishUpload();
    expect(await again).toBe(true);
    expect(tab.doc.isDirty).toBe(false);
    expect(uploads.map(({ bytes, fileId }) => [text(bytes), fileId])).toEqual([
      ['first,b\n', 'd1'],
      ['first,second\n', 'd1'],
    ]);
  });

  it('saves to the same file when the tab is closed with Save and Close, then closes it', async () => {
    const { state, commands, tab, uploads } = await open('a.csv', 'a,b\n', {
      confirmUnsaved: async () => 'save',
    });
    tab.drive = { fileId: 'd1', name: 'a.csv' };
    state.editCell(tab, 0, 0, 'new');
    const closing = commands.closeTab(tab);
    await uploading();
    expect(state.tabs).toEqual([tab]);
    finishUpload();
    await closing;
    expect(uploads.map(({ bytes, fileId }) => [text(bytes), fileId])).toEqual([['new,b\n', 'd1']]);
    expect(downloads).toEqual([]);
    expect(state.tabs).toEqual([]);
  });

  it('keeps the tab open when the file could not be saved while closing', async () => {
    const { state, commands, tab } = await open('a.csv', 'a,b\n', { confirmUnsaved: async () => 'save' });
    tab.drive = { fileId: 'd1', name: 'a.csv' };
    state.editCell(tab, 0, 0, 'new');
    drive.failure = new Error('offline');
    await commands.closeTab(tab);
    expect(state.tabs).toEqual([tab]);
    expect(tab.doc.isDirty).toBe(true);
    expect(downloads).toEqual([]);
  });

  it('saves to the same file before a JSON text is edited as a table', async () => {
    const { state, commands, tab, uploads } = await open('a.json', '[{"a":1}]\n', {
      confirm: async () => true,
    });
    tab.drive = { fileId: 'd1', name: 'a.json' };
    state.editCell(tab, 0, 0, '[{"a":2}]\n');
    const editing = commands.run('source.editAsTable');
    await uploading();
    finishUpload();
    await editing;
    expect(uploads.map(({ bytes, fileId }) => [text(bytes), fileId])).toEqual([['[{"a":2}]\n', 'd1']]);
    expect(downloads).toEqual([]);
    expect(tab.doc.isDirty).toBe(false);
  });

  it('leaves a CSV file as it is once its tab has become an RSF spreadsheet', async () => {
    const { commands, tab, promptDriveName, uploads } = await open();
    tab.drive = { fileId: 'd1', name: 'a.csv' };
    await commands.ensureRsf(tab, 'comment');
    expect([tab.name, tab.drive, tab.doc.isDirty]).toEqual(['a.rsf', null, true]);
    const saving = commands.run('drive.save');
    await uploading();
    finishUpload();
    await saving;
    expect(promptDriveName).toHaveBeenCalledExactlyOnceWith('a.rsf');
    expect(uploads.map(({ name, fileId }) => [name, fileId])).toEqual([['a.rsf', undefined]]);
    expect([tab.drive, tab.doc.isDirty]).toEqual([{ fileId: 'new-1', name: 'a.rsf' }, false]);
  });

  it('leaves a CSV file as it is when its tab becomes an RSF spreadsheet during the upload', async () => {
    const { state, commands, tab, uploads } = await open();
    tab.drive = { fileId: 'd1', name: 'a.csv' };
    state.editCell(tab, 0, 0, 'first');
    const saving = commands.save(tab, KEEP_SAVE_OPTIONS);
    await uploading();
    const converting = commands.commitCellEdit(tab, 0, 1, '=1+1');
    finishUpload();
    expect([await saving, await converting]).toEqual([true, true]);
    expect([tab.name, tab.drive, tab.doc.getValue(0, 0)]).toEqual(['a.rsf', null, 'first']);
    expect(uploads.map(({ name }) => name)).toEqual(['a.csv']);
  });

  it('makes a new .rsf file of a text file with a second worksheet, and leaves the text file', async () => {
    const promptDriveName = vi.fn<UiPort['promptDriveName']>();
    const { state, commands, tab, uploads } = await open('a.md', '# a\n', { promptDriveName });
    tab.drive = { fileId: 'd1', name: 'a.md' };
    const { textFile } = tab;
    state.addSheet(tab, 'Second');

    promptDriveName.mockResolvedValueOnce(null);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect([tab.name, tab.drive, tab.textFile]).toEqual(['a.md', { fileId: 'd1', name: 'a.md' }, textFile]);
    expect([uploads, tab.doc.isDirty]).toEqual([[], true]);

    promptDriveName.mockResolvedValueOnce('a.rsf');
    const saving = commands.save(tab, KEEP_SAVE_OPTIONS);
    await uploading();
    finishUpload();
    expect(await saving).toBe(true);
    expect(promptDriveName.mock.calls).toEqual([['a.rsf'], ['a.rsf']]);
    expect(uploads.map(({ name, fileId }) => [name, fileId])).toEqual([['a.rsf', undefined]]);
    expect([tab.name, tab.drive, tab.textFile]).toEqual(['a.rsf', { fileId: 'new-1', name: 'a.rsf' }, null]);
    expect(tab.doc.isDirty).toBe(false);
  });
});
