// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * File > Open Recent (#598): files opened through the File System Access API
 * are remembered (newest first, one entry per file, at most
 * MAX_RECENT_FILES) and can be opened again from the list, after the
 * browser grants read permission; a file that has gone missing is dropped.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setRecentFilesKept } from '../../src/app/prefs/recent-files';
import { AppState } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import {
  MAX_RECENT_FILES,
  MemoryRecentFilesStore,
  clearRecentFiles,
  listRecentFiles,
  recordRecentFile,
  removeRecentFile,
  setRecentFilesLocks,
  setRecentFilesStore,
  type RecentFileEntry,
  type RecentFilesLocks,
  type RecentFilesStore,
} from '../../src/app/recent-files';

interface FakeHandle {
  name: string;
  getFile: () => Promise<File>;
  isSameEntry: (other: unknown) => Promise<boolean>;
  queryPermission: () => Promise<PermissionState>;
  requestPermission: () => Promise<PermissionState>;
}

function fakeHandle(
  name: string,
  text: string,
  opts: { permission?: PermissionState; missing?: boolean } = {},
): FileSystemFileHandle {
  const handle: FakeHandle = {
    name,
    getFile: async () => {
      if (opts.missing) {
        throw new DOMException('gone', 'NotFoundError');
      }
      // jsdom's File has no arrayBuffer(); provide just what readFileObject reads.
      const bytes = new TextEncoder().encode(text);
      return { name, size: bytes.length, arrayBuffer: async () => bytes.buffer } as unknown as File;
    },
    isSameEntry: async (other) => (other as FakeHandle).name === name,
    queryPermission: async () => 'prompt',
    requestPermission: async () => opts.permission ?? 'granted',
  };
  return handle as unknown as FileSystemFileHandle;
}

function stubUi(overrides: Partial<UiPort> = {}): UiPort {
  return new Proxy(
    { notify: vi.fn(), setBusy: vi.fn(), ...overrides },
    {
      get: (target, key) => (key in target ? target[key as keyof typeof target] : vi.fn(async () => null)),
    },
  ) as unknown as UiPort;
}

beforeEach(() => {
  setRecentFilesStore(new MemoryRecentFilesStore());
  setRecentFilesLocks(undefined);
  document.body.textContent = '';
});

/** A store that takes a moment to read and to write, as IndexedDB does. */
class SlowRecentFilesStore implements RecentFilesStore {
  private entries: RecentFileEntry[] = [];

  async load(): Promise<RecentFileEntry[]> {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return [...this.entries];
  }

  async save(entries: RecentFileEntry[]): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 5));
    this.entries = [...entries];
  }
}

/** A stand-in for `navigator.locks`: grants each lock in turn, first come first served. */
function queueLocks(): RecentFilesLocks & { names: string[] } {
  let tail: Promise<unknown> = Promise.resolve();
  const names: string[] = [];
  return {
    names,
    request<T>(name: string, callback: () => Promise<T>): Promise<T> {
      names.push(name);
      const granted = tail.then(callback);
      tail = granted.catch(() => undefined);
      return granted;
    },
  };
}

describe('recent files list', () => {
  it('keeps one entry per file, newest first, and at most MAX_RECENT_FILES', async () => {
    await recordRecentFile(fakeHandle('a.csv', ''), 'a.csv', 1);
    await recordRecentFile(fakeHandle('b.csv', ''), 'b.csv', 2);
    await recordRecentFile(fakeHandle('a.csv', ''), 'a.csv', 3);
    expect((await listRecentFiles()).map((e) => e.name)).toEqual(['a.csv', 'b.csv']);

    for (let i = 0; i < MAX_RECENT_FILES + 3; i++) {
      await recordRecentFile(fakeHandle(`f${i}.csv`, ''), `f${i}.csv`, 10 + i);
    }
    const names = (await listRecentFiles()).map((e) => e.name);
    expect(names).toHaveLength(MAX_RECENT_FILES);
    expect(names[0]).toBe(`f${MAX_RECENT_FILES + 2}.csv`);
  });
});

