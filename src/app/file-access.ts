// SPDX-License-Identifier: MIT
import { CODE_EXTENSIONS } from '../core/source/code-language';
import { SHEET_IMAGE_TYPES } from '../core/workbook/sheet/images';
import { isMinimalEdition } from './edition';

export interface OpenedFile {
  name: string;
  bytes: Uint8Array;
  /** Present only when the File System Access API provided a writable handle. */
  handle: FileSystemFileHandle | null;
  size: number;
  /**
   * The file exceeded the configured size limit, so its bytes were never read
   * into memory. The command layer reports it and skips loading.
   */
  tooLarge?: boolean;
  /** The file's modification time and size when it was read (see {@link FileStamp}). */
  stamp?: FileStamp;
}

/**
 * What a file looked like on disk at a known moment: enough to notice that
 * something else (another browser tab, another app) wrote it since.
 */
export interface FileStamp {
  lastModified: number;
  size: number;
}

export function sameFileStamp(a: FileStamp, b: FileStamp): boolean {
  return a.lastModified === b.lastModified && a.size === b.size;
}

/** The current stamp of `handle`'s file, or null when it cannot be read (deleted, permission). */
export async function readFileStamp(handle: FileSystemFileHandle): Promise<FileStamp | null> {
  try {
    const file = await handle.getFile();
    return { lastModified: file.lastModified, size: file.size };
  } catch {
    return null;
  }
}

type SaveMode = 'overwrite' | 'download';

export interface SaveOutcome {
  mode: SaveMode;
  /** Filename used for a download save. */
  downloadName?: string;
  /** The download is in the place of a file that could not be written. */
  fellBack: boolean;
  /** Handle obtained from a save picker, reusable for future saves. */
  handle?: FileSystemFileHandle;
}

/** Why a file could not be written, as far as the browser says. */
type WriteFailureReason =
  | 'not-permitted'
  | 'no-space'
  | 'in-use-or-read-only'
  | 'moved-or-deleted'
  | 'stopped-while-writing'
  | 'no-save-dialog'
  | 'unknown';

export interface WriteFailure {
  reason: WriteFailureReason;
  /** What the browser said, in its own words. */
  details: string;
}

/** What Chromium means by the error a write ends with. Every other error says nothing about the cause. */
const REASON_OF_ERROR: ReadonlyMap<string, WriteFailureReason> = new Map([
  ['NotAllowedError', 'not-permitted'],
  ['QuotaExceededError', 'no-space'],
  ['NoModificationAllowedError', 'in-use-or-read-only'],
  ['NotFoundError', 'moved-or-deleted'],
  ['AbortError', 'stopped-while-writing'],
]);

function failureOf(err: unknown, otherwise: WriteFailureReason): WriteFailure {
  return {
    reason: (err instanceof DOMException && REASON_OF_ERROR.get(err.name)) || otherwise,
    details: err instanceof Error ? err.message || err.name : String(err),
  };
}

interface FilePickerCapableWindow {
  showOpenFilePicker?: (options?: unknown) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options?: unknown) => Promise<FileSystemFileHandle>;
}

export function fileSystemAccessAvailable(): boolean {
  return typeof (globalThis as FilePickerCapableWindow).showOpenFilePicker === 'function';
}

/**
 * True when the browser has a Save dialog, where a file that does not exist
 * yet (a new document) is named and then written. Without it, saving such a
 * file downloads it.
 */
export function saveFilePickerAvailable(): boolean {
  return typeof (globalThis as FilePickerCapableWindow).showSaveFilePicker === 'function';
}

/**
 * Read a file's bytes into memory, enforcing the size limit first. When the
 * file is larger than `maxSize` its bytes are never read; the returned entry
 * is flagged `tooLarge` so the caller can report it without allocating.
 */
