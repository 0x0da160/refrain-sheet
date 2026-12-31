// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** What is asked before a CSV file that takes much memory is opened (src/ui/dialogs/large-open.ts). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';

const locale = getLocale();

beforeEach(() => {
  setLocale('en');
  shimDialogElement();
});

afterEach(() => {
  setLocale(locale);
  document.querySelectorAll('dialog').forEach((dialog) => dialog.remove());
});

function ask(unsaved: number) {
  const answer = new Dialogs().confirmLargeOpen({ name: 'log.csv', size: 1502, memory: '9.4', unsaved });
  const dialog = document.querySelector('dialog')!;
  return {
    answer,
    dialog,
    title: dialog.querySelector('.dialog-title')!.textContent,
    text: dialog.querySelector('.dialog-body')!.textContent!,
    buttons: [...dialog.querySelectorAll<HTMLButtonElement>('.dialog-buttons button')],
  };
}

describe('the question before a CSV file that takes much memory', () => {
  it('says how large the file is and how much memory it takes', () => {
    const { title, text } = ask(0);
    expect(title).toBe('Open "log.csv"?');
    expect(text).toContain('This file is 1,502 MB.');
    expect(text).toContain('about 9.4 GB of memory');
  });

  it('only opens or cancels when nothing can be lost', async () => {
    const { answer, text, buttons } = ask(0);
    expect(text).toContain(t('dialog.largeOpen.closed'));
    expect(text).not.toContain('unsaved');
    expect(buttons.map((button) => button.textContent)).toEqual(['Cancel', 'Open']);
    buttons[1].click();
    expect(await answer).toBe('open');
  });

  it.each([
    ['Open Without Saving', 'open'],
    ['Cancel', 'cancel'],
    ['Save and Open', 'saveAndOpen'],
  ] as const)('says what can be lost while files have changes, and offers "%s"', async (label, chosen) => {
    const { answer, text, buttons } = ask(2);
    expect(text).toContain('unsaved changes in the open files would be lost');
    expect(text).toContain('Files with unsaved changes: 2.');
    expect(buttons).toHaveLength(3);
    // Enter saves what could be lost.
    expect(document.activeElement).toBe(buttons[2]);
    buttons.find((button) => button.textContent === label)!.click();
    expect(await answer).toBe(chosen);
  });

  it('opens nothing when it is closed', async () => {
    const { answer, dialog } = ask(2);
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    dialog.close();
    expect(await answer).toBe('cancel');
  });
});
