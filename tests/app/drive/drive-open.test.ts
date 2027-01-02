// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Which tab a Google Drive file belongs to: the one that shows it, and no other. A save of that tab overwrites it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/app/drive/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/app/drive/config')>()),
  driveConfigured: () => true,
}));
vi.mock('../../../src/app/drive/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../src/app/drive/auth')>()),
  getAccessToken: async () => 'token',
}));

import { Commands } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import type { GridActionsPort } from '../../../src/app/ports/grid-actions-port';
import type { UiPort } from '../../../src/app/ports/ui-port';
import { recordRecentDriveFile } from '../../../src/app/recent-drive-files';
import { AppState, type Tab } from '../../../src/app/state';
import { KEEP_SAVE_OPTIONS } from '../../../src/core/csv/serializer';
import { FakeDrive } from '../../support/fake-drive';
import { utf8 } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

let drive: FakeDrive;
beforeEach(() => {
  localStorage.clear();
  drive = new FakeDrive();
  drive.files.set('d1', { name: 'a.csv', text: 'a,b\n', version: 1 });
  vi.stubGlobal('fetch', drive.fetch);
});
afterEach(() => vi.unstubAllGlobals());

/** The app with these files of the device open, the last of them in front. */
async function withLocalFiles(files: Record<string, string>, overrides: Partial<UiPort> = {}) {
  const ui = stubUi({
    chooseRecentFile: async (entries) => entries.find(({ where }) => where === 'drive')?.id ?? null,
    ...overrides,
  });
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  for (const [name, text] of Object.entries(files)) {
    const bytes = utf8(text);
    await commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
  }
  /** Opens the Google Drive file with this id. */
  const openFromDrive = async (id = 'd1'): Promise<void> => {
    recordRecentDriveFile(id, drive.files.get(id)!.name);
    await commands.run('file.openRecent');
  };
  const save = (tab: Tab): Promise<boolean> => {
    state.setReadOnly(tab, false);
    state.editCell(tab, 0, 0, 'mine');
    return commands.save(tab, KEEP_SAVE_OPTIONS);
  };
  return { ui, state, commands, openFromDrive, save, local: state.tabs[0] };
}

const LINK = { fileId: 'd1', name: 'a.csv', revision: 'd1-v1' };
const linksOf = ({ tabs }: AppState): unknown[] => tabs.map((tab) => [tab.name, tab.drive]);

describe('a Google Drive file', () => {
  it.each([
    ['of another name', 'b.csv'],
    ['of the same name', 'a.csv'],
  ])(
    'belongs to the tab it opens in, also when the user goes to a tab %s meanwhile',
    async (_which, name) => {
      const { state, commands, openFromDrive, save, local } = await withLocalFiles({
        [name]: 'x,y\n',
        'c.csv': 'z\n',
      });
      const autoFitAllColumns = vi.fn(async () => state.activateTab(local.id));
      commands.gridActions = { autoFitAllColumns, commitTyping: vi.fn() } as unknown as GridActionsPort;
      await openFromDrive();
      expect(autoFitAllColumns).toHaveBeenCalled();
      expect(linksOf(state)).toEqual([
        [name, null],
        ['c.csv', null],
        ['a.csv', LINK],
      ]);
      expect(await save(state.tabs[2])).toBe(true);
      expect(drive.files.get('d1')?.text).toBe('mine,b\n');
    },
  );

  it('belongs to no tab when it is not opened, also when the user goes to one of the same name meanwhile', async () => {
    drive.files.get('d1')!.text = '"a,b\n';
    const { ui, state, openFromDrive, local } = await withLocalFiles({ 'a.csv': 'x,y\n', 'c.csv': 'z\n' });
    vi.mocked(ui.confirmValidation).mockImplementation(async () => {
      state.activateTab(local.id);
      return false;
    });
    await openFromDrive();
    expect(ui.confirmValidation).toHaveBeenCalled();
    expect(linksOf(state)).toEqual([
      ['a.csv', null],
      ['c.csv', null],
    ]);
  });

  it('is another file than one of the device with the same name and content', async () => {
    const { ui, state, openFromDrive, save, local } = await withLocalFiles({
      'a.csv': 'a,b\n',
      'c.csv': 'z\n',
    });
    await openFromDrive();
    expect(linksOf(state)).toEqual([
      ['a.csv', null],
      ['c.csv', null],
      ['a.csv', LINK],
    ]);
    expect(state.activeTab).toBe(state.tabs[2]);
    expect(ui.notify).not.toHaveBeenCalledWith(t('notify.sameFile', { name: 'a.csv' }), 'info');
    await save(local);
    expect(drive.files.get('d1')?.text).toBe('a,b\n');
  });

  it('that is open does not keep a file of the device with the same name and content from opening', async () => {
    const { state, commands, openFromDrive } = await withLocalFiles({});
    await openFromDrive();
    const bytes = utf8('a,b\n');
    await commands.openFiles([{ name: 'a.csv', bytes, handle: null, size: bytes.length }]);
    expect(linksOf(state)).toEqual([
      ['a.csv', LINK],
      ['a.csv', null],
    ]);
  });

  it('is shown in the tab that has it when it is opened again', async () => {
    const { ui, state, openFromDrive, save } = await withLocalFiles({ 'c.csv': 'z\n' });
    await openFromDrive();
    const [local, tab] = state.tabs;
    state.activateTab(local.id);
    // Changed and changed back: another version, with the same content.
    drive.change('d1', 'a,b\n');
    await openFromDrive();
    expect(state.tabs).toHaveLength(2);
    expect(state.activeTab).toBe(tab);
    expect(ui.notify).toHaveBeenCalledWith(t('notify.sameFile', { name: 'a.csv' }), 'info');
    expect(tab.drive).toEqual({ ...LINK, revision: 'd1-v2' });
    expect(await save(tab)).toBe(true);
    expect(drive.files.get('d1')?.text).toBe('mine,b\n');
  });

  it('opens in a second tab when its content is another one by now', async () => {
    const { state, openFromDrive } = await withLocalFiles({});
    await openFromDrive();
    drive.change('d1', 'a,theirs\n');
    await openFromDrive();
    expect(linksOf(state)).toEqual([
      ['a.csv', LINK],
      ['a.csv', { ...LINK, revision: 'd1-v2' }],
    ]);
    expect(state.activeTab?.doc.getValue(0, 1)).toBe('theirs');
  });

  it.each([
    ['notes.md', '# Notes\n'],
    ['data.json', '{"a": 1}\n'],
    ['list.jsonl', '{"a": 1}\n'],
  ])('of another kind belongs to its tab too: %s', async (name, text) => {
    drive.files.set('d2', { name, text, version: 3 });
    const { state, openFromDrive } = await withLocalFiles({});
    await openFromDrive('d2');
    expect(linksOf(state)).toEqual([[name, { fileId: 'd2', name, revision: 'd2-v3' }]]);
  });
});
