// SPDX-License-Identifier: MIT
/**
 * Files the operating system hands the installed hosted app: a double-click
 * on a CSV once the person has made Refrain Sheet its default app, or Open
 * With. The hosted build's web app manifest names the file types
 * (`file_handlers` in scripts/lib/pwa.mjs); the browser then queues each
 * launch's files on `window.launchQueue` until the page takes them, so none is
 * lost however late the app starts. The offline file:// build declares no
 * file types and never reaches this module (the shell checks __HOSTED_PWA__),
 * so its bundle carries none of it (`npm run check:dist` asserts that).
 */
import { readFileObject, type OpenedFile } from './file-access';
import { t } from './i18n';
import { getMaxFileSize } from './settings';

/** The part of a launch this module reads (WICG File Handling, `LaunchParams`). */
export interface LaunchParamsLike {
  readonly files?: readonly FileSystemHandle[];
}

/** The part of `window.launchQueue` this module uses (injectable for tests). */
export interface LaunchQueueLike {
  setConsumer(consumer: (params: LaunchParamsLike) => void): void;
}

/** The part of `Commands` that opens files: the same path as File > Open and a drop. */
export interface LaunchedFileOpener {
  openFiles(files: OpenedFile[]): Promise<void>;
  notify(text: string, kind: 'info' | 'warn' | 'error'): void;
}

/**
 * The browser's launch queue, or null where there is none: Firefox, Safari,
 * and Chromium on a phone, where an installed app cannot be given files.
 */
export function launchQueueOf(target: object): LaunchQueueLike | null {
  const queue = (target as { launchQueue?: unknown }).launchQueue;
  return typeof queue === 'object' &&
    queue !== null &&
    typeof (queue as LaunchQueueLike).setConsumer === 'function'
    ? (queue as LaunchQueueLike)
    : null;
}

/**
 * Open launched files as tabs. Each keeps its handle, as a dropped file does,
 * so it joins File > Open Recent and Save writes back to it once the browser
 * allows writing. A file that cannot be read is reported and the rest still open.
 */
export async function openLaunchedFiles(
  handles: FileSystemFileHandle[],
  opener: LaunchedFileOpener,
): Promise<void> {
  const files: OpenedFile[] = [];
  const maxSize = getMaxFileSize();
  for (const handle of handles) {
    try {
      files.push(await readFileObject(await handle.getFile(), handle, maxSize));
    } catch (err) {
      opener.notify(
        t('notify.openFailed', {
          name: handle.name,
          error: err instanceof Error ? err.message : String(err),
        }),
        'error',
      );
    }
  }
  await opener.openFiles(files);
}

/**
 * Take the files of every launch from `queue` and open them through
 * `opener`, one launch after another and in the order the files were given.
 * A launch with no file (the app opened from its icon) and any folder are
 * ignored. Returns false when the browser has no launch queue.
 */
export function installLaunchFiles(queue: LaunchQueueLike | null, opener: LaunchedFileOpener): boolean {
  if (!queue) {
    return false;
  }
  let previous: Promise<void> = Promise.resolve();
  queue.setConsumer((params) => {
    const handles = (params.files ?? []).filter(
      (handle): handle is FileSystemFileHandle => handle.kind === 'file',
    );
    if (handles.length === 0) {
      return;
    }
    const next = previous.then(() => openLaunchedFiles(handles, opener));
    // A launch that fails is reported and does not hold up the next one.
    previous = next.catch((err: unknown) => console.error(err));
  });
  return true;
}
