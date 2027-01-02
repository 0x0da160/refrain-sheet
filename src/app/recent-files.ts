// SPDX-License-Identifier: MIT

/**
 * The recently opened files list (File > Open Recent…). Each entry keeps the
 * File System Access API handle the file was opened or saved through, so the
 * app can read it again later without a picker. Browsers without that API
 * (Safari, Firefox, every browser on an iPhone) give the app no way to a file
 * it has read before: there an entry is a name and a date only, and picking it
 * opens the file chooser (D-121).
 *
 * Privacy: the list lives only in this browser's IndexedDB for this origin —
 * a file name, the opaque handle, and when it was last opened or saved — and
 * is never sent anywhere. File contents are never stored. File > Open Recent… can clear it,
 * and reopening still asks the browser for read permission each session.
 *
 * From a `file://` URL, every local HTML file shares this storage in
 * Chromium-based browsers, so another local page could read the handles. There
 * the list is kept in memory for the session only, and a list an earlier
 * release stored is deleted.
 *
 * Every window and tab of the app shares the one stored list, and each change
 * reads it, waits, and writes the whole list back. The changes therefore run
 * one at a time under a Web Locks API lock ({@link updateList}), so two windows
 * recording a file at the same moment both keep their entry.
 */

import { getRecentFilesKept } from './prefs/recent-files';
import { storageSharedWithOtherLocalFiles } from './storage';

export interface RecentFileEntry {
  id: string;
  name: string;
  /** Epoch milliseconds of the last open or save. */
  openedAt: number;
  /** Null where the browser gives none: the file is picked again. */
  handle: FileSystemFileHandle | null;
}

/** Where the list is kept; swappable so tests can run without IndexedDB. */
export interface RecentFilesStore {
  load(): Promise<RecentFileEntry[]>;
  save(entries: RecentFileEntry[]): Promise<void>;
}

/** How many files the list remembers. */
export const MAX_RECENT_FILES = 10;

const DB_NAME = 'refrain-sheet';
const DB_VERSION = 1;
const STORE_NAME = 'recent-files';
const LIST_KEY = 'list';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('indexedDB.open failed'));
  });
}

/** The list as one IndexedDB record (handles are structured-cloneable). */
class IndexedDbRecentFilesStore implements RecentFilesStore {
  async load(): Promise<RecentFileEntry[]> {
    const db = await openDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(LIST_KEY);
        request.onsuccess = () =>
          resolve(Array.isArray(request.result) ? (request.result as RecentFileEntry[]) : []);
        request.onerror = () => reject(request.error ?? new Error('read failed'));
      });
    } finally {
      db.close();
    }
  }

  async save(entries: RecentFileEntry[]): Promise<void> {
    const db = await openDatabase();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(entries, LIST_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('write failed'));
      });
    } finally {
      db.close();
    }
  }
}

/** A list kept in memory only: used where IndexedDB is missing, and by tests. */
export class MemoryRecentFilesStore implements RecentFilesStore {
  private entries: RecentFileEntry[] = [];

  async load(): Promise<RecentFileEntry[]> {
    return [...this.entries];
  }

  async save(entries: RecentFileEntry[]): Promise<void> {
    this.entries = [...entries];
  }
}

let store: RecentFilesStore | null = null;

function currentStore(): RecentFilesStore {
  if (store === null && storageSharedWithOtherLocalFiles()) {
    try {
      if (typeof indexedDB !== 'undefined') indexedDB.deleteDatabase(DB_NAME);
    } catch {
      // Storage blocked: there is nothing stored to delete.
    }
    store = new MemoryRecentFilesStore();
  }
  store ??= typeof indexedDB === 'undefined' ? new MemoryRecentFilesStore() : new IndexedDbRecentFilesStore();
  return store;
}

/** Replaces the backing store (tests). */
export function setRecentFilesStore(next: RecentFilesStore): void {
  store = next;
}

async function loadSafely(): Promise<RecentFileEntry[]> {
  try {
    return await currentStore().load();
  } catch {
    return []; // storage blocked or corrupt: behave as an empty list
  }
}

async function saveSafely(entries: RecentFileEntry[]): Promise<void> {
  try {
    await currentStore().save(entries);
  } catch {
    // Storage blocked (e.g. a private window): the list just isn't kept.
  }
}

/** The Web Locks API lock every change to the list is made under. */
const LIST_LOCK = 'refrain-sheet-recent-files';

