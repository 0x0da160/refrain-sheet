// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Join CSV Files… through the command layer (`src/app/commands/csv/join-files.ts`):
 * the new table, that its first save asks for a file, and the files that are
 * not joined.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../../src/app/i18n';
import type { FileJoinDialogInput } from '../../../../src/app/ports/ui-port';
import { getMaxFileSize, MIN_MAX_FILE_SIZE, setMaxFileSize } from '../../../../src/app/settings';
import { AppState } from '../../../../src/app/state';
import { KEEP_SAVE_OPTIONS } from '../../../../src/core/csv/serializer';
import { bytesOfBlob, Disk, takeDownloads, withSaveDialog } from '../../../support/disk';
import { enc } from '../../../support/helpers';
import { pickFilesToOpen } from '../../../support/open-picker';
import { stubUi } from '../../../support/stub-ui';

function start() {
  const state = new AppState();
  const ui = stubUi();
  return { state, ui, commands: new Commands(state, ui, document) };
}

/** Joins the files when they can be, as a user does who presses Join, and keeps what the dialog was given. */
function answer(ui: UiPort, headerRow = true) {
  const seen: { input: FileJoinDialogInput | null } = { input: null };
  vi.mocked(ui.confirmFileJoin).mockImplementation(async (input) => {
    seen.input = input;
    const fits = input.outline(headerRow).files.every(({ problem }) => problem === null);
    return fits ? { headerRow } : null;
  });
  return seen;
}

const notified = (ui: UiPort): string[] => vi.mocked(ui.notify).mock.calls.map(([message]) => message);

const locale = getLocale();
const maxFileSize = getMaxFileSize();
beforeEach(() => setLocale('en'));
afterEach(() => {
  setLocale(locale);
  setMaxFileSize(maxFileSize);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('joining CSV files into a new table', () => {
  it('takes them in the order of their names, headings once and every other byte as it is', async () => {
    const { state, ui, commands } = start();
    pickFilesToOpen({
      '10.csv': 'id,name\r\n3,"Cid"',
      '2.csv': 'id,name\r\n1,Ann\r\n2, "x"\r\n',
    });
    answer(ui);
    await commands.run('file.joinCsv');
    const tab = state.activeTab!;
    expect(tab.name).toBe('joined.csv');
    expect(tab.doc.kind).toBe('csv');
    expect(tab.doc.isDirty).toBe(true);
    expect(tab.readOnly).toBe(false);
    expect(notified(ui)).toContain(t('notify.csvJoined', { n: 2, rows: 3 }));

    const disk = new Disk('all.csv');
    const dialog = withSaveDialog(disk);
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(dialog).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: 'joined.csv' }));
    expect(disk.text).toBe('id,name\r\n1,Ann\r\n2, "x"\r\n3,"Cid"');
    expect(tab.name).toBe('all.csv');
    expect(tab.doc.isDirty).toBe(false);

    // From then on it is a file like any other.
    state.editCell(tab, 1, 1, 'Eve', 'history.editCell');
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(dialog).toHaveBeenCalledOnce();
    expect(disk.text).toBe('id,name\r\n1,Eve\r\n2, "x"\r\n3,"Cid"');
  });

  it('takes the first row of every file along when it holds no headings', async () => {
    const { state, ui, commands } = start();
    pickFilesToOpen({ 'a.tsv': '1\tx\n', 'b.tsv': '2\ty\n' });
    answer(ui, false);
    await commands.run('file.joinCsv');
    const tab = state.activeTab!;
    expect(tab.name).toBe('joined.tsv');
    const disk = new Disk('all.tsv');
    withSaveDialog(disk);
    await commands.save(tab, KEEP_SAVE_OPTIONS);
    expect(disk.text).toBe('1\tx\n2\ty\n');
  });

  it('is saved as a download where the browser can write no files', async () => {
    const { state, ui, commands } = start();
    pickFilesToOpen({
      'a.csv': enc('名前,x\r\n東,1\r\n', 'shift_jis'),
      'b.csv': enc('名前,x\r\n西,2\r\n', 'shift_jis'),
    });
    answer(ui);
    await commands.run('file.joinCsv');
    const names = takeDownloads();
    await commands.save(state.activeTab!, KEEP_SAVE_OPTIONS);
    expect(names).toEqual(['joined.csv']);
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob;
    expect(await bytesOfBlob(blob)).toEqual(enc('名前,x\r\n東,1\r\n西,2\r\n', 'shift_jis'));
  });

  it('opens nothing when the dialog is closed, or the files differ', async () => {
    const { state, ui, commands } = start();
    pickFilesToOpen({ 'a.csv': 'id,name\n1,Ann\n', 'b.csv': 'id,city\n2,Kyoto\n' });
    const seen = answer(ui);
    await commands.run('file.joinCsv');
    expect(seen.input!.outline(true).files).toMatchObject([
      { name: 'a.csv', problem: null },
      { name: 'b.csv', problem: { kind: 'heading', column: 1, heading: 'city', expected: 'name' } },
    ]);
    // Headings that are said to be values may differ.
    expect(seen.input!.outline(false).files).toMatchObject([{ problem: null }, { problem: null }]);
    expect(state.tabs).toHaveLength(0);
    expect(notified(ui)).toEqual([]);
  });
});

describe('files that are not joined', () => {
  it('are none, or only one', async () => {
    const { ui, commands } = start();
    pickFilesToOpen({ 'a.csv': 'id\n1\n' });
    await commands.run('file.joinCsv');
    expect(ui.confirmFileJoin).not.toHaveBeenCalled();
    expect(notified(ui)).toEqual([t('notify.joinNeedsTwo')]);

    const none = start();
    pickFilesToOpen({});
    await none.commands.run('file.joinCsv');
    expect(notified(none.ui)).toEqual([]);
  });

  it('are together larger than a file may be', async () => {
    const { state, ui, commands } = start();
    const half = new Uint8Array(9 * 1024 ** 2).fill(0x61);
    setMaxFileSize(MIN_MAX_FILE_SIZE); // 16 MiB
    pickFilesToOpen({ 'a.csv': half, 'b.csv': half });
    await commands.run('file.joinCsv');
    expect(ui.showMessage).toHaveBeenCalledWith(
      t('dialog.tooLarge.title'),
      t('joinFiles.tooLarge', { size: 18, limit: 16 }),
    );
    expect(ui.confirmFileJoin).not.toHaveBeenCalled();
    expect(state.tabs).toHaveLength(0);
  });

  it('are left out of a table when the user stops the work', async () => {
    const { state, ui, commands } = start();
    const many = `id\n${'1234567\n'.repeat(30_000)}`;
    pickFilesToOpen({ 'a.csv': many, 'b.csv': many });
    answer(ui);
    let clock = performance.now();
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 1000)); // every slice takes long
    const label = t('loading.joinFiles');
    let stopped = 0;
    vi.mocked(ui.setBusy).mockImplementation((shown, _progress, onCancel) => {
      if (shown?.startsWith(label) && onCancel) {
        stopped += 1;
        onCancel();
      }
    });
    await commands.run('file.joinCsv');
    expect(stopped).toBe(1);
    expect(state.tabs).toHaveLength(0);
    expect(notified(ui)).toEqual([]);
  });
});
