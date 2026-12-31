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
import { stubUi } from '../../support/stub-ui';

const KEEP = { encoding: 'keep', bom: 'keep', lineEnding: 'keep' } as const;

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const textOf = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

const book = (): Uint8Array =>
  RsfDocument.fromSheetValues('b.rsf', [{ name: 'S', rows: [['1', '2']], columnCount: 2 }]).toBytes();

/** A file on a disk that answers each write with the next of `errors`, then takes it. */
class Disk {
  bytes: Uint8Array;
  writes = 0;
  errors: unknown[] = [];
  /** Whether the file can still be looked at. */
  isThere = true;
  private changes = 0;

  constructor(
    readonly name: string,
    bytes: Uint8Array = new Uint8Array(0),
  ) {
    this.bytes = bytes;
  }

  /** Another app writes `bytes`. */
  touch(bytes: Uint8Array): void {
    this.bytes = bytes;
    this.changes += 1;
  }

  readonly handle = {
    kind: 'file',
    name: this.name,
    isSameEntry: async () => false,
    getFile: async () => {
      if (!this.isThere) {
        throw new DOMException('It is gone.', 'NotFoundError');
      }
      return new File([this.bytes.slice()], this.name, { lastModified: this.changes });
    },
    createWritable: async () => ({
      write: async (data: Uint8Array) => {
        if (this.errors.length > 0) {
          throw this.errors.shift();
        }
        this.touch(data.slice());
        this.writes += 1;
      },
      close: async () => undefined,
    }),
  } as unknown as FileSystemFileHandle;
}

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

const refusal = (name: string, message = ''): DOMException => new DOMException(message, name);

let downloads: string[];

/** Gives the browser a Save dialog that answers with `answer`, or fails with it. */
function withSaveDialog(answer: Disk | DOMException) {
  const dialog = vi.fn(async (_options: { suggestedName: string }) => {
    if (answer instanceof Disk) {
      return answer.handle;
    }
    throw answer;
  });
  vi.stubGlobal('showSaveFilePicker', dialog);
  return dialog;
}

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  localStorage.clear();
  setLocale('en');
  downloads = [];
  URL.createObjectURL = vi.fn(() => 'blob:fake');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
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
      { name: 'a.csv', reason, details: 'In the words of the browser.', original: 'unchanged' },
    ]);
    expect(textOf(disk.bytes)).toBe('a,b\n');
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
    expect(textOf(disk.bytes)).toBe('X,b\n');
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

  it('says so when it cannot be downloaded either', async () => {
    URL.createObjectURL = vi.fn(() => {
      throw new Error('no memory');
    });
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('NotAllowedError')];
    const { ui, commands, tab } = await openEdited(disk, ['download']);
    expect(await commands.save(tab, KEEP)).toBe(false);
    expect(tab.doc.isDirty).toBe(true);
    expect(vi.mocked(ui.notify).mock.calls).toEqual([
      [t('notify.saveFailed', { name: 'a.csv', error: 'no memory' }), 'error'],
    ]);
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
    expect(textOf(disk.bytes)).toBe('X,b\n');
    expect(tab.doc.isDirty).toBe(true);
    await commands.save(tab, KEEP);
    expect(textOf(disk.bytes)).toBe('X,Y\n');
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
    expect(textOf(disk.bytes)).toBe('from,elsewhere\n');
    expect(tab.doc.isDirty).toBe(true);
  });

  it('does not ask again about a change the user chose to overwrite', async () => {
    const disk = new Disk('a.csv', utf8('a,b\n'));
    disk.errors = [refusal('NoModificationAllowedError')];
    const { ui, commands, tab } = await openEdited(disk, ['retry']);
    disk.touch(utf8('from,elsewhere\n'));
    expect(await commands.save(tab, KEEP)).toBe(true);
    expect(ui.confirmChangedOnDisk).toHaveBeenCalledOnce();
    expect(textOf(disk.bytes)).toBe('X,b\n');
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
    expect(textOf(other.bytes)).toBe('X,b\n');
    expect(tab.handle).toBe(other.handle);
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
