// SPDX-License-Identifier: MIT
/**
 * Lists of files to pick from: one line for each, with its icon and a note at
 * the right. File > Open Recent… shows the recent ones in them, and opening a
 * `.zip` file the ones in it.
 */
import { t } from '../../app/i18n';
import type { PackedFileChoice, PackedFilePurpose } from '../../app/ports/packed-files-port';
import { choiceButton } from '../components/choice';
import { el } from '../dom';
import { tFormattedParagraph } from '../formatted-text';
import { fileIcon } from '../kind-icons';
import { shortFileSize } from '../status-bar/format';
import { atStart, dialogButton, openDialog } from './shared';

interface FileRow {
  name: string;
  note: string;
  onPick: () => void;
}

interface FileGroup {
  heading: string;
  rows: readonly FileRow[];
}

/** The lists of `groups`, each under its heading; an only one needs none. The first file has the focus. */
export function fileLists(groups: readonly FileGroup[]): HTMLElement[] {
  return groups.flatMap(({ heading, rows }, group) => {
    const list = el(
      'ul',
      { className: 'choice-list file-list' },
      rows.map(({ name, note, onPick }, row) =>
        el('li', {}, [
          choiceButton({
            name,
            note,
            icon: fileIcon(name),
            className: 'choice-line file-list-row',
            attrs: group === 0 && row === 0 ? { 'data-autofocus': 'true' } : {},
            onClick: onPick,
          }),
        ]),
      ),
    );
    if (groups.length === 1) {
      return [list];
    }
    const id = `file-list-${group}`;
    list.setAttribute('aria-labelledby', id);
    return [
      el('h3', { className: 'form-section-title file-list-heading', text: heading, attrs: { id } }),
      list,
    ];
  });
}

/** See `PackedFilesPort.choosePackedFiles`: the files of each folder under its name, and a button for all of them. */
export function choosePackedFiles(
  name: string,
  files: readonly PackedFileChoice[],
  purpose: PackedFilePurpose,
): Promise<number[] | null> {
  return openDialog<number[] | null>(t('dialog.packedFiles.title'), null, (body, buttons, close) => {
    const folders = new Map<string, FileRow[]>();
    for (const [i, file] of files.entries()) {
      const rows = folders.get(file.folder) ?? [];
      rows.push({ name: file.name, note: shortFileSize(file.size), onPick: () => close([i]) });
      folders.set(file.folder, rows);
    }
    body.append(
      tFormattedParagraph(`dialog.packedFiles.${purpose}`, { name, n: files.length }),
      ...fileLists([...folders].map(([folder, rows]) => ({ heading: folder || name, rows }))),
    );
    if (purpose === 'open') {
      const all = dialogButton(t('dialog.packedFiles.all'), false, false, () => close([...files.keys()]));
      buttons.append(atStart(all));
    }
    buttons.append(dialogButton(t('dialog.packedFiles.cancel'), false, false, () => close(null)));
  });
}
