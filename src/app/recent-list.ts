// SPDX-License-Identifier: MIT
/**
 * The recent files as they are listed (File > Open Recent…, the home screen,
 * Settings): those on this device and those in Google Drive, which are kept
 * apart (`recent-files.ts`, `recent-drive-files.ts`).
 */
import type { RecentFileChoice } from './ports/ui-port';
import { clearRecentDriveFiles, listRecentDriveFiles, removeRecentDriveFile } from './recent-drive-files';
import { clearRecentFiles, listRecentFiles, removeRecentFile } from './recent-files';

/** Marks a Drive file among the ids the lists hand back. */
const DRIVE_ID_PREFIX = 'drive:';

/** The Drive file id in a list's `id`, or null for a file on this device. */
export function driveFileIdOf(id: string): string | null {
  return id.startsWith(DRIVE_ID_PREFIX) ? id.slice(DRIVE_ID_PREFIX.length) : null;
}

/** Newest first within each place: on this device, then (with `withDrive`) in Google Drive. */
export async function recentFileChoices(withDrive: boolean): Promise<RecentFileChoice[]> {
  const entries = await listRecentFiles();
  const driveEntries = withDrive ? listRecentDriveFiles() : [];
  return [
    ...entries.map(({ id, name, openedAt, handle }) => ({
      ...{ id, name, openedAt },
      where: 'device' as const,
      isPickedAgain: handle === null,
    })),
    ...driveEntries.map(({ fileId, name, openedAt }) => ({
      ...{ id: `${DRIVE_ID_PREFIX}${fileId}`, name, openedAt },
      where: 'drive' as const,
      isPickedAgain: false,
    })),
  ];
}

/** Take one file off the lists; the file itself stays as it is. */
export async function forgetRecentFile(id: string): Promise<void> {
  const fileId = driveFileIdOf(id);
  if (fileId === null) {
    await removeRecentFile(id);
  } else {
    removeRecentDriveFile(fileId);
  }
}

/** Empty both lists. */
export async function forgetAllRecentFiles(): Promise<void> {
  await clearRecentFiles();
  clearRecentDriveFiles();
}
