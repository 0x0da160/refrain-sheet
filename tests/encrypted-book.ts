// SPDX-License-Identifier: MIT
/**
 * Fixtures shared by the tests that open and encrypt `.rsf` files through
 * `Commands`: a one-sheet workbook, plain or encrypted under `PASSWORD`, and
 * stand-ins for the file it is read from and written to.
 */
import { vi } from 'vitest';
import type { UiPort } from '../src/app/commands';
import type { OpenedFile } from '../src/app/file-access';
import { unpackRsfJsonText } from '../src/core/workbook/rsf-codec';
import { RsfDocument } from '../src/core/workbook/rsf-document';
import {
  type Argon2Params,
  createRsfEncryptedContainer,
  defaultRsfEncryptionDeps,
} from '../src/core/workbook/rsf-encryption';

/** A tiny Argon2id cost, so a test encrypts in milliseconds. */
const SMALL: Argon2Params = { memoryKiB: 8, passes: 1, lanes: 1 };
export const PASSWORD = 'correct horse battery';
/** The text in the workbook's first cell; an encrypted file must not contain it. */
export const MARKER = 'Q3 revenue 4200';

/** A UI port whose dialogs are spies that answer nothing, except the overrides. */
export function spyUi(overrides: Partial<UiPort> = {}): UiPort {
  const spies = new Map<PropertyKey, unknown>();
  return new Proxy(overrides, {
    get(target, key) {
      if (key in target) {
        return target[key as keyof UiPort];
      }
      if (!spies.has(key)) {
        spies.set(key, vi.fn());
      }
      return spies.get(key);
    },
  }) as unknown as UiPort;
}

/** The one-sheet workbook `book.rsf`, as plain `.rsf` bytes. */
export function plainBook(): Uint8Array {
  return RsfDocument.fromSheetValues('book.rsf', [
    { name: 'Budget', rows: [[MARKER, '4200']], columnCount: 2 },
  ]).toBytes();
}

/** The same workbook, encrypted under `PASSWORD` at the `SMALL` cost. */
export async function encryptedBook(): Promise<Uint8Array> {
  const text = unpackRsfJsonText(plainBook());
  if (text === null) {
    throw new Error('the fixture is not a plain .rsf file');
  }
  const created = await createRsfEncryptedContainer(
    new TextEncoder().encode(text),
    PASSWORD,
    defaultRsfEncryptionDeps(),
    SMALL,
  );
  return created.bytes;
}

export function openedFile(
  name: string,
  bytes: Uint8Array,
  handle: FileSystemFileHandle | null = null,
): OpenedFile {
  return { name, bytes, handle, size: bytes.length };
}

/** A file handle over `current`: reads return its bytes, and each write replaces them and is recorded. */
export function fileHandle(current: { bytes: Uint8Array }, writes: Uint8Array[]): FileSystemFileHandle {
  return {
    getFile: async () => new File([current.bytes.slice()], 'book.rsf', { lastModified: 1 }),
    createWritable: async () => ({
      write: async (data: Uint8Array) => {
        writes.push(data);
        current.bytes = data;
      },
      close: async () => undefined,
    }),
  } as unknown as FileSystemFileHandle;
}

/** Whether `text`, UTF-8 encoded, appears anywhere in `haystack`. */
export function contains(haystack: Uint8Array, text: string): boolean {
  const needle = new TextEncoder().encode(text);
  for (let start = 0; start + needle.length <= haystack.length; start++) {
    if (needle.every((byte, i) => haystack[start + i] === byte)) {
      return true;
    }
  }
  return false;
}