describe('File > Open Recent', () => {
  it('records a file opened with a handle and opens it again from the list', async () => {
    const state = new AppState();
    const chooseRecentFile = vi.fn(async (entries: Array<{ id: string }>) => entries[0].id);
    const commands = new Commands(state, stubUi({ chooseRecentFile }), document);
    const handle = fakeHandle('data.csv', 'a,b\n1,2\n');
    const bytes = new TextEncoder().encode('a,b\n1,2\n');
    await commands.openFiles([{ name: 'data.csv', bytes, handle, size: bytes.length }]);
    expect((await listRecentFiles()).map((e) => e.name)).toEqual(['data.csv']);

    await commands.run('file.closeTab');
    expect(state.tabs).toHaveLength(0);
    await commands.run('file.openRecent');
    expect(chooseRecentFile).toHaveBeenCalledWith(
      [expect.objectContaining({ name: 'data.csv' })],
      expect.any(Function),
    );
    expect(state.activeTab?.name).toBe('data.csv');
    expect(state.activeTab?.handle).toBe(handle);
    expect(state.activeTab?.doc.getValue(1, 1)).toBe('2');
  });

  it('lists a file by its name where the browser gives no handle, and has it picked again (D-121)', async () => {
    const chooseRecentFile = vi.fn(async (entries: Array<{ id: string }>) => entries[0].id);
    const commands = new Commands(new AppState(), stubUi({ chooseRecentFile }), document);
    const bytes = new TextEncoder().encode('x\n');
    const open = (name: string) => commands.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
    for (const name of ['book.csv', 'x.csv', 'book.csv']) await open(name);
    expect((await listRecentFiles()).map(({ name, handle }) => [name, handle])).toEqual([
      ['book.csv', null],
      ['x.csv', null],
    ]);

    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
    void commands.run('file.openRecent');
    await vi.waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(chooseRecentFile.mock.calls[0][0][0]).toMatchObject({ name: 'book.csv', isPickedAgain: true });
    click.mockRestore();
  });

  it('does not record a file without a handle where the browser has them', async () => {
    vi.stubGlobal('showOpenFilePicker', vi.fn());
    const commands = new Commands(new AppState(), stubUi(), document);
    const bytes = new TextEncoder().encode('x\n');
    await commands.openFiles([{ name: 'x.csv', bytes, handle: null, size: bytes.length }]);
    vi.unstubAllGlobals();
    expect(await listRecentFiles()).toEqual([]);
  });

  it('reports a denied permission and leaves the list alone', async () => {
    const notify = vi.fn();
    const state = new AppState();
    const commands = new Commands(
      state,
      stubUi({ notify, chooseRecentFile: async (entries) => entries[0].id }),
      document,
    );
    await recordRecentFile(fakeHandle('p.csv', 'x\n', { permission: 'denied' }), 'p.csv');
    await commands.run('file.openRecent');
    expect(state.tabs).toHaveLength(0);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('p.csv'), 'warn');
    expect(await listRecentFiles()).toHaveLength(1);
  });

  it('drops a file that has been moved or deleted', async () => {
    const notify = vi.fn();
    const commands = new Commands(
      new AppState(),
      stubUi({ notify, chooseRecentFile: async (entries) => entries[0].id }),
      document,
    );
    await recordRecentFile(fakeHandle('gone.csv', '', { missing: true }), 'gone.csv');
    await commands.run('file.openRecent');
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('gone.csv'), 'warn');
    expect(await listRecentFiles()).toEqual([]);
  });

  it('clears the list from the dialog', async () => {
    const commands = new Commands(
      new AppState(),
      stubUi({ chooseRecentFile: async () => 'clear' }),
      document,
    );
    await recordRecentFile(fakeHandle('a.csv', ''), 'a.csv');
    await commands.run('file.openRecent');
    expect(await listRecentFiles()).toEqual([]);
  });

  it('says so when the list is empty instead of showing an empty dialog', async () => {
    const notify = vi.fn();
    const chooseRecentFile = vi.fn(async () => null);
    const commands = new Commands(new AppState(), stubUi({ notify, chooseRecentFile }), document);
    await commands.run('file.openRecent');
    expect(chooseRecentFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.any(String), 'info');
  });
});

describe('recent files list shared by several windows', () => {
  it('keeps both entries when two windows record a file at the same moment', async () => {
    setRecentFilesStore(new SlowRecentFilesStore());
    const locks = queueLocks();
    setRecentFilesLocks(locks);
    await Promise.all([
      recordRecentFile(fakeHandle('a.csv', ''), 'a.csv', 1),
      recordRecentFile(fakeHandle('b.csv', ''), 'b.csv', 2),
    ]);
    expect((await listRecentFiles()).map((e) => e.name)).toEqual(['b.csv', 'a.csv']);
    expect(locks.names).toEqual(['refrain-sheet-recent-files', 'refrain-sheet-recent-files']);
  });

  it('loses one of the two entries without the lock (the overlap the lock prevents)', async () => {
    setRecentFilesStore(new SlowRecentFilesStore());
    setRecentFilesLocks(null);
    await Promise.all([
      recordRecentFile(fakeHandle('a.csv', ''), 'a.csv', 1),
      recordRecentFile(fakeHandle('b.csv', ''), 'b.csv', 2),
    ]);
    expect(await listRecentFiles()).toHaveLength(1);
  });

  it('removes and clears under the same lock', async () => {
    setRecentFilesStore(new SlowRecentFilesStore());
    const locks = queueLocks();
    setRecentFilesLocks(locks);
    await recordRecentFile(fakeHandle('a.csv', ''), 'a.csv', 1);
    await recordRecentFile(fakeHandle('b.csv', ''), 'b.csv', 2);
    const [, older] = await listRecentFiles();
    await Promise.all([removeRecentFile(older.id), recordRecentFile(fakeHandle('c.csv', ''), 'c.csv', 3)]);
    expect((await listRecentFiles()).map((e) => e.name)).toEqual(['c.csv', 'b.csv']);
    await clearRecentFiles();
    expect(await listRecentFiles()).toEqual([]);
    expect(locks.names).toHaveLength(5);
  });

  it('still records the file when the browser refuses the lock', async () => {
    setRecentFilesLocks({
      request: () => Promise.reject(new DOMException('no locks here', 'SecurityError')),
    });
    await recordRecentFile(fakeHandle('a.csv', ''), 'a.csv', 1);
    expect((await listRecentFiles()).map((e) => e.name)).toEqual(['a.csv']);
  });
});

describe('with the list turned off in Settings', () => {
  it('records nothing, and keeps what it had for when it is turned on again', async () => {
    setRecentFilesStore(new MemoryRecentFilesStore());
    await recordRecentFile(fakeHandle('before.csv', 'a'), 'before.csv');
    setRecentFilesKept(false);
    try {
      await recordRecentFile(fakeHandle('while-off.csv', 'a'), 'while-off.csv');
      const commands = new Commands(new AppState(), stubUi(), document);
      expect(await commands.recentFiles()).toEqual([]);
      expect(commands.isEnabled('file.openRecent')).toBe(false);
      expect(commands.disabledReason('file.openRecent')).not.toBeNull();
    } finally {
      setRecentFilesKept(true);
    }
    expect((await listRecentFiles()).map((entry) => entry.name)).toEqual(['before.csv']);
  });
});
