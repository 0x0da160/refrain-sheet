// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Confirmation dialogs must default to the safe (non-destructive) action so
 * a reflexive Enter press never loses data (issue #295). `Dialogs.confirm()`
 * backs Delete Rows, Delete Columns, and the non-CSV open prompt; it now
 * autofocuses Cancel and gives the affirmative button `primary` styling,
 * matching `confirmDeleteSheet`/`confirmRangeMoveOverwrite`/
 * `confirmReplaceAllWorkbook`. `confirmUnrepresentable` previously inverted
 * this relative to its sibling `confirmUndecodableEdit`; it now matches too.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { getSuppressHistoryCapWarning, setSuppressHistoryCapWarning } from '../../../src/app/settings';
import { MAX_RSF_HISTORY_SNAPSHOTS } from '../../../src/core/rsf/codec';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';

describe('confirmation dialogs default to the safe action', () => {
  const locale = getLocale();

  beforeEach(() => {
    setLocale('en');
    shimDialogElement();
  });

  afterEach(() => {
    setLocale(locale);
    document.querySelectorAll('dialog').forEach((d) => d.remove());
  });

  it('autofocuses Cancel and styles OK as primary in Dialogs.confirm()', async () => {
    const promise = new Dialogs().confirm('Delete rows', 'Delete 3 rows?', 'Delete', 'Cancel');
    const dialog = document.querySelector('dialog')!;
    const buttons = dialog.querySelectorAll<HTMLButtonElement>('.dialog-buttons button');
    expect(buttons).toHaveLength(2);

    const [cancelButton, okButton] = buttons;
    expect(cancelButton.textContent).toBe('Cancel');
    expect(cancelButton.hasAttribute('data-autofocus')).toBe(true);
    expect(cancelButton.classList.contains('primary')).toBe(false);

    expect(okButton.textContent).toBe('Delete');
    expect(okButton.hasAttribute('data-autofocus')).toBe(false);
    expect(okButton.classList.contains('primary')).toBe(true);

    okButton.click();
    expect(await promise).toBe(true);
  });

  it('autofocuses Cancel and styles Continue as primary in confirmUnrepresentable, matching confirmUndecodableEdit', async () => {
    const promise = new Dialogs().confirmUnrepresentable('Shift-JIS', [{ row: 0, col: 0, chars: ['€'] }]);
    const dialog = document.querySelector('dialog')!;
    const buttons = dialog.querySelectorAll<HTMLButtonElement>('.dialog-buttons button');
    expect(buttons).toHaveLength(2);

    const [cancelButton, continueButton] = buttons;
    expect(cancelButton.hasAttribute('data-autofocus')).toBe(true);
    expect(cancelButton.classList.contains('primary')).toBe(false);

    expect(continueButton.hasAttribute('data-autofocus')).toBe(false);
    expect(continueButton.classList.contains('primary')).toBe(true);

    cancelButton.click();
    expect(await promise).toBe(false);
  });

  it('names the cells of confirmJsonlTypeChange as the formula bar does, with Cancel focused', async () => {
    const promise = new Dialogs().confirmJsonlTypeChange([
      { row: 1, col: 2 },
      { row: 4, col: 0 },
    ]);
    const dialog = document.querySelector('dialog')!;
    expect(dialog.textContent).toContain('C2, A5');
    const [cancelButton, saveButton] = dialog.querySelectorAll<HTMLButtonElement>('.dialog-buttons button');
    expect(cancelButton.hasAttribute('data-autofocus')).toBe(true);
    saveButton.click();
    expect(await promise).toBe(true);
  });

  it('counts the versions a save deletes in confirmHistoryCapExceeded, and Cancel keeps it asking', async () => {
    setSuppressHistoryCapWarning(false);
    const promise = new Dialogs().confirmHistoryCapExceeded('sales.rsf', 20, 3);
    const dialog = document.querySelector('dialog')!;
    expect(dialog.textContent).toContain(
      '"sales.rsf" keeps up to 20 version(s). Saving deletes 3 old version(s), oldest first. This cannot be undone.',
    );
    expect([...dialog.querySelectorAll('.fmt-path')].map((path) => path.textContent)).toEqual([
      'File > This File > File Version History…',
      'File > Settings…',
    ]);
    dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked = true;

    const [cancelButton] = dialog.querySelectorAll<HTMLButtonElement>('.dialog-buttons button');
    expect(cancelButton.hasAttribute('data-autofocus')).toBe(true);
    cancelButton.click();
    expect(await promise).toBe(false);
    expect(getSuppressHistoryCapWarning()).toBe(false);
  });

  it('does not say where to raise the limit in confirmHistoryCapExceeded when it is the highest', async () => {
    const promise = new Dialogs().confirmHistoryCapExceeded('sales.rsf', MAX_RSF_HISTORY_SNAPSHOTS, 1);
    const dialog = document.querySelector('dialog')!;
    expect(dialog.textContent).not.toContain(t('dialog.historyCapExceeded.where'));

    dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked = true;
    dialog.querySelectorAll<HTMLButtonElement>('.dialog-buttons button')[1].click();
    expect(await promise).toBe(true);
    expect(getSuppressHistoryCapWarning()).toBe(true);
    setSuppressHistoryCapWarning(false);
  });
});
