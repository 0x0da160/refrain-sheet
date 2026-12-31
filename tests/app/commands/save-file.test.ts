// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A save whose file cannot be written (src/app/commands/save-file.ts): what the
 * user is told, and what each answer does with the bytes that were made.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setLocale, t } from '../../../src/app/i18n';
import type { AfterFailedSave, FailedSave } from '../../../src/app/ports/ui-port';
import { AppState } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { RsfDocument } from '../../../src/core/rsf/document';
import { Disk, refusal, takeDownloads, withSaveDialog } from '../../support/disk';
import { stubUi } from '../../support/stub-ui';

const KEEP = { encoding: 'keep', bom: 'keep', lineEnding: 'keep' } as const;

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

const book = (): Uint8Array =>
  RsfDocument.fromSheetValues('b.rsf', [{ name: 'S', rows: [['1', '2']], columnCount: 2 }]).toBytes();

/** An open file with a change in it, whose failed saves are answered with `answers` in turn. */
async function openEdited(disk: Disk, answers: AfterFailedSave[], overrides: Partial<UiPort> = {}) {
  const asked: FailedSave[] = [];
  const ui = stubUi({
    chooseAfterFailedSave: vi.fn(async (failed) => {
      asked.push(failed);
      return answers.shift() ?? 'keep';
    }),
    ...overrides,
  });
  const state = new AppState();
  const commands = new Commands(state, ui, document);
  const { name, bytes, handle } = disk;
  await commands.openFiles([
    { name, bytes, handle, size: bytes.length, stamp: { lastModified: 0, size: bytes.length } },
  ]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  state.editCell(tab, 0, 0, 'X');
  return { asked, ui, state, commands, tab };
}

/** The outcome of `work`, without the time the app waits between two looks at a file. */
async function withoutWaiting<T>(work: () => Promise<T>): Promise<T> {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  try {
    const outcome = work();
    await vi.runAllTimersAsync();
    return await outcome;
  } finally {
    vi.useRealTimers();
  }
}

let downloads: string[];

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  localStorage.clear();
  setLocale('en');
  downloads = takeDownloads();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a save whose file cannot be written', () => {
  it.each([
    ['NotAllowedError', 'not-permitted'],
    ['QuotaExceededError', 'no-space'],
    ['NoModificationAllowedError', 'in-use-or-read-only'],
    ['AbortError', 'stopped-while-writing'],
    ['InvalidStateError', 'unknown'],
    // It is still there: something else was not found.
    ['NotFoundError', 'unknown'],
  ])('says for a %s that it is %s, and keeps the file and the changes', async (name, reason) => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal(name, 'In the words of the browser.')];
    const { asked, ui, commands, tab } = await openEdited(disk, ['keep']);
    expect(await commands.save(tab, KEEP)).toBe(false);
    expect(asked).toMatchObject([
      { of: 'tab', name: 'a.csv', reason, details: 'In the words of the browser.', original: 'unchanged' },
    ]);
    expect(disk.text).toBe('a,b\n');
    expect(tab.doc.isDirty).toBe(true);
    expect(downloads).toEqual([]);
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('says that the file is gone when it cannot be read either', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('NotFoundError')];
    const { asked, commands, tab } = await openEdited(disk, ['keep']);
    disk.isThere = false;
    expect(await commands.save(tab, KEEP)).toBe(false);
    expect(asked).toMatchObject([{ reason: 'moved-or-deleted', original: 'unknown' }]);
    expect(tab.doc.isDirty).toBe(true);
  });

  it('gives the name of an error that says nothing', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('InvalidStateError')];
    const { asked, commands, tab } = await openEdited(disk, ['keep']);
    await commands.save(tab, KEEP);
    expect(asked[0].details).toBe('InvalidStateError');
  });

  it('tries again with the same bytes until it is written', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('NoModificationAllowedError'), refusal('QuotaExceededError')];
    const { asked, ui, commands, tab } = await openEdited(disk, ['retry', 'retry']);
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(asked.map(({ reason }) => reason)).toEqual(['in-use-or-read-only', 'no-space']);
    expect(disk.text).toBe('X,b\n');
    expect(disk.writes).toBe(1);
    expect(tab.doc.isDirty).toBe(false);
    expect(vi.mocked(ui.notify).mock.calls).toEqual([[t('notify.savedOverwrite'), 'info']]);
  });

  it('downloads it when that is chosen, and the changes stay unsaved', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('NotAllowedError')];
    const { ui, commands, tab } = await openEdited(disk, ['download']);
    expect(await commands.save(tab, KEEP)).toBe(false);
    expect(downloads).toEqual(['a.csv']);
    expect(tab.doc.isDirty).toBe(true);
    expect(vi.mocked(ui.notify).mock.calls).toEqual([
      [t('notify.savedDownloadInstead', { name: 'a.csv' }), 'info'],
    ]);
  });

  it('asks again when it cannot be downloaded either', async () => {
    URL.createObjectURL = vi.fn(() => {
      throw new Error('no memory');
    });
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('NotAllowedError')];
    const { asked, ui, commands, tab } = await openEdited(disk, ['download', 'retry']);
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(asked.map(({ reason, details }) => [reason, details])).toEqual([
      ['not-permitted', 'NotAllowedError'],
      ['unknown', 'no memory'],
    ]);
    expect(disk.text).toBe('X,b\n');
    expect(vi.mocked(ui.notify).mock.calls).toEqual([[t('notify.savedOverwrite'), 'info']]);
  });

  it('keeps what is typed while the question is open for the next save', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('NotAllowedError')];
    const opened = await openEdited(disk, []);
    const { state, commands, tab, ui } = opened;
    vi.mocked(ui.chooseAfterFailedSave).mockImplementation(async () => {
      state.editCell(tab, 0, 1, 'Y');
      return 'retry';
    });
    await commands.save(tab, KEEP);
    expect(disk.text).toBe('X,b\n');
    expect(tab.doc.isDirty).toBe(true);
    await commands.save(tab, KEEP);
    expect(disk.text).toBe('X,Y\n');
    expect(tab.doc.isDirty).toBe(false);
  });
});