export async function readFileObject(
  file: File,
  handle: FileSystemFileHandle | null,
  maxSize: number,
): Promise<OpenedFile> {
  if (file.size > maxSize) {
    return { name: file.name, bytes: new Uint8Array(0), handle, size: file.size, tooLarge: true };
  }
  const buffer = await file.arrayBuffer();
  return {
    name: file.name,
    bytes: new Uint8Array(buffer),
    handle,
    size: file.size,
    stamp: { lastModified: file.lastModified, size: file.size },
  };
}

/**
 * The file types the open chooser offers by default. `.rsf` is the current
 * spreadsheet format; `.rcsv` is the legacy name, still accepted so existing
 * files open (then re-save as `.rsf`). `.jsonl` and `.ndjson` open as a table,
 * as `.csv` and `.tsv` do. `.xlsx` imports as a new `.rsf` tab;
 * Markdown, JSON, YAML and text files, and those of code, settings and logs,
 * open in their editors (see `FileOpening.openFile`).
 */
function openableAccept(): string {
  return isMinimalEdition()
    ? '.csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain'
    : `.csv,.tsv,.txt,.jsonl,.ndjson,.rsf,.rcsv,.xlsx,.json,.md,.markdown,.yaml,.yml,${CODE_EXTENSIONS.join(',')},text/csv,text/tab-separated-values,text/plain,text/markdown,application/json,application/jsonl,application/x-ndjson,application/yaml,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`;
}

/**
 * The extensions of an `accept` list in the File System Access form the
 * native open dialog takes. MIME entries are left out: the dialog filters by
 * extension, and the fallback chooser's MIME entries cover the same files.
 */
function openPickerTypes(accept: string): Array<{ accept: Record<string, string[]> }> {
  const extensions = accept
    .split(',')
    .map((part) => part.trim())
    .filter((part) => /^\.[a-z0-9]+$/i.test(part));
  return extensions.length > 0 ? [{ accept: { 'application/octet-stream': extensions } }] : [];
}

/**
 * Ask the user to pick one or more files. Uses the File System Access API
 * when available (so saves can overwrite the original file); otherwise falls
 * back to a hidden <input type="file"> element. The configured size limit is
 * enforced before any file's bytes are read into memory. `accept` narrows
 * both choosers' file types (default: every type the app opens).
 */
export async function pickFiles(doc: Document, maxSize: number, accept?: string): Promise<OpenedFile[]> {
  const picker = (globalThis as FilePickerCapableWindow).showOpenFilePicker;
  if (typeof picker === 'function') {
    const types = openPickerTypes(accept ?? openableAccept());
    let handles: FileSystemFileHandle[];
    try {
      // The same extensions as the fallback chooser, so both filter alike.
      // The browser adds "All files" itself, so every file stays reachable.
      handles = await picker.call(globalThis, { multiple: true, ...(types.length > 0 ? { types } : {}) });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return [];
      }
      throw err;
    }
    const out: OpenedFile[] = [];
    for (const handle of handles) {
      out.push(await readFileObject(await handle.getFile(), handle, maxSize));
    }
    return out;
  }
  return new Promise((resolve, reject) => {
    const input = doc.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = accept ?? openableAccept();
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const files = Array.from(input.files ?? []);
      input.remove();
      Promise.all(files.map((f) => readFileObject(f, null, maxSize))).then(resolve, reject);
    });
    input.addEventListener('cancel', () => {
      input.remove();
      resolve([]);
    });
    doc.body.appendChild(input);
    input.click();
  });
}

/**
 * Ask the user to pick one picture (Insert > Image…): its bytes, `'too-large'`
 * when it is over `maxSize` (never read), or null when nothing was picked.
 * A plain file input, since a picture is copied into the document and never
 * saved back.
 */
export function pickImageFile(doc: Document, maxSize: number): Promise<Uint8Array | 'too-large' | null> {
  return new Promise((resolve, reject) => {
    const input = doc.createElement('input');
    input.type = 'file';
    input.accept = `.png,.jpg,.jpeg,.gif,.bmp,.webp,.svg,${SHEET_IMAGE_TYPES.join(',')}`;
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) {
        resolve(null);
      } else if (file.size > maxSize) {
        resolve('too-large');
      } else {
        file.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)), reject);
      }
    });
    input.addEventListener('cancel', () => {
      input.remove();
      resolve(null);
    });
    doc.body.appendChild(input);
    input.click();
  });
}

