// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Saving to Google Drive while an upload is under way: one file, and nothing typed meanwhile is lost. */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

interface Uploaded {
  name: string;
  bytes: Uint8Array;
  fileId?: string;
}
const drive = vi.hoisted(() => ({ uploads: [] as unknown[], waiting: [] as Array<() => void> }));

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
    drive.uploads.push(file);
    await new Promise<void>((resolve) => drive.waiting.push(resolve));
    return { id: file.fileId ?? `new-${drive.uploads.length}`, name: file.name };
  },
}));

import { Commands } from '../../../src/app/commands';
import { AppState } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { stubUi } from '../../support/stub-ui';

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

async function open() {
  const state = new AppState();
  const promptDriveName = vi.fn(async (name: string) => name);
  const commands = new Commands(state, stubUi({ promptDriveName }), document);
  const bytes = new TextEncoder().encode('a,b\n');
  await commands.openFiles([{ name: 'a.csv', bytes, handle: null, size: bytes.length }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  return { state, commands, tab, promptDriveName, uploads: drive.uploads as Uploaded[] };
}

const uploading = () => vi.waitFor(() => expect(drive.waiting).toHaveLength(1));
const finishUpload = (): void => drive.waiting.shift()!();

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  localStorage.clear();
  drive.uploads.length = 0;
  drive.waiting.length = 0;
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
});