describe('what is offered when a file cannot be written', () => {
  const nextAfter = async (error: DOMException, isThere = true): Promise<FailedSave['next']> => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [error];
    const { asked, commands, tab } = await openEdited(disk, ['keep']);
    disk.isThere = isThere;
    await commands.save(tab, KEEP);
    return asked[0].next;
  };

  it('is to try again first, or another file', async () => {
    withSaveDialog(new Disk('other.csv'));
    expect(await nextAfter(refusal('NotAllowedError'))).toEqual(['retry', 'saveAs']);
  });

  it('is only another file when the file is gone', async () => {
    withSaveDialog(new Disk('other.csv'));
    expect(await nextAfter(refusal('NotFoundError'), false)).toEqual(['saveAs']);
  });

  it('is no other file in a browser that has no Save dialog', async () => {
    expect(await nextAfter(refusal('NotAllowedError'))).toEqual(['retry']);
    expect(await nextAfter(refusal('NotFoundError'), false)).toEqual(['retry']);
  });
});

describe('what is said of the file that was to be overwritten', () => {
  it('is nothing certain when it changed meanwhile', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    const { asked, commands, tab } = await openEdited(disk, ['keep']);
    const error = refusal('AbortError');
    Object.defineProperty(disk, 'errors', {
      get: () => {
        disk.touch(utf8('half'));
        return [error];
      },
    });
    await commands.save(tab, KEEP);
    expect(asked[0].original).toBe('unknown');
  });

  it('is told for a tab that did not know how its file looked', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('NotAllowedError')];
    const { asked, commands, tab } = await openEdited(disk, ['keep']);
    tab.diskStamp = null;
    await commands.save(tab, KEEP);
    expect(asked[0].original).toBe('unchanged');
  });
});

