// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Encrypting an open .rsf file from File > This File > Encrypt with Password…:
 * the new password is asked for, and the file is written encrypted under it,
 * with the tab keeping those keys. A cancelled prompt, a refused password, or a
 * write that fails leaves the file and the tab as they were. A file that is
 * already encrypted, and a CSV tab, are not offered the command.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../../src/app/state';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setLocale, t } from '../../../src/app/i18n';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { RsfDocument } from '../../../src/core/rsf/document';
import { openEncryptedRsf } from '../../../src/core/rsf/encrypted-file';
import { defaultRsfEncryptionDeps, isRsfEncryptedContainer } from '../../../src/core/rsf/encryption';
import {
  PASSWORD,
  MARKER,
  spyUi,
  plainBook,
  encryptedBook,
  openedFile,
  fileHandle,
  contains,
} from '../../support/encrypted-book';

/** A file handle whose writes always fail, as a full disk or a locked file would. */
function failingHandle(current: { bytes: Uint8Array }): FileSystemFileHandle {
  return {
    getFile: async () => new File([current.bytes.slice()], 'book.rsf', { lastModified: 1 }),
    createWritable: async () => {
      throw new Error('disk full');
    },
  } as unknown as FileSystemFileHandle;
}

function setup(ui: UiPort) {
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  return { state, commands };
}

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  globalThis.localStorage?.clear();
  setLocale('en');
});

// Each run of the password step does one Argon2id run at the default cost, so these tests allow more time.
const SLOW = 60_000;

