// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * What Details says of the last save, for every way one can end: when, and
 * whether the file was written, a download was started or nothing was written.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { DriveAuthCancelled, getAccessToken } from '../../../src/app/drive/auth';
import { DriveApiError, uploadFile } from '../../../src/app/drive/client';
import { setLocale, t } from '../../../src/app/i18n';
import type { AfterFailedSave } from '../../../src/app/ports/ui-port';
import { AppState } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { fileDetails } from '../../../src/ui/status-bar/details';
import { Disk, refusal, takeDownloads, withSaveDialog } from '../../support/disk';
import { stubUi } from '../../support/stub-ui';

vi.mock('../../../src/app/drive/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/app/drive/config')>()),
  driveConfigured: () => true,
}));
vi.mock('../../../src/app/drive/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/app/drive/auth')>()),
  getAccessToken: vi.fn(),
}));
vi.mock('../../../src/app/drive/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/app/drive/client')>()),
  uploadFile: vi.fn(),
}));

const NAME = 'a.csv';
const CONTENT = new TextEncoder().encode('id,name\n1,Ann\n');

/** Opens a.csv, from `file` on a disk when there is one, and changes a cell. */
async function edited(file: Disk | null, overrides: Partial<UiPort> = {}) {
  const state = new AppState();
  const commands = new Commands(state, stubUi(overrides), document);
  const handle = file?.handle ?? null;
  const stamp = { lastModified: 0, size: CONTENT.length };
  await commands.openFiles([{ name: NAME, bytes: CONTENT, handle, size: CONTENT.length, stamp }]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  state.editCell(tab, 1, 1, 'Bo');
  /** The value Details shows for `label`, with every space a plain one. */
  const value = (label: string): string | undefined =>
    fileDetails(state, tab, null)
      .flatMap(({ rows }) => rows)
      .find(([name]) => name === t(label))?.[1]
      .replace(/\s/g, ' ');
  return { state, commands, tab, value, lastSave: () => value('status.detail.lastSave') };
}

/** Answers a save that fails with `answers` in turn. */
function answering(...answers: AfterFailedSave[]): Partial<UiPort> {
  return { chooseAfterFailedSave: vi.fn(async () => answers.shift() ?? 'keep') };
}

const noSpace = (): Error => refusal('QuotaExceededError');

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  localStorage.clear();
  setLocale('en');
  takeDownloads();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 31, 10, 24) });
  vi.mocked(getAccessToken).mockResolvedValue('token');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the last save, in Details', () => {
  it('is not there before the file is saved', async () => {
    const { lastSave } = await edited(new Disk(NAME, CONTENT));
    expect(lastSave()).toBeUndefined();
  });

  it('is when the file was written, and stays that when the file is edited again', async () => {
    const { state, commands, tab, lastSave } = await edited(new Disk(NAME, CONTENT));
    await commands.run('file.save');
    vi.setSystemTime(new Date(2026, 11, 31, 11, 5));
    state.editCell(tab, 1, 1, 'Cy');
    expect(lastSave()).toBe('Saved at 10:24 AM');
    setLocale('ja');
    expect(lastSave()).toBe('10:24 に保存');
  });

  it('has the date once the day is over', async () => {
    const { commands, lastSave } = await edited(new Disk(NAME, CONTENT));
    await commands.run('file.save');
    vi.setSystemTime(new Date(2027, 0, 1, 9, 0));
    expect(lastSave()).toBe('Saved at 10:24 AM on Dec 31, 2026');
    setLocale('ja');
    expect(lastSave()).toBe('2026/12/31 10:24 に保存');
  });

  it('is a download that was started, for a file there is no way to write', async () => {
    const { commands, value, lastSave } = await edited(null);
    expect(value('status.detail.location')).toBe(t('status.location.opened'));
    await commands.run('file.save');
    expect(lastSave()).toBe('Download started at 10:24 AM (save not confirmed)');
    setLocale('ja');
    expect(lastSave()).toBe('10:24 にダウンロードを開始（保存は未確認）');
  });

  it('is a download that left the file as it was, when that could not be written', async () => {
    const file = new Disk(NAME, CONTENT);
    file.errors = [noSpace()];
    const { commands, lastSave } = await edited(file, answering('download'));
    await commands.run('file.save');
    expect(lastSave()).toBe('Download started at 10:24 AM (the original file was not overwritten)');
    setLocale('ja');
    expect(lastSave()).toBe('10:24 にダウンロードを開始（元のファイルは上書きしていません）');
  });

  it('is why the file could not be written, until a save of it ends another way', async () => {
    const file = new Disk(NAME, CONTENT);
    file.errors = [noSpace(), refusal('InvalidStateError', 'Broken.')];
    const { commands, tab, lastSave } = await edited(file, answering('keep', 'keep'));
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(lastSave()).toBe('Could not save at 10:24 AM. There is not enough free space.');
    setLocale('ja');
    expect(lastSave()).toBe('10:24 に保存できませんでした。空き容量が足りません。');

    vi.setSystemTime(new Date(2026, 11, 31, 10, 30));
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(lastSave()).toBe('10:30 に保存できませんでした。ブラウザが理由を示しませんでした。詳細: Broken.');

    vi.setSystemTime(new Date(2026, 11, 31, 10, 31));
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(lastSave()).toBe('10:31 に保存');
  });

  it('is what the answer to a failure came to', async () => {
    const file = new Disk(NAME, CONTENT);
    file.errors = [noSpace()];
    const { commands, lastSave } = await edited(file, answering('retry'));
    await commands.run('file.save');
    expect(lastSave()).toBe('Saved at 10:24 AM');
  });

  it('is not changed by a Save dialog that was cancelled', async () => {
    const { commands, state, lastSave } = await edited(null);
    withSaveDialog(refusal('AbortError'), new Disk('new.csv'));
    await commands.run('file.newCsv');
    const tab = state.activeTab!;
    state.editCell(tab, 0, 0, 'x');
    await commands.run('file.save');
    expect(tab.lastSave ?? null).toBeNull();
    expect(lastSave()).toBeUndefined();
  });

  it('is gone when the tab becomes a spreadsheet that is in no file yet', async () => {
    const { commands, tab, value, lastSave } = await edited(new Disk(NAME, CONTENT));
    await commands.run('file.save');
    await commands.ensureRsf(tab, 'formula');
    expect([value('status.detail.location'), lastSave()]).toEqual([t('status.location.none'), undefined]);
  });
});

describe('the last save to Google Drive, in Details', () => {
  async function editedOnDrive() {
    const opened = await edited(null);
    opened.tab.drive = { fileId: 'd1', name: NAME };
    return opened;
  }

  it('is when the file was written', async () => {
    vi.mocked(uploadFile).mockResolvedValue({ id: 'd1', name: NAME } as never);
    const { commands, value, lastSave } = await editedOnDrive();
    await commands.run('drive.save');
    expect([value('status.detail.location'), lastSave()]).toEqual(['Google Drive', 'Saved at 10:24 AM']);
  });

  it('is why it could not be, in the words of the notification', async () => {
    vi.mocked(uploadFile).mockRejectedValue(new DriveApiError(500, 'Broken.'));
    const { commands, lastSave } = await editedOnDrive();
    await commands.run('drive.save');
    const why = t('notify.drive.apiFailed', { status: '500' });
    expect(lastSave()).toBe(`Could not save at 10:24 AM. ${why}`);
  });

  it('is not changed when signing in was cancelled', async () => {
    vi.mocked(getAccessToken).mockRejectedValue(new DriveAuthCancelled());
    const { commands, lastSave } = await editedOnDrive();
    await commands.run('drive.save');
    expect(lastSave()).toBeUndefined();
  });
});