describe('trying again', () => {
  it('asks first when another app changed the file meanwhile', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('NoModificationAllowedError')];
    const { ui, commands, tab } = await openEdited(disk, [], {
      confirmChangedOnDisk: vi.fn(async () => 'cancel' as const),
    });
    vi.mocked(ui.chooseAfterFailedSave).mockImplementation(async () => {
      disk.touch(utf8('from,elsewhere\n'));
      return 'retry';
    });
    expect(await commands.save(tab, KEEP)).toBe(false);
    expect(ui.confirmChangedOnDisk).toHaveBeenCalledOnce();
    expect(disk.text).toBe('from,elsewhere\n');
    expect(tab.doc.isDirty).toBe(true);
  });

  it('does not ask again about a change the user chose to overwrite', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('NoModificationAllowedError')];
    const { ui, commands, tab } = await openEdited(disk, ['retry']);
    disk.touch(utf8('from,elsewhere\n'));
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(ui.confirmChangedOnDisk).toHaveBeenCalledOnce();
    expect(disk.text).toBe('X,b\n');
  });
});

describe('a file that is not the size of what was written', () => {
  /** An open file whose last byte is missing after its first write. */
  async function openCutShort(disk: Disk, answers: AfterFailedSave[]) {
    disk.afterWrite = () => {
      disk.afterWrite = null;
      disk.touch(disk.bytes.slice(0, -1));
    };
    return openEdited(disk, answers, { confirmChangedOnDisk: vi.fn(async () => 'cancel' as const) });
  }

  it.each([
    ['a.csv', () => utf8('a,b\n')],
    ['n.txt', () => utf8('a\n')],
    ['b.rsf', book],
  ])('has not been saved, and its changes stay unsaved: %s', async (name, make) => {
    const { asked, ui, commands, tab } = await openCutShort(new Disk(name, make()), ['keep']);
    expect(await withoutWaiting(() => commands.save(tab, KEEP))).toBe(false);
    expect(asked).toEqual([
      { of: 'tab', name, reason: 'size-differs', details: '', original: 'overwritten', next: ['retry'] },
    ]);
    expect(tab.doc.isDirty).toBe(true);
    expect(tab.lastSave).toMatchObject({
      how: 'failed',
      why: { key: 'dialog.saveFailed.reason.size-differs' },
    });
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('is written again when asked to, without a question about what is there now', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    const { ui, commands, tab } = await openCutShort(disk, ['retry']);
    expect(await withoutWaiting(() => commands.save(tab, KEEP))).toBe(true);
    expect(ui.confirmChangedOnDisk).not.toHaveBeenCalled();
    expect([disk.writes, disk.text]).toEqual([2, 'X,b\n']);
    expect(tab.doc.isDirty).toBe(false);
  });

  it('is asked about when it changes again before the next try', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    const { ui, commands, tab } = await openCutShort(disk, []);
    vi.mocked(ui.chooseAfterFailedSave).mockImplementation(async () => {
      disk.touch(utf8('from,elsewhere\n'));
      return 'retry';
    });
    expect(await withoutWaiting(() => commands.save(tab, KEEP))).toBe(false);
    expect(ui.confirmChangedOnDisk).toHaveBeenCalledOnce();
    expect([disk.writes, disk.text]).toEqual([1, 'from,elsewhere\n']);
  });

  it('is asked about by a later save, since another app may have changed it', async () => {
    const { ui, commands, tab } = await openCutShort(new Disk('a.csv', utf8('a,b\n')), ['keep']);
    await withoutWaiting(() => commands.save(tab, KEEP));
    expect(await commands.save(tab, KEEP)).toBe(false);
    expect(ui.confirmChangedOnDisk).toHaveBeenCalledOnce();
  });

  it('is looked at twice more, for a disk that shows the size late', async () => {
    const saveLate = async (lateLooks: number) => {
      const disk = new Disk('a.csv', utf8('a,b\n'));
      disk.afterWrite = () => (disk.lateLooks = lateLooks);
      const opened = await openEdited(disk, ['keep']);
      opened.state.editCell(opened.tab, 0, 0, 'longer');
      const isSaved = await withoutWaiting(() => opened.commands.save(opened.tab, KEEP));
      return { ...opened, isSaved };
    };
    const { asked, ui, state, commands, tab, isSaved } = await saveLate(2);
    expect([isSaved, asked]).toEqual([true, []]);
    // The next save knows the file as it is, not as it was shown at first.
    state.editCell(tab, 0, 0, 'again');
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(ui.confirmChangedOnDisk).not.toHaveBeenCalled();
    expect((await saveLate(3)).isSaved).toBe(false);
  });
});

