// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The list of the files in a `.zip` file: by folder, one press for each, and all of them at once. */
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale, t } from '../../../src/app/i18n';
import type { PackedFileChoice } from '../../../src/app/ports/packed-files-port';
import { choosePackedFiles } from '../../../src/ui/dialogs/file-list';
import { shimDialogElement } from '../../support/dialog-shim';

const FILES: PackedFileChoice[] = [
  { folder: '', name: 'orders.csv', size: 12 },
  { folder: '2026/01', name: 'items.csv', size: 2048 },
  { folder: '', name: 'notes.txt', size: 3 * 1024 * 1024 },
];

beforeEach(() => {
  setLocale('en');
  document.body.replaceChildren();
  shimDialogElement();
});

const texts = (selector: string): Array<string | null> =>
  Array.from(document.querySelectorAll(selector), (element) => element.textContent);
const button = (label: string): HTMLButtonElement | undefined =>
  Array.from(document.querySelectorAll('button')).find((element) => element.textContent === label);

describe('the files in a .zip file', () => {
  it('stand under their folders with their sizes, and a press gives that one', async () => {
    const choice = choosePackedFiles('x.zip', FILES, 'open');
    expect(texts('.file-list-heading')).toEqual(['x.zip', '2026/01']);
    expect(texts('.file-list-row .choice-name')).toEqual(['orders.csv', 'notes.txt', 'items.csv']);
    expect(texts('.file-list-row .choice-note')).toEqual(['12 bytes', '3.0 MB', '2.0 KB']);
    document.querySelectorAll<HTMLButtonElement>('.file-list-row')[2].click();
    expect(await choice).toEqual([1]);
  });

  it('need no heading in one folder, and can all be opened', async () => {
    const choice = choosePackedFiles('x.zip', [FILES[0], FILES[2]], 'open');
    expect(texts('.file-list-heading')).toEqual([]);
    button(t('dialog.packedFiles.all'))!.click();
    expect(await choice).toEqual([0, 1]);
  });

  it('are picked one at a time to be compared', async () => {
    const choice = choosePackedFiles('x.zip', FILES, 'compare');
    expect(button(t('dialog.packedFiles.all'))).toBeUndefined();
    button(t('dialog.packedFiles.cancel'))!.click();
    expect(await choice).toBeNull();
  });
});
