// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** Data > Compare Two Files…: a file for each side, open ones or files from the device. */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { OpenedFile } from '../../../src/app/file-access';
import { t } from '../../../src/app/i18n';
import type { CompareFilesInput } from '../../../src/app/ports/ui-port';
import { chooseFilesToCompare } from '../../../src/ui/dialogs/compare-files';
import { shimDialogElement } from '../../support/dialog-shim';

beforeAll(shimDialogElement);
afterEach(() => {
  document.body.textContent = '';
});

const file = (name: string): OpenedFile =>
  ({ name, bytes: new Uint8Array(), size: 0, handle: null }) as unknown as OpenedFile;

function setup(input: Partial<CompareFilesInput> = {}) {
  const answer = chooseFilesToCompare({
    tabs: [
      { id: 't1', name: 'a.csv' },
      { id: 't2', name: 'b.csv' },
    ],
    left: null,
    right: 't2',
    pickFiles: () => Promise.resolve([]),
    ...input,
  });
  const dialog = document.querySelector('dialog')!;
  const [left, right] = [...dialog.querySelectorAll('select')];
  const button = (label: string): HTMLButtonElement =>
    [...dialog.querySelectorAll('button')].find(
      (node) => (node.getAttribute('aria-label') ?? node.textContent) === label,
    )!;
  return { answer, left, right, button };
}

const chosen = (select: HTMLSelectElement): string => select.selectedOptions[0].textContent;

describe('chooseFilesToCompare', () => {
  it('starts with the file in front on the right, and waits for the other', async () => {
    const { answer, left, right, button } = setup();
    expect([chosen(left), chosen(right)]).toEqual([t('compareFiles.none'), 'b.csv']);
    const compare = button(t('compareFiles.compare'));
    expect(compare.disabled).toBe(true);
    left.value = 'tab:t1';
    left.dispatchEvent(new Event('change'));
    expect(compare.disabled).toBe(false);
    compare.click();
    expect(await answer).toEqual({ left: { tabId: 't1' }, right: { tabId: 't2' } });
  });

  it('takes one file from the device for its side', async () => {
    const picked = file('c.csv');
    const { answer, left, right, button } = setup({ pickFiles: () => Promise.resolve([picked]) });
    button(t('compareFiles.leftPick')).click();
    await vi.waitFor(() => expect(chosen(left)).toBe('c.csv'));
    expect(chosen(right)).toBe('b.csv');
    button(t('compareFiles.compare')).click();
    expect(await answer).toEqual({ left: { file: picked }, right: { tabId: 't2' } });
  });

  it('fills both sides with two files picked at once, the earlier on the left', async () => {
    const { answer, left, right, button } = setup({
      pickFiles: () => Promise.resolve([file('plan_v2.csv'), file('plan_v1.csv')]),
    });
    button(t('compareFiles.rightPick')).click();
    await vi.waitFor(() => expect([chosen(left), chosen(right)]).toEqual(['plan_v1.csv', 'plan_v2.csv']));
    button(t('compareFiles.cancel')).click();
    expect(await answer).toBeNull();
  });
});
