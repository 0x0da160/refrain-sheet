// SPDX-License-Identifier: MIT
/**
 * Whether this browser lists the files opened in it, to open them again from
 * the home screen and File > Open Recent…. On unless turned off in Settings.
 * While it is off nothing is listed and nothing is added; what was listed
 * before is kept, and shown again when it is turned back on.
 */
import { safeStorageGet, safeStorageRemove, safeStorageSet } from '../storage';

const KEY = 'refrain-csv-html.recentFiles';

export function getRecentFilesKept(): boolean {
  return safeStorageGet(KEY) !== '0';
}

export function setRecentFilesKept(kept: boolean): void {
  if (kept) {
    safeStorageRemove(KEY);
  } else {
    safeStorageSet(KEY, '0');
  }
}