/** The part of the Web Locks API (`navigator.locks`) used here; swappable for tests. */
export interface RecentFilesLocks {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

/** Set by tests; `undefined` means the browser's own `navigator.locks`. */
let locksOverride: RecentFilesLocks | null | undefined;

/** Replaces the lock manager (tests): null runs every change without a lock, undefined restores the browser's. */
export function setRecentFilesLocks(next: RecentFilesLocks | null | undefined): void {
  locksOverride = next;
}

function currentLocks(): RecentFilesLocks | null {
  if (locksOverride !== undefined) {
    return locksOverride;
  }
  const locks = typeof navigator === 'undefined' ? undefined : (navigator as { locks?: unknown }).locks;
  return typeof (locks as Partial<RecentFilesLocks> | undefined)?.request === 'function'
    ? (locks as RecentFilesLocks)
    : null;
}

/**
 * Applies one change to the stored list: read it, let `change` work out the
 * new list, write it back. The change awaits in between (`isSameEntry()`, the
 * two IndexedDB transactions), so two changes that overlap, from two windows or
 * from one, would each write a list without the other's work. Holding
 * {@link LIST_LOCK}, which every window and tab of this origin shares, makes
 * them run one after another. Where the browser has no Web Locks API, or
 * refuses the lock (a storage-less context), the change runs without it, as it
 * always did.
 */
async function updateList(change: (entries: RecentFileEntry[]) => Promise<RecentFileEntry[]>): Promise<void> {
  const apply = async (): Promise<void> => {
    await saveSafely(await change(await listRecentFiles()));
  };
  const locks = currentLocks();
  if (!locks) {
    await apply();
    return;
  }
  let granted = false;
  try {
    await locks.request(LIST_LOCK, () => {
      granted = true;
      return apply();
    });
  } catch (err) {
    if (granted) {
      throw err;
    }
    await apply();
  }
}

/** Marks an entry without a handle by its id, so that the file chooser opens before the list is read again. */
const PICKED_AGAIN_PREFIX = 'pick:';

/** Whether the file of the entry `id` has to be picked again to be opened. */
export function isPickedAgain(id: string): boolean {
  return id.startsWith(PICKED_AGAIN_PREFIX);
}

/** Whether two entries are for one file; without handles a file is known by its name alone. */
async function sameFile(
  a: Pick<RecentFileEntry, 'handle' | 'name'>,
  b: Pick<RecentFileEntry, 'handle' | 'name'>,
): Promise<boolean> {
  if (a.handle === null || b.handle === null) {
    return a.handle === b.handle && a.name === b.name;
  }
  return sameEntry(a.handle, b.handle);
}

async function sameEntry(a: FileSystemFileHandle, b: FileSystemFileHandle): Promise<boolean> {
  if (a === b) {
    return true;
  }
  try {
    return typeof a.isSameEntry === 'function' && (await a.isSameEntry(b));
  } catch {
    return false;
  }
}

/** Newest first. */
export async function listRecentFiles(): Promise<RecentFileEntry[]> {
  const entries = await loadSafely();
  return entries.sort((a, b) => b.openedAt - a.openedAt);
}

/**
 * Puts the file `handle` leads to (null: only its name is known) at the top of
 * the list, replacing an older entry for the same file, and trims the list to
 * `MAX_RECENT_FILES`.
 */
export async function recordRecentFile(
  handle: FileSystemFileHandle | null,
  name: string,
  now = Date.now(),
): Promise<void> {
  if (!getRecentFilesKept()) {
    return;
  }
  await updateList(async (entries) => {
    const kept: RecentFileEntry[] = [];
    for (const entry of entries) {
      if (!(await sameFile(entry, { handle, name }))) {
        kept.push(entry);
      }
    }
    const id = `${handle === null ? PICKED_AGAIN_PREFIX : ''}${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    kept.unshift({ id, name, openedAt: now, handle });
    return kept.slice(0, MAX_RECENT_FILES);
  });
}

export async function removeRecentFile(id: string): Promise<void> {
  await updateList(async (entries) => entries.filter((entry) => entry.id !== id));
}

export async function clearRecentFiles(): Promise<void> {
  await updateList(async () => []);
}

interface PermissionCapableHandle {
  queryPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

/**
 * Makes sure the browser lets the app read `handle` again. A stored handle
 * loses its permission when the page reloads, so this usually shows the
 * browser's own prompt; it must run from a user gesture.
 */
export function ensureReadPermission(handle: FileSystemFileHandle): Promise<boolean> {
  return ensurePermission(handle, 'read');
}

/**
 * Asks the browser to let the app write `handle`, which it otherwise asks the
 * user when the file is first written. For a save that works for a while
 * before it writes; it must run from a user gesture too.
 */
export function ensureWritePermission(handle: FileSystemFileHandle): Promise<boolean> {
  return ensurePermission(handle, 'readwrite');
}

async function ensurePermission(handle: FileSystemFileHandle, mode: 'read' | 'readwrite'): Promise<boolean> {
  const h = handle as FileSystemFileHandle & PermissionCapableHandle;
  try {
    if (typeof h.queryPermission === 'function' && (await h.queryPermission({ mode })) === 'granted') {
      return true;
    }
    if (typeof h.requestPermission === 'function') {
      return (await h.requestPermission({ mode })) === 'granted';
    }
    // No permission API (older builds): let the read itself decide.
    return true;
  } catch {
    return false;
  }
}
