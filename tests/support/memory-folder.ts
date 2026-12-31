// SPDX-License-Identifier: MIT
/**
 * A folder in memory, as the browser's folder picker hands one over: for
 * tests of commands that read the files of a folder, or write new ones into it.
 */
import { utf8 } from './helpers';

/**
 * A folder with the files `files`, by name, and one folder inside, `old.csv`.
 * `written` has what was written into it, and `failing` the names of files
 * that cannot be written.
 */
export function memoryFolder(name: string, files: Record<string, string>) {
  const entries = new Map(Object.entries(files).map(([file, text]) => [file, utf8(text)]));
  const written = new Map<string, string>();
  const failing = new Set<string>();
  const folder = {
    name,
    async *values() {
      yield { kind: 'directory' as const, name: 'old.csv' };
      for (const file of entries.keys()) {
        yield { kind: 'file' as const, name: file };
      }
    },
    async getFileHandle(file: string, options?: { create?: boolean }) {
      const bytes = entries.get(file);
      if (bytes) {
        return { getFile: async () => new File([bytes.slice()], file) } as unknown as FileSystemFileHandle;
      }
      if (file === 'old.csv') {
        throw new DOMException('a folder', 'TypeMismatchError');
      }
      if (!options?.create) {
        throw new DOMException('not found', 'NotFoundError');
      }
      return {
        createWritable: async () => ({
          write: async (data: Uint8Array) => {
            if (failing.has(file)) {
              throw new DOMException('The disk is full.', 'QuotaExceededError');
            }
            written.set(file, new TextDecoder().decode(data));
            entries.set(file, new Uint8Array(data));
          },
          close: async () => undefined,
        }),
      } as unknown as FileSystemFileHandle;
    },
    isSameEntry: async (other: unknown) => other === folder,
  };
  return { folder, written, entries, failing };
}
