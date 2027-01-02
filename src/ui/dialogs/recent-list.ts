// SPDX-License-Identifier: MIT
/** The recent files with a way to take each off the list: in Open Recent, and in Settings > Files. */
import { formatShortDateTime, t } from '../../app/i18n';
import type { RecentFileChoice } from '../../app/ports/ui-port';
import { forgetAllRecentFiles, forgetRecentFile, recentFileChoices } from '../../app/recent-list';
import { clearChildren, el } from '../dom';
import { fileLists, type FileGroup } from './file-list';
import { confirmDialog, dialogButton } from './shared';

/** When a file of the list was last opened or saved. */
export const lastUsed = (at: number): string => t('recentFiles.usedAt', { when: formatShortDateTime(at) });

const cancel = (): string => t('dialog.recentFiles.cancel');

export function confirmClearRecent(): Promise<boolean> {
  return confirmDialog({
    title: t('dialog.clearRecent.title'),
    message: t('dialog.clearRecent.message'),
    confirm: t('dialog.clearRecent.ok'),
    cancel: cancel(),
  });
}

function confirmForget(name: string): Promise<boolean> {
  return confirmDialog({
    title: t('dialog.forgetRecent.title', { name }),
    message: t('dialog.forgetRecent.message'),
    confirm: t('dialog.forgetRecent.ok'),
    cancel: cancel(),
  });
}

/**
 * The rows of `entries`, files on this device and in Google Drive apart.
 * `onPick` opens one; without it the rows only tell. `forget` takes one off
 * the list once the user has confirmed.
 */
export function recentFileGroups(
  entries: readonly RecentFileChoice[],
  forget: (id: string) => Promise<void>,
  onPick?: (id: string) => void,
): FileGroup[] {
  return (['device', 'drive'] as const)
    .map((where) => ({
      heading: t(`dialog.recentFiles.${where}`),
      rows: entries
        .filter((entry) => entry.where === where)
        .map(({ id, name, openedAt }) => ({
          name,
          note: lastUsed(openedAt),
          onPick: onPick && (() => onPick(id)),
          remove: {
            label: t('dialog.recentFiles.forget', { name }),
            run: async () => {
              if (await confirmForget(name)) await forget(id);
            },
          },
        })),
    }))
    .filter(({ rows }) => rows.length > 0);
}

/** Settings > Files: what is on the list now, each file with its delete button, and a button for all of them. */
export function recentFilesSetting(): HTMLElement {
  const box = el('div', { className: 'form-stack recent-files-setting' });
  const fill = async (): Promise<void> => {
    const entries = await recentFileChoices(true);
    clearChildren(box);
    if (entries.length === 0) {
      box.append(el('p', { className: 'dialog-note', text: t('dialog.settings.recentNone') }));
      return;
    }
    const forget = async (id: string): Promise<void> => {
      await forgetRecentFile(id);
      await fill();
    };
    const clear = dialogButton(t('dialog.recentFiles.clear'), false, false, async () => {
      if (await confirmClearRecent()) {
        await forgetAllRecentFiles();
        await fill();
      }
    });
    box.append(...fileLists(recentFileGroups(entries, forget)), clear);
  };
  void fill();
  return box;
}
