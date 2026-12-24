// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Files opened from the operating system into the installed hosted app: the
 * browser queues each launch's files on `window.launchQueue`, the app takes
 * them (src/app/launch-files.ts) and opens each as a tab that keeps its
 * handle, through `Commands.openFiles` as File > Open and a drop do.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands } from '../../src/app/commands';
import type { OpenedFile } from '../../src/app/file-access';
import {
  installLaunchFiles,
  launchQueueOf,
  openLaunchedFiles,
  type LaunchedFileOpener,
  type LaunchParamsLike,
  type LaunchQueueLike,
} from '../../src/app/launch-files';
import { MemoryRecentFilesStore, listRecentFiles, setRecentFilesStore } from '../../src/app/recent-files';
import { setLocale } from '../../src/app/i18n';
import { initCsvEngine } from '../../src/core/csv/engine';
import { isWorkbook } from '../../src/core/editor-document';
import { stubUi } from '../support/stub-ui';

/** A file handle as a launch hands it over; `missing` makes reading it fail. */
function fileHandle(name: string, text: string, opts: { missing?: boolean } = {}): FileSystemFileHandle {
  const handle = {
    kind: 'file' as const,
    name,
    getFile: async () => {
      if (opts.missing) {
        throw new DOMException('A requested file or directory could not be found.', 'NotFoundError');
      }
      // jsdom's File has no arrayBuffer(); provide just what readFileObject reads.
      const bytes = new TextEncoder().encode(text);
      return {
        name,
        size: bytes.length,
        lastModified: 1,
        arrayBuffer: async () => bytes.buffer,
      } as unknown as File;
    },
    isSameEntry: async (other: unknown) => other === handle,
  };
  return handle as unknown as FileSystemFileHandle;
}

function directoryHandle(name: string): FileSystemHandle {
  return { kind: 'directory', name } as unknown as FileSystemHandle;
}

/** A launch queue that holds its consumer, so a test can launch the app as the browser would. */
function fakeQueue(): LaunchQueueLike & { launch(params: LaunchParamsLike): void } {
  let consumer: ((params: LaunchParamsLike) => void) | null = null;
  return {
    setConsumer: vi.fn((next: (params: LaunchParamsLike) => void) => {
      consumer = next;
    }),
    launch: (params) => consumer?.(params),
  };
}

/** An opener that hands the names of each batch of files it is asked to open to `open`. */
function recordingOpener(open: (names: string[]) => Promise<void> = async () => undefined) {
  return {
    openFiles: vi.fn(async (files: OpenedFile[]) => open(files.map((file) => file.name))),
    notify: vi.fn(),
  } satisfies LaunchedFileOpener;
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  setRecentFilesStore(new MemoryRecentFilesStore());
  setLocale('en');
});

describe('launchQueueOf', () => {
  it('finds the browser launch queue', () => {
    const queue = fakeQueue();
    expect(launchQueueOf({ launchQueue: queue })).toBe(queue);
  });

  it('is null where the browser has none, or something else under the name', () => {
    expect(launchQueueOf({})).toBeNull();
    expect(launchQueueOf({ launchQueue: null })).toBeNull();
    expect(launchQueueOf({ launchQueue: {} })).toBeNull();
  });
});

describe('installLaunchFiles', () => {
  it('does nothing without a launch queue', () => {
    const opener = recordingOpener();
    expect(installLaunchFiles(null, opener)).toBe(false);
    expect(opener.openFiles).not.toHaveBeenCalled();
  });

  it('opens the files of a launch, in order, and leaves folders out', async () => {
    const queue = fakeQueue();
    const opener = recordingOpener();
    expect(installLaunchFiles(queue, opener)).toBe(true);
    queue.launch({
      files: [fileHandle('a.csv', 'x\n'), directoryHandle('folder'), fileHandle('b.md', '# B\n')],
    });
    await flush();
    expect(opener.openFiles).toHaveBeenCalledTimes(1);
    expect(opener.openFiles.mock.calls[0][0].map((file) => file.name)).toEqual(['a.csv', 'b.md']);
  });

  it('ignores a launch with no file, such as opening the app from its icon', async () => {
    const queue = fakeQueue();
    const opener = recordingOpener();
    installLaunchFiles(queue, opener);
    queue.launch({ files: [] });
    queue.launch({});
    queue.launch({ files: [directoryHandle('folder')] });
    await flush();
    expect(opener.openFiles).not.toHaveBeenCalled();
  });

  it('opens one launch after another, and a failed launch does not stop the next', async () => {
    const queue = fakeQueue();
    const order: string[] = [];
    let release: () => void = () => undefined;
    const firstHeld = new Promise<void>((resolve) => {
      release = resolve;
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const opener = recordingOpener(async ([name]) => {
      order.push(`start ${name}`);
      if (name === 'first.csv') {
        await firstHeld;
        order.push(`end ${name}`);
        throw new Error('could not open');
      }
      order.push(`end ${name}`);
    });
    installLaunchFiles(queue, opener);
    queue.launch({ files: [fileHandle('first.csv', '')] });
    queue.launch({ files: [fileHandle('second.csv', '')] });
    await flush();
    expect(order).toEqual(['start first.csv']);
    release();
    await flush();
    expect(order).toEqual(['start first.csv', 'end first.csv', 'start second.csv', 'end second.csv']);
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: 'could not open' }));
    error.mockRestore();
  });
});

describe('opening launched files', () => {
  it('opens each file as a tab that keeps its handle, and remembers it in Open Recent', async () => {
    const state = new AppState();
    const commands = new Commands(state, stubUi(), document);
    const csv = fileHandle('data.csv', 'a,b\n1,2\n');
    const notes = fileHandle('notes.md', '# Notes\n');
    await openLaunchedFiles([csv, notes], commands);
    expect(state.tabs.map((tab) => tab.name)).toEqual(['data.csv', 'notes.md']);
    const [csvTab, notesTab] = state.tabs;
    expect(csvTab.handle).toBe(csv);
    expect(csvTab.doc.getValue(1, 1)).toBe('2');
    expect(notesTab.handle).toBe(notes);
    expect(isWorkbook(notesTab.doc) && notesTab.doc.sheets[0].kind).toBe('markdown');
    expect(state.activeTab?.name).toBe('notes.md');
    expect((await listRecentFiles()).map((entry) => entry.name)).toEqual(['notes.md', 'data.csv']);
  });

  it('reports a file that cannot be read and still opens the others', async () => {
    const notify = vi.fn();
    const state = new AppState();
    const commands = new Commands(state, stubUi({ notify }), document);
    await openLaunchedFiles(
      [fileHandle('gone.csv', '', { missing: true }), fileHandle('ok.csv', 'x\n')],
      commands,
    );
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('gone.csv'), 'error');
    expect(state.tabs.map((tab) => tab.name)).toEqual(['ok.csv']);
  });

  it('shows the tab of a file that is already open instead of opening it twice', async () => {
    const notify = vi.fn();
    const state = new AppState();
    const commands = new Commands(state, stubUi({ notify }), document);
    const csv = fileHandle('data.csv', 'a,b\n');
    await openLaunchedFiles([csv], commands);
    await openLaunchedFiles([csv], commands);
    expect(state.tabs).toHaveLength(1);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('data.csv'), 'info');
  });
});
