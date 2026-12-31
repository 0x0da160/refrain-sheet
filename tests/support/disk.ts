// SPDX-License-Identifier: MIT
/**
 * A file on a disk, as the browser's File System Access API shows it to the
 * app, and the browser's Save dialog: for tests of what happens to a file that
 * is saved, and of what the app says when it cannot be.
 */
import { vi } from 'vitest';

/** A file on a disk that answers each write with the next of `errors`, then takes it. */
export class Disk {
  bytes: Uint8Array;
  writes = 0;
  /** In how many parts the last write came. */
  parts = 0;
  /** How many times what it holds was read, which a look at its size and time is not. */
  reads = 0;
  errors: unknown[] = [];
  /** Whether the file can still be looked at. */
  isThere = true;
  /** What happens to the file right after a write, before the app can look at it. */
  afterWrite: (() => void) | null = null;
  /** What happens to it right after the app looked at it. */
  afterLook: (() => void) | null = null;
  /** How many looks still show the file as it was before it last changed, as a slow disk may. */
  lateLooks = 0;
  private changes = 0;
  private earlier: Uint8Array;

  constructor(
    readonly name: string,
    bytes: Uint8Array = new Uint8Array(0),
  ) {
    this.bytes = bytes;
    this.earlier = bytes;
  }

  get text(): string {
    return new TextDecoder().decode(this.bytes);
  }

  /** Another app writes `bytes`. */
  touch(bytes: Uint8Array): void {
    this.earlier = this.bytes;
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
      const isLate = this.lateLooks > 0;
      this.lateLooks -= isLate ? 1 : 0;
      const bytes = (isLate ? this.earlier : this.bytes).slice();
      const lastModified = this.changes - (isLate ? 1 : 0);
      const file = new File([bytes], this.name, { lastModified });
      this.afterLook?.();
      // jsdom's File has no way to read it.
      const arrayBuffer = async (): Promise<ArrayBufferLike> => {
        this.reads += 1;
        return bytes.buffer;
      };
      return Object.assign(file, { arrayBuffer });
    },
    createWritable: async () => {
      const parts: Uint8Array[] = [];
      return {
        write: async (data: Uint8Array) => {
          if (this.errors.length > 0) {
            throw this.errors.shift();
          }
          parts.push(data.slice());
        },
        // Only now the file has it, all at once.
        close: async () => {
          this.touch(new Uint8Array(Buffer.concat(parts)));
          this.parts = parts.length;
          this.writes += 1;
          this.afterWrite?.();
        },
      };
    },
  } as unknown as FileSystemFileHandle;
}

/** The error a browser answers with, by its name. */
export const refusal = (name: string, message = ''): DOMException => new DOMException(message, name);

/**
 * Give the browser a Save dialog that answers with `answers` in turn, the last
 * of them again and again: a file that is picked, or the error it fails with.
 */
export function withSaveDialog(...answers: Array<Disk | Error>) {
  const dialog = vi.fn(async (_options: { suggestedName: string }) => {
    const answer = answers.length > 1 ? answers.shift()! : answers[0];
    if (answer instanceof Disk) {
      return answer.handle;
    }
    throw answer;
  });
  vi.stubGlobal('showSaveFilePicker', dialog);
  return dialog;
}

/** Take what the page hands to the browser as downloads: their names, in order. */
export function takeDownloads(): string[] {
  const names: string[] = [];
  URL.createObjectURL = vi.fn(() => 'blob:fake');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download);
  });
  return names;
}

/** What `blob`, as one handed over for a download, holds: jsdom's own is read with its FileReader alone. */
export function bytesOfBlob(blob: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error!);
    reader.readAsArrayBuffer(blob);
  });
}