describe('encrypting an open .rsf file', () => {
  it(
    'writes the file encrypted under the new password, and the tab keeps those keys',
    async () => {
      const written: Uint8Array[] = [];
      const current = { bytes: plainBook() };
      const promptNewRsfPassword = vi.fn(async () => PASSWORD);
      const ui = spyUi({ promptNewRsfPassword });
      const { state, commands } = setup(ui);
      await commands.openFiles([openedFile('book.rsf', current.bytes, fileHandle(current, written))]);
      await commands.run('file.encrypt');
      expect(promptNewRsfPassword).toHaveBeenCalledWith('book.rsf');
      expect(written).toHaveLength(1);
      const saved = written[0];
      expect(isRsfEncryptedContainer(saved)).toBe(true);
      expect(contains(saved, MARKER)).toBe(false);
      expect(state.activeTab!.encryption).toBeTruthy();
      const reopened = await openEncryptedRsf(saved, PASSWORD, defaultRsfEncryptionDeps());
      expect(reopened.ok).toBe(true);
      if (reopened.ok) {
        const result = RsfDocument.fromBytes(reopened.plain, 'book.rsf');
        expect(result.ok && result.doc.sheets[0].getValue(0, 0)).toBe(MARKER);
      }
    },
    SLOW,
  );

  it('writes nothing and leaves the tab plain when the password prompt is cancelled', async () => {
    const written: Uint8Array[] = [];
    const current = { bytes: plainBook() };
    const original = current.bytes;
    const ui = spyUi({ promptNewRsfPassword: vi.fn(async () => null) });
    const { state, commands } = setup(ui);
    await commands.openFiles([openedFile('book.rsf', current.bytes, fileHandle(current, written))]);
    await commands.run('file.encrypt');
    expect(written).toHaveLength(0);
    expect(current.bytes).toBe(original);
    expect(state.activeTab!.encryption ?? null).toBeNull();
  });

  it('reports a password the core refuses, and writes nothing', async () => {
    const written: Uint8Array[] = [];
    const current = { bytes: plainBook() };
    const ui = spyUi({ promptNewRsfPassword: vi.fn(async () => 'too short') });
    const { state, commands } = setup(ui);
    await commands.openFiles([openedFile('book.rsf', current.bytes, fileHandle(current, written))]);
    await commands.run('file.encrypt');
    expect(written).toHaveLength(0);
    expect(ui.notify).toHaveBeenCalledWith(t('notify.rsfEncryptFailed', { name: 'book.rsf' }), 'error');
    expect(state.activeTab!.encryption ?? null).toBeNull();
  });

  it(
    'downloads the encrypted copy when the file cannot be written and that is chosen, and the tab still has the encryption to save',
    async () => {
      const current = { bytes: plainBook() };
      const original = current.bytes;
      const blobs: Blob[] = [];
      const createUrl = vi.spyOn(URL, 'createObjectURL').mockImplementation((blob: Blob | MediaSource) => {
        blobs.push(blob as Blob);
        return 'blob:encrypted-copy';
      });
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      const ui = spyUi({
        promptNewRsfPassword: vi.fn(async () => PASSWORD),
        chooseAfterFailedSave: vi.fn(async () => 'download' as const),
      });
      const { state, commands } = setup(ui);
      await commands.openFiles([openedFile('book.rsf', current.bytes, failingHandle(current))]);
      try {
        await commands.run('file.encrypt');
      } finally {
        createUrl.mockRestore();
        click.mockRestore();
      }
      expect(vi.mocked(ui.notify).mock.calls.filter(([text]) => text.includes('book.rsf'))).toEqual([
        [t('notify.savedDownloadInstead', { name: 'book.rsf' }), 'info'],
      ]);
      expect(current.bytes).toBe(original);
      expect(state.activeTab!.encryption).toBeTruthy();
      expect(state.activeTab!.doc.isDirty).toBe(true);
      expect(blobs).toHaveLength(1);
      const downloaded = await new Promise<Uint8Array>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
        reader.readAsArrayBuffer(blobs[0]);
      });
      expect(isRsfEncryptedContainer(downloaded)).toBe(true);
      expect(contains(downloaded, MARKER)).toBe(false);
    },
    SLOW,
  );

  it(
    'leaves the file and the tab plain when the file cannot be written and nothing else is chosen',
    async () => {
      const current = { bytes: plainBook() };
      const original = current.bytes;
      const ui = spyUi({ promptNewRsfPassword: vi.fn(async () => PASSWORD) });
      const { state, commands } = setup(ui);
      await commands.openFiles([openedFile('book.rsf', current.bytes, failingHandle(current))]);
      await commands.run('file.encrypt');
      expect(ui.chooseAfterFailedSave).toHaveBeenCalledOnce();
      expect(current.bytes).toBe(original);
      expect(state.activeTab!.encryption ?? null).toBeNull();
    },
    SLOW,
  );

  it(
    'leaves the file and the tab plain when the file changed on disk and the overwrite is cancelled',
    async () => {
      const written: Uint8Array[] = [];
      const current = { bytes: plainBook() };
      const original = current.bytes;
      const confirmChangedOnDisk = vi.fn(async () => 'cancel' as const);
      const ui = spyUi({ promptNewRsfPassword: vi.fn(async () => PASSWORD), confirmChangedOnDisk });
      const { state, commands } = setup(ui);
      // A stamp that no longer matches the file on disk: the file changed after it was opened.
      const file = {
        ...openedFile('book.rsf', current.bytes, fileHandle(current, written)),
        stamp: { lastModified: 0, size: 0 },
      };
      await commands.openFiles([file]);
      await commands.run('file.encrypt');
      expect(confirmChangedOnDisk).toHaveBeenCalledWith('book.rsf');
      expect(written).toHaveLength(0);
      expect(current.bytes).toBe(original);
      expect(state.activeTab!.encryption ?? null).toBeNull();
    },
    SLOW,
  );

  it('is not offered again for a file that is already encrypted', async () => {
    const written: Uint8Array[] = [];
    const current = { bytes: await encryptedBook() };
    const promptNewRsfPassword = vi.fn(async () => PASSWORD);
    const ui = spyUi({ promptFilePassword: vi.fn(async () => PASSWORD), promptNewRsfPassword });
    const { commands } = setup(ui);
    await commands.openFiles([openedFile('book.rsf', current.bytes, fileHandle(current, written))]);
    expect(commands.isEnabled('file.encrypt')).toBe(false);
    await commands.run('file.encrypt');
    expect(promptNewRsfPassword).not.toHaveBeenCalled();
    expect(written).toHaveLength(0);
  });

  it.each([
    ['data.csv', 'a,b\n1,2\n'],
    ['notes.md', '# Notes\n'],
    ['notes.txt', 'Notes\n'],
    ['data.json', '{"a": 1}\n'],
    ['data.yaml', 'a: 1\n'],
  ])('is not offered for %s, and says it is for spreadsheets', async (name, text) => {
    const written: Uint8Array[] = [];
    const current = { bytes: new TextEncoder().encode(text) };
    const promptNewRsfPassword = vi.fn(async () => PASSWORD);
    const ui = spyUi({ promptNewRsfPassword });
    const { state, commands } = setup(ui);
    await commands.openFiles([openedFile(name, current.bytes, fileHandle(current, written))]);
    expect(state.activeTab!.name).toBe(name);
    expect(commands.isEnabled('file.encrypt')).toBe(false);
    expect(commands.disabledReason('file.encrypt')).toBe(t('menu.file.encryptTooltip'));
    await commands.run('file.encrypt');
    expect(promptNewRsfPassword).not.toHaveBeenCalled();
    expect(written).toHaveLength(0);
    expect(state.activeTab!.name).toBe(name);
    expect(state.activeTab!.encryption ?? null).toBeNull();
  });

  it('is offered for a new spreadsheet', () => {
    const { commands } = setup(spyUi());
    commands.newDocument();
    expect(commands.isEnabled('file.encrypt')).toBe(true);
  });
});
