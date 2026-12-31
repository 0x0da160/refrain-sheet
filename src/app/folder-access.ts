// SPDX-License-Identifier: MIT
/**
 * Folders for Run Steps on Several Files (knowledge/formats/csv-check-sheets.md,
 * decision 10): every CSV file in a folder the user picks, read one at a
 * time, and a folder the results are written into as new files. Split CSV
 * File… writes into one too. A file that is already there is never replaced.
 * Only browsers with the File System Access API's folder picker (Chrome, Edge)
 * can do this; elsewhere files are picked one by one and the results are
 * downloaded.
 */
import { replaceContent } from './file-access';

/** A file or folder in a folder (the part of `FileSystemHandle` used here). */
interface FolderEntry {
  readonly kind: 'file' | 'directory';
  readonly name: string;
}

/** A folder the user picked (the part of `FileSystemDirectoryHandle` used here). */
export interface PickedFolder {
  readonly name: string;
  values(): AsyncIterable<FolderEntry>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileSystemFileHandle>;
  isSameEntry(other: PickedFolder): Promise<boolean>;
}

interface FolderPickerWindow {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<PickedFolder>;
}

/** A file to run steps on: its name, and its bytes read when needed (`tooLarge` past the size limit, never read). */
export interface BatchInputFile {
  name: string;
  read(): Promise<Uint8Array | 'tooLarge'>;
}

/** The CSV files a folder holds, by the endings Open offers for one. */
const CSV_NAME = /\.(csv|tsv)$/i;

/** True when the browser can pick a folder. */
export function folderPickerAvailable(): boolean {
  return typeof (globalThis as FolderPickerWindow).showDirectoryPicker === 'function';
}

/**
 * Ask the user to pick a folder: to read (`read`) or to write the results in
 * (`readwrite`, which the browser asks permission for). Null when cancelled.
 */
export async function pickFolder(mode: 'read' | 'readwrite'): Promise<PickedFolder | null> {
  const picker = (globalThis as FolderPickerWindow).showDirectoryPicker;
  if (typeof picker !== 'function') {
    return null;
  }
  try {
    return await picker.call(globalThis, { mode });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }
}

/** The CSV files directly in `folder` (not in the folders inside it), by name. */
export async function csvFilesIn(folder: PickedFolder, maxSize: number): Promise<BatchInputFile[]> {
  const files: BatchInputFile[] = [];
  for await (const entry of folder.values()) {
    if (entry.kind !== 'file' || !CSV_NAME.test(entry.name)) {
      continue;
    }
    const name = entry.name;
    files.push({
      name,
      read: async () => {
        const file = await (await folder.getFileHandle(name)).getFile();
        return file.size > maxSize ? 'tooLarge' : new Uint8Array(await file.arrayBuffer());
      },
    });
  }
  return files.sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

/** `name` as systems see it that take upper and lower case for the same. */
const sameName = (name: string): string => name.normalize('NFC').toLowerCase();

/** The first of `names` that a file or folder in `folder` already has; null when none has. */
export async function firstNameIn(folder: PickedFolder, names: readonly string[]): Promise<string | null> {
  const taken = new Set<string>();
  for await (const { name } of folder.values()) {
    taken.add(sameName(name));
  }
  return names.find((name) => taken.has(sameName(name))) ?? null;
}

/**
 * Write `bytes` as a new file `name` in `folder`. A file (or folder) of that
 * name already there is left as it is: `exists`, and nothing is written.
 */
export async function writeNewFile(
  folder: PickedFolder,
  name: string,
  bytes: Uint8Array,
): Promise<'written' | 'exists'> {
  try {
    await folder.getFileHandle(name);
    return 'exists';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TypeMismatchError') {
      return 'exists'; // a folder of that name
    }
    if (!(err instanceof DOMException && err.name === 'NotFoundError')) {
      throw err;
    }
  }
  const handle = await folder.getFileHandle(name, { create: true });
  await replaceContent(handle, bytes);
  return 'written';
}
