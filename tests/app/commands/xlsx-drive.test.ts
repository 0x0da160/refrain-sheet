// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** An `.xlsx` file opened from Google Drive (hosted build): what a save puts back there. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Uploaded {
  name: string;
  bytes: Uint8Array;
  mimeType: string;
  fileId?: string;
}
const drive = vi.hoisted(() => ({
  name: '',
  files: new Map<string, Uint8Array>(),
  uploads: [] as unknown[],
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
  getMetadata: async (id: string) => ({ id, name: drive.name }),
  downloadFile: async (fileId: string) => drive.files.get(fileId)!,
  uploadFile: async (file: Uploaded) => {
    drive.uploads.push(file);
    return { id: file.fileId ?? 'new', name: file.name };
  },
}));

import { Commands } from '../../../src/app/commands';
import { recordRecentDriveFile } from '../../../src/app/recent-drive-files';
import { MemoryRecentFilesStore, setRecentFilesStore } from '../../../src/app/recent-files';
import { AppState, type Tab } from '../../../src/app/state';
import type { UiPort } from '../../../src/app/ports/ui-port';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { readEncryptedXlsx } from '../../../src/core/interchange/xlsx/encrypted/file';
import { stubUi } from '../../support/stub-ui';
import { agileFile } from '../../support/encrypted-xlsx';
import { partsOf } from '../../support/xlsx-edits';
import { rowsXml, xlsxFile } from '../../support/xlsx-files';

const XML = rowsXml([['<c><v>1</v></c>']]);

/** A change the file is not given. */
const addFolder = (state: AppState, tab: Tab): unknown => state.folders.createEmptyFolder(tab, 'F');

async function openFromDrive(name: string, overrides: Partial<UiPort> = {}) {
  const state = new AppState();
  const ui = stubUi({ chooseRecentFile: vi.fn(async (entries) => entries[0].id), ...overrides });
  const commands = new Commands(state, ui, document);
  drive.name = name;
  recordRecentDriveFile('d1', name, 5);
  await commands.run('file.openRecent');
  if (state.activeTab) {
    state.setReadOnly(state.activeTab, false);
  }
  return { state, commands, uploads: drive.uploads as Uploaded[] };
}

beforeEach(async () => {
  localStorage.clear();
  setRecentFilesStore(new MemoryRecentFilesStore());
  drive.uploads.length = 0;
  drive.files.set('d1', await xlsxFile({ sheets: [{ name: 'S', xml: XML }] }));
});
afterEach(() => vi.restoreAllMocks());

describe('an .xlsx file from Google Drive', () => {
  it('is written over with its changed cells, again and again', async () => {
    const { state, commands, uploads } = await openFromDrive('book.xlsx');
    const tab = state.activeTab!;
    expect(tab.drive).toEqual({ fileId: 'd1', name: 'book.xlsx' });
    for (const input of ['4', '5']) {
      state.editCell(tab, 0, 0, input);
      expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
      const { bytes, ...sent } = uploads[uploads.length - 1];
      expect(sent).toMatchObject({
        name: 'book.xlsx',
        fileId: 'd1',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      expect(partsOf(bytes)['xl/worksheets/sheet1.xml']).toContain(`<v>${input}</v>`);
      expect(tab.doc.isDirty).toBe(false);
    }
  });

  it('keeps its password', async () => {
    drive.files.set('d1', agileFile(drive.files.get('d1')!, 'pass'));
    const { state, commands, uploads } = await openFromDrive('book.xlsx', {
      promptFilePassword: vi.fn(async () => 'pass'),
    });
    state.editCell(state.activeTab!, 0, 0, '4');
    expect(await commands.save(state.activeTab!, KEEP_SAVE_OPTIONS)).toBe(true);
    const file = readEncryptedXlsx(uploads[0].bytes);
    const opened = file?.ok ? await file.open('pass') : null;
    expect(opened?.ok && partsOf(opened.bytes)['xl/worksheets/sheet1.xml']).toContain('<v>4</v>');
  });

  it('becomes a new Drive file when the changes go into an .rsf file', async () => {
    const promptDriveName = vi.fn<UiPort['promptDriveName']>(async (name) => name);
    const { state, commands, uploads } = await openFromDrive('book.xlsx', {
      chooseXlsxSave: vi.fn(async () => 'rsf' as const),
      promptDriveName,
    });
    const tab = state.activeTab!;
    addFolder(state, tab);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(true);
    expect(promptDriveName).toHaveBeenCalledWith('book.rsf');
    expect(uploads.map(({ name, fileId }) => [name, fileId])).toEqual([['book.rsf', undefined]]);
    expect([tab.name, tab.drive, tab.xlsx]).toEqual(['book.rsf', { fileId: 'new', name: 'book.rsf' }, null]);
  });

  it("stays the tab's file when the .rsf file is not saved", async () => {
    const { state, commands } = await openFromDrive('book.xlsx', {
      chooseXlsxSave: vi.fn(async () => 'rsf' as const),
    });
    const tab = state.activeTab!;
    addFolder(state, tab);
    expect(await commands.save(tab, KEEP_SAVE_OPTIONS)).toBe(false);
    expect([tab.name, tab.drive?.fileId, tab.doc.isDirty]).toEqual(['book.xlsx', 'd1', true]);
  });

  it('is not written over by a new document made from it, or by the tab from before', async () => {
    drive.files.set(
      'd1',
      await xlsxFile({
        sheets: [{ name: 'S', xml: XML }],
        parts: { '_xmlsignatures/sig1.xml': '<Signature/>' },
      }),
    );
    const { state, commands } = await openFromDrive('book.xlsx');
    expect([state.activeTab?.name, state.activeTab?.drive]).toEqual(['book.rsf', null]);

    state.activeTab!.name = 'book.xlsx';
    drive.files.set('d1', new TextEncoder().encode('not a workbook'));
    await commands.run('file.openRecent');
    expect(state.tabs).toHaveLength(1);
    expect(state.activeTab?.drive).toBeNull();
  });
});
