// SPDX-License-Identifier: MIT
/**
 * Writes one file, to the place the user picks or over the file of a tab. When
 * that fails, the user is asked what to do, and the answer is carried out with
 * the bytes that were made. A file is never downloaded in the place of one that
 * could not be written unless that is the answer: it would leave a copy where
 * nobody asked for one.
 */
import {
  checkWritten,
  downloadBytes,
  failureOf,
  isWritable,
  pickerRefusal,
  readFileStamp,
  requestSaveHandle,
  sameFileStamp,
  saveFilePickerAvailable,
  writeThrough,
  type FileStamp,
  type SavePickerKind,
  type WriteFailure,
} from '../file-access';
import type { FailedSave, FileDialogsPort } from '../ports/ui-port';

/** Where a file goes. */
export interface WriteTarget {
  /** The file, or null when there is none to write: it is then downloaded. */
  handle: FileSystemFileHandle | null;
  /** The kind of file the browser's Save dialog offers, when another one is picked. */
  kind: SavePickerKind;
  /** Why there is no file, when the browser refused to ask where to save it. */
  refusal?: WriteFailure;
  /**
   * For the file of a tab, how it looked just before it was written, or null
   * when it could not be read. Left out for a file that was just picked.
   */
  before?: FileStamp | null;
}

/** What is written. */
interface FileToWrite {
  /** The name suggested for a file that is picked, and given to a download. */
  name: string;
  bytes: Uint8Array;
  /** What the file is, which the words of the question depend on. */
  of: FailedSave['of'];
  /** Whether the file is read again once it is written: one that then holds something else was not written. */
  isReadBack?: boolean;
  /** Looks at the file again before another try; null when it must be left as it is. */
  recheck?: (to: WriteTarget) => Promise<WriteTarget | null>;
  /** Told of every write that failed, before the user is asked about it. */
  onFailure?: (failed: FailedSave) => void;
}

/** Where the bytes went. */
export type Written =
  | {
      mode: 'overwrite';
      name: string;
      handle: FileSystemFileHandle;
      /** How the file looked once it was written, or null when it could not be looked at. */
      stamp: FileStamp | null;
      /** Whether the file was read again, and holds exactly these bytes. */
      isChecked: boolean;
    }
  /** Handed to the browser. `isInstead`: in the place of a file that could not be written. */
  | { mode: 'download'; name: string; isInstead: boolean };

export interface WriteDeps {
  dom: Document;
  ui: Pick<FileDialogsPort, 'chooseAfterFailedSave'>;
}

/**
 * A file the user picks in the browser's Save dialog, which suggests `name`;
 * null when they cancelled. The browser opens it only while a click or key
 * press is fresh, so call this before any slow `await` where that is possible.
 * When it refuses, the user hears of it once the bytes are made: the question
 * is answered with a click, which lets them pick after all.
 */
export async function pickFile(name: string, kind: SavePickerKind): Promise<WriteTarget | null> {
  try {
    return { handle: await requestSaveHandle(name, kind), kind };
  } catch (err) {
    const refusal = pickerRefusal(err);
    return refusal && { handle: null, kind, refusal };
  }
}

/** Write `file` to `to`. Null when it failed and the user left it at that. */
export async function writeOrAsk(
  deps: WriteDeps,
  to: WriteTarget,
  file: FileToWrite,
): Promise<Written | null> {
  const result = await writeOnce(deps.dom, to, file);
  return 'reason' in result ? askWhatNext(deps, to, file, result) : result;
}

/**
 * Write a file made from what is open, such as an export, to one the user
 * picks (see {@link pickFile} for when to call it). Null when they cancelled,
 * or when it failed and they left it at that.
 */
export async function writeCopy(
  deps: WriteDeps,
  file: { name: string; bytes: Uint8Array; of: 'export' | 'extra' },
  kind: SavePickerKind,
): Promise<Written | null> {
  const to = await pickFile(file.name, kind);
  return to && writeOrAsk(deps, to, file);
}

async function writeOnce(
  dom: Document,
  { handle, refusal }: WriteTarget,
  file: FileToWrite,
): Promise<Written | WriteFailure> {
  if (refusal) {
    return refusal;
  }
  if (!isWritable(handle)) {
    return startDownload(dom, file, false);
  }
  const failure = await writeThrough(handle, file.bytes);
  if (failure) {
    return failure;
  }
  const checked = await checkWritten(handle, file.bytes, file.isReadBack ?? false);
  return 'reason' in checked
    ? checked
    : { mode: 'overwrite', name: handle.name, handle, stamp: checked.stamp, isChecked: checked.isRead };
}

function startDownload(
  dom: Document,
  { name, bytes }: FileToWrite,
  isInstead: boolean,
): Written | WriteFailure {
  try {
    downloadBytes(dom, name, bytes);
    return { mode: 'download', name, isInstead };
  } catch (err) {
    return failureOf(err, 'unknown');
  }
}

/** Ask what to do about a write that ended with `failure`, and do it. */
async function askWhatNext(
  deps: WriteDeps,
  to: WriteTarget,
  file: FileToWrite,
  failure: WriteFailure,
): Promise<Written | null> {
  const now = to.handle && (await readFileStamp(to.handle));
  const failed = failedSave(to, file, failure, now);
  file.onFailure?.(failed);
  switch (await deps.ui.chooseAfterFailedSave(failed)) {
    case 'download': {
      const result = startDownload(deps.dom, file, true);
      return 'reason' in result ? askWhatNext(deps, to, file, result) : result;
    }
    case 'saveAs': {
      // Nothing is awaited before the browser's Save dialog, which the click just made allows.
      const other = await pickFile(file.name, to.kind);
      return other && writeOrAsk(deps, other, file);
    }
    case 'retry': {
      // The user has just been told what this write left in the file, so only a later change is asked about.
      const known = failed.original === 'overwritten' ? { ...to, before: now } : to;
      const again = file.recheck ? await file.recheck(known) : known;
      return again && writeOrAsk(deps, again, file);
    }
    default:
      return null;
  }
}

/** What the user is told of a write that failed, and offered to do about it. `now`: how its file looks. */
function failedSave(
  { handle, refusal, before }: WriteTarget,
  { name, of }: FileToWrite,
  why: WriteFailure,
  now: FileStamp | null,
): FailedSave {
  // A file that can still be read is not gone, whatever name the browser gives the error.
  const reason = why.reason === 'moved-or-deleted' && now ? 'unknown' : why.reason;
  const canPick = saveFilePickerAvailable();
  const next: Array<'retry' | 'saveAs'> = [];
  // The same again helps neither a file that is gone nor one that was never picked.
  if (!canPick || (!refusal && reason !== 'moved-or-deleted')) {
    next.push('retry');
  }
  if (canPick) {
    next.push('saveAs');
  }
  const failed = { of, reason, details: why.details, next };
  if (before === undefined) {
    return { ...failed, name: handle?.name ?? name, original: null };
  }
  if (reason === 'size-differs' || reason === 'differs') {
    return { ...failed, name, original: 'overwritten' };
  }
  const isUnchanged = !!before && !!now && sameFileStamp(before, now);
  return { ...failed, name, original: isUnchanged ? 'unchanged' : 'unknown' };
}
