// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Opening and comparing what is in a `.zip` or `.gz` file, through `Commands` as the menus and a drop do. */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setMinimalEditionForTests } from '../../../src/app/edition';
import type { OpenedFile } from '../../../src/app/file-access';
import { setLocale, t } from '../../../src/app/i18n';
import { listRecentFiles, MemoryRecentFilesStore, setRecentFilesStore } from '../../../src/app/recent-files';
import { MIN_MAX_FILE_SIZE, setMaxFileSize } from '../../../src/app/settings';
import { AppState } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { Disk } from '../../support/disk';
import { gzipOf, lockedZipOf, zipOf } from '../../support/packed-files';
import { stubUi } from '../../support/stub-ui';

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  globalThis.localStorage.clear();
  setRecentFilesStore(new MemoryRecentFilesStore());
  setLocale('en');
});

afterEach(() => {
  setMinimalEditionForTests(false);
});

const picked = (name: string, bytes: Uint8Array): OpenedFile => ({
  name,
  bytes,
  handle: null,
  size: bytes.length,
});

function setup(overrides: Partial<UiPort> = {}) {
  const state = new AppState();
  const ui = stubUi(overrides);
  const notices = (): string[] => vi.mocked(ui.notify).mock.calls.map(([said]) => said);
  return { state, ui, commands: new Commands(state, ui, document), notices };
}

/** A UI that picks the files at these places of every list. */
const picking = (...places: number[]): Partial<UiPort> => ({ choosePackedFiles: vi.fn(async () => places) });

describe('opening a packed file', () => {
  it('opens its only table right away, as a file that is nowhere yet', async () => {
    const { state, ui, commands, notices } = setup();
    const zip = await zipOf({ 'data/orders.csv': 'id,name\r\n001,a\r\n', 'data/readme.pdf': 'x' });
    await commands.openFiles([picked('orders.zip', zip)]);
    expect(ui.choosePackedFiles).not.toHaveBeenCalled();
    const [tab] = state.tabs;
    expect([tab.name, tab.handle, tab.doc.isDirty]).toEqual(['orders.csv', null, false]);
    expect(tab.doc.getValue(1, 0)).toBe('001');
    expect(notices()).toEqual([t('notify.packedOpened', { name: 'orders.zip' })]);
  });

  it('opens the files picked of several', async () => {
    const { state, ui, commands } = setup(picking(0, 2));
    const zip = await zipOf({ 'a.csv': '1', 'b.csv': '2', 'sub/c.tsv': '3', 'd.exe': 'x' });
    await commands.openFiles([picked('x.zip', zip)]);
    expect(vi.mocked(ui.choosePackedFiles).mock.calls[0]).toMatchObject([
      'x.zip',
      [
        { folder: '', name: 'a.csv', size: 1 },
        { folder: '', name: 'b.csv', size: 1 },
        { folder: 'sub', name: 'c.tsv', size: 1 },
      ],
      'open',
    ]);
    expect(state.tabs.map(({ name }) => name)).toEqual(['a.csv', 'c.tsv']);
  });

  it('opens nothing and remembers nothing when the pick is cancelled', async () => {
    const { state, commands, notices } = setup();
    const disk = new Disk('x.zip', await zipOf({ 'a.csv': '1', 'b.csv': '2' }));
    const file = { ...picked('x.zip', disk.bytes), handle: disk.handle as unknown as FileSystemFileHandle };
    await commands.openFiles([file]);
    expect([state.tabs.length, notices(), await listRecentFiles()]).toEqual([0, [], []]);
  });

  it('opens the file in a .gz file whatever it is called', async () => {
    const { state, commands } = setup({ chooseFileType: vi.fn(async () => 'csv' as const) });
    await commands.openFiles([picked('log.csv.gz', gzipOf('a,b')), picked('export.gz', gzipOf('c,d'))]);
    expect(state.tabs.map(({ name }) => name)).toEqual(['log.csv', 'export']);
  });

  it('goes to the tab of a file that is open already, without a word about saving', async () => {
    const { state, commands, notices } = setup();
    const zip = picked('x.zip', await zipOf({ 'a.csv': '1,2' }));
    await commands.openFiles([zip, zip]);
    expect(state.tabs).toHaveLength(1);
    expect(notices()).toEqual([
      t('notify.packedOpened', { name: 'x.zip' }),
      t('notify.sameFile', { name: 'a.csv' }),
    ]);
  });

  it('says why nothing opens', async () => {
    const { state, commands, notices } = setup();
    await commands.openFiles([
      picked('locked.zip', await lockedZipOf({ 'a.csv': '1' })),
      picked('pictures.zip', await zipOf({ 'a.png': 'x', 'b.png': 'y' })),
      picked('broken.zip', new TextEncoder().encode('PK')),
    ]);
    expect(state.tabs).toHaveLength(0);
    expect(notices()).toEqual([
      t('notify.packedLocked', { name: 'locked.zip' }),
      t('notify.packedEmpty', { name: 'pictures.zip' }),
      t('notify.packedDamaged', { name: 'broken.zip' }),
    ]);
  });

  it('holds what is in it to the size limit', async () => {
    setMaxFileSize(MIN_MAX_FILE_SIZE);
    const { state, ui, commands } = setup();
    const zip = await zipOf({ 'large.csv': new Uint8Array(MIN_MAX_FILE_SIZE + 1).fill(0x31) });
    expect(zip.length).toBeLessThan(MIN_MAX_FILE_SIZE);
    await commands.openFiles([picked('x.zip', zip)]);
    expect(state.tabs).toHaveLength(0);
    expect(ui.showMessage).toHaveBeenCalledWith(
      t('dialog.tooLarge.title'),
      expect.stringContaining('large.csv'),
    );
  });

  it('leaves the CSV-only edition as it is', async () => {
    setMinimalEditionForTests(true);
    const { state, commands } = setup();
    await commands.openFiles([picked('x.zip', await zipOf({ 'a.csv': '1' }))]);
    expect(state.tabs.map(({ name }) => name)).toEqual(['x.zip']);
  });
});

it('compares the files in two packed files', async () => {
  const { state, ui, commands } = setup(picking(1));
  const before = await zipOf({ 'orders.csv': 'id,n\r\n1,2\r\n' });
  const after = await zipOf({ 'notes.csv': 'x', 'orders-2.csv': 'id,n\r\n1,3\r\n' });
  vi.mocked(ui.chooseFilesToCompare).mockResolvedValue({
    left: { file: picked('before.zip', before) },
    right: { file: picked('after.zip', after) },
  });
  await commands.run('data.compareDiff');
  expect(vi.mocked(ui.choosePackedFiles).mock.calls.map(([name, , purpose]) => [name, purpose])).toEqual([
    ['after.zip', 'compare'],
  ]);
  const [comparison] = state.comparisons.list;
  expect([comparison.left.loaded?.file.name, comparison.right.loaded?.file.name]).toEqual([
    'orders.csv',
    'orders-2.csv',
  ]);
});