/**
 * The media type a download of `name` is given. Safari on an iPhone or iPad
 * adds a type's own extension to a name that ends in another one (`.txt` sent
 * as CSV was saved as `.txt.csv`), and may open what it can show itself (text,
 * a picture, a PDF) over the app instead of saving it. So only the files of
 * other spreadsheet apps are given their own type, and all else is just a file.
 */
function downloadType(name: string): string {
  if (/\.csv$/i.test(name)) return 'text/csv';
  if (/\.tsv$/i.test(name)) return 'text/tab-separated-values';
  if (/\.xlsx$/i.test(name)) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return 'application/octet-stream';
}

/**
 * Give the browser `bytes` to download as the file `name`. That is all this
 * knows: whether the file arrives, and where, only the browser does.
 */
export function downloadBytes(doc: Document, name: string, bytes: Uint8Array): void {
  // Copy into a fresh ArrayBuffer-backed view so the Blob never sees a
  // SharedArrayBuffer-typed buffer.
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const blob = new Blob([copy], { type: downloadType(name) });
  const url = URL.createObjectURL(blob);
  const anchor = doc.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.style.display = 'none';
  doc.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Whether `handle` is a file this browser can write. Without one, a save is a download. */
export function isWritable(handle: FileSystemFileHandle | null): handle is FileSystemFileHandle {
  return handle !== null && typeof handle.createWritable === 'function';
}

/**
 * Make `bytes` all that the file of `handle` holds. The browser writes them to
 * a file beside it, which takes its place once it is complete, so that a write
 * that fails leaves the file as it was.
 */
async function overwrite(handle: FileSystemFileHandle, bytes: Uint8Array): Promise<void> {
  // Copied before the file is opened: when there is no memory for it, nothing was begun.
  const copy = bytes.slice();
  const writable = await handle.createWritable();
  await writable.write(copy);
  await writable.close();
}

/** Make `bytes` all that the file of `handle` holds. Resolves to null once they are written, or to why they are not. */
export async function writeThrough(
  handle: FileSystemFileHandle,
  bytes: Uint8Array,
): Promise<WriteFailure | null> {
  try {
    await overwrite(handle, bytes);
    return null;
  } catch (err) {
    return failureOf(err, 'unknown');
  }
}

/**
 * Save bytes to the file of `handle`, or as a download when there is none or
 * it cannot be written. The outcome reports which mode actually happened, so
 * the caller never treats a download as an in-place overwrite. A tab's own
 * file is saved by `src/app/commands/save-file.ts` instead, which asks what to
 * do when it cannot be written.
 */
export async function saveBytes(
  doc: Document,
  name: string,
  bytes: Uint8Array,
  handle: FileSystemFileHandle | null,
): Promise<SaveOutcome> {
  if (isWritable(handle)) {
    try {
      await overwrite(handle, bytes);
      return { mode: 'overwrite', fellBack: false, handle };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      // NotAllowedError, SecurityError, quota problems, etc.: fall back.
      downloadBytes(doc, name, bytes);
      return { mode: 'download', downloadName: name, fellBack: true };
    }
  }
  downloadBytes(doc, name, bytes);
  return { mode: 'download', downloadName: name, fellBack: false };
}

const SAVE_PICKER_TYPES = {
  rsf: [
    {
      description: 'Refrain Sheet (RSF)',
      accept: { 'application/octet-stream': ['.rsf'] },
    },
  ],
  csv: [
    {
      description: 'CSV',
      accept: { 'text/csv': ['.csv'] },
    },
  ],
  tsv: [
    {
      description: 'TSV',
      accept: { 'text/tab-separated-values': ['.tsv'] },
    },
  ],
  jsonl: [
    {
      description: 'JSON Lines',
      accept: { 'application/jsonl': ['.jsonl', '.ndjson'] },
    },
  ],
  xlsx: [
    {
      description: 'Excel Workbook',
      accept: {
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
      },
    },
  ],
  json: [
    {
      description: 'JSON',
      accept: { 'application/json': ['.json'] },
    },
  ],
  html: [
    {
      description: 'HTML',
      accept: { 'text/html': ['.html'] },
    },
  ],
  markdown: [
    {
      description: 'Markdown',
      accept: { 'text/markdown': ['.md', '.markdown'] },
    },
  ],
  yaml: [
    {
      description: 'YAML',
      accept: { 'application/yaml': ['.yaml', '.yml'] },
    },
  ],
  text: [
    {
      description: 'Text',
      accept: { 'text/plain': ['.txt', ...CODE_EXTENSIONS] },
    },
  ],
  png: [
    {
      description: 'PNG',
      accept: { 'image/png': ['.png'] },
    },
  ],
  svg: [
    {
      description: 'SVG',
      accept: { 'image/svg+xml': ['.svg'] },
    },
  ],
} as const;

/** A kind of file the save picker can be asked for. */
export type SavePickerKind = keyof typeof SAVE_PICKER_TYPES;

/**
 * Open the "Save as" file picker and return the chosen file handle, WITHOUT
 * writing anything yet. This calls `showSaveFilePicker`, which the browser
 * only permits while a user activation (a click, key press, …) is active, so
 * it MUST be invoked synchronously from the user-gesture handler — before any
 * `await` for compression, a dialog transition, a worker request, or a
 * timeout, all of which discard the activation. Awaiting the returned promise
 * afterwards is fine; only the *call* has to happen inside the gesture.
 *
 * Resolves to `null` when the File System Access API is unavailable (for
 * example a `file://` page), so the caller can encode and then fall back to a
 * download. Rejects with `AbortError` when the user cancels the picker.
 */
export function requestSaveHandle(name: string, kind: SavePickerKind): Promise<FileSystemFileHandle | null> {
  const picker = (globalThis as FilePickerCapableWindow).showSaveFilePicker;
  if (typeof picker !== 'function') {
    return Promise.resolve(null);
  }
  return picker.call(globalThis, {
    suggestedName: name,
    types: SAVE_PICKER_TYPES[kind],
  }) as Promise<FileSystemFileHandle | null>;
}

/**
 * Why {@link requestSaveHandle} rejected with `err`, or null when the user
 * cancelled. A browser refuses to open its Save dialog when no click or key
 * press is fresh, or when an organization forbids writing files.
 */
export function pickerRefusal(err: unknown): WriteFailure | null {
  return err instanceof DOMException && err.name === 'AbortError' ? null : failureOf(err, 'no-save-dialog');
}

/**
 * Save to a user-chosen location. Where the File System Access API save
 * picker exists, the user picks the destination and the returned handle is
 * reported for reuse; otherwise this falls back to a download (the original
 * file is never overwritten). AbortError (user cancelled) is rethrown.
 *
 * Note: this calls the picker *after* being invoked, so it is only safe from
 * flows with no async work before the save. Flows that compress or show a
 * dialog first must instead acquire the handle up front with
 * {@link requestSaveHandle} and then write through {@link saveBytes}.
 */
export async function saveBytesAs(
  doc: Document,
  name: string,
  bytes: Uint8Array,
  kind: SavePickerKind,
): Promise<SaveOutcome> {
  const picker = (globalThis as FilePickerCapableWindow).showSaveFilePicker;
  if (typeof picker === 'function') {
    const handle = await picker.call(globalThis, {
      suggestedName: name,
      types: SAVE_PICKER_TYPES[kind],
    });
    await overwrite(handle, bytes);
    return { mode: 'overwrite', fellBack: false, handle };
  }
  downloadBytes(doc, name, bytes);
  return { mode: 'download', downloadName: name, fellBack: false };
}