describe('saving to another file instead', () => {
  it.each([
    ['a.csv', () => utf8('a,b\n')],
    ['n.txt', () => utf8('a\n')],
    ['b.rsf', book],
  ])('writes %s there, and the tab goes on with that file', async (name, make) => {
    const disk = new Disk(name, make());
    const original = disk.bytes;
    disk.errors = [refusal('NoModificationAllowedError')];
    const other = new Disk(`other-${name}`);
    const dialog = withSaveDialog(other);
    const { ui, commands, tab } = await openEdited(disk, ['saveAs']);
    expect(await commands.save(tab, KEEP)).toBe(true);
    // The file that could not be written is not said to be saved.
    expect(ui.notify).toHaveBeenLastCalledWith(t('notify.savedAs', { name: `other-${name}` }), 'info');
    expect(dialog.mock.calls[0][0].suggestedName).toBe(name);
    expect(disk.bytes).toBe(original);
    expect(other.writes).toBe(1);
    expect(tab.handle).toBe(other.handle);
    expect(tab.name).toBe(`other-${name}`);
    expect(tab.doc.isDirty).toBe(false);
  });

  it('writes nothing when no file is picked', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('NoModificationAllowedError')];
    withSaveDialog(refusal('AbortError'));
    const { asked, ui, commands, tab } = await openEdited(disk, ['saveAs']);
    expect(await commands.save(tab, KEEP)).toBe(false);
    expect(asked).toHaveLength(1);
    expect(tab.handle).toBe(disk.handle);
    expect(tab.doc.isDirty).toBe(true);
    expect(ui.notify).not.toHaveBeenCalled();
  });

  it('asks again, with the name of the other file, when that one cannot be written either', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('NoModificationAllowedError')];
    const other = new Disk('other.csv');
    other.errors = [refusal('QuotaExceededError')];
    withSaveDialog(other);
    const { asked, commands, tab } = await openEdited(disk, ['saveAs', 'retry']);
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(asked.map(({ name, original }) => [name, original])).toEqual([
      ['a.csv', 'unchanged'],
      ['other.csv', null],
    ]);
    expect(other.text).toBe('X,b\n');
    expect(tab.handle).toBe(other.handle);
  });

  it('does not go on with a file that is not the size of what was written', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('NoModificationAllowedError')];
    const other = new Disk('other.csv');
    other.afterWrite = () => other.touch(new Uint8Array(0));
    withSaveDialog(other);
    const { asked, commands, tab } = await openEdited(disk, ['saveAs', 'keep']);
    expect(await withoutWaiting(() => commands.save(tab, KEEP))).toBe(false);
    expect(asked[1]).toMatchObject({ name: 'other.csv', reason: 'size-differs', original: null });
    expect([tab.name, tab.handle, tab.doc.isDirty]).toEqual(['a.csv', disk.handle, true]);
  });
});

describe('a new file when the browser refuses to ask where to save it', () => {
  it('is offered as a download, with the reason', async () => {
    withSaveDialog(refusal('SecurityError', 'Must be handling a user gesture.'));
    const asked: FailedSave[] = [];
    const ui = stubUi({
      chooseAfterFailedSave: vi.fn(async (failed) => {
        asked.push(failed);
        return 'download' as const;
      }),
    });
    const state = new AppState();
    const commands = new Commands(state, ui, document);
    await commands.run('file.newCsv');
    const tab = state.activeTab!;
    state.editCell(tab, 0, 0, 'x');
    await commands.run('file.save');
    expect(asked).toEqual([
      {
        of: 'tab',
        name: 'untitled.csv',
        reason: 'no-save-dialog',
        details: 'Must be handling a user gesture.',
        original: null,
        next: ['saveAs'],
      },
    ]);
    expect(downloads).toEqual(['untitled.csv']);
    expect(tab.neverSaved).toBe(true);
    expect(tab.doc.isDirty).toBe(true);
  });
});
