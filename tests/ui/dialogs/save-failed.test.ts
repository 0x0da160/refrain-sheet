// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The dialog of a save that could not write its file
 * (src/ui/dialogs/save-failed.ts): what it claims, what it offers, and that
 * closing it changes nothing.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import type { AfterFailedSave, FailedSave } from '../../../src/app/ports/ui-port';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';

const locale = getLocale();

beforeEach(() => {
  setLocale('en');
  shimDialogElement();
});

afterEach(() => {
  setLocale(locale);
  document.querySelectorAll('dialog').forEach((d) => d.remove());
});

function open(failed: Partial<FailedSave> = {}) {
  const answer = new Dialogs().chooseAfterFailedSave({
    of: 'tab',
    name: 'a.csv',
    reason: 'no-space',
    details: 'In the words of the browser.',
    original: 'unchanged',
    next: ['retry', 'saveAs'],
    ...failed,
  });
  const dialog = document.querySelector('dialog')!;
  const buttonsIn = (part: string): HTMLButtonElement[] => [
    ...dialog.querySelectorAll<HTMLButtonElement>(`${part} button`),
  ];
  return {
    answer,
    dialog,
    title: dialog.querySelector('.dialog-title')!.textContent,
    text: dialog.querySelector('.dialog-body')!.textContent!,
    footer: buttonsIn('.dialog-buttons'),
    download: buttonsIn('.dialog-body')[0],
  };
}

describe('the dialog of a save that could not write its file', () => {
  it('says that the original has not changed only when that was seen', () => {
    const unchanged = t('dialog.saveFailed.unchanged');
    expect(open().text).toContain(unchanged);
    for (const original of ['unknown', null] as const) {
      document.querySelector('dialog')!.remove();
      const { text } = open({ original });
      expect(text).not.toContain(unchanged);
      expect(text).toContain(t('dialog.saveFailed.kept'));
    }
  });

  it('says what trying again does to a file that holds something else than was written', () => {
    const { title, text } = open({ reason: 'size-differs', original: 'overwritten' });
    expect(title).toBe('Could Not Overwrite "a.csv"');
    expect(text).toContain(
      'Your changes are still in this tab. Trying again replaces what the file holds now.',
    );
    // A key pressed by chance does not do it.
    expect(document.activeElement?.textContent).toBe('Keep Editing');
  });

  it('speaks of overwriting only when there was a file to overwrite', () => {
    expect(open({ original: 'unknown' }).title).toBe('Could Not Overwrite "a.csv"');
    document.querySelector('dialog')!.remove();
    expect(open({ original: null }).title).toBe('Could Not Save "a.csv"');
  });

  it.each([
    ['export', 'Could Not Export "a.csv"', '「a.csv」を書き出せませんでした', 'もう一度書き出す'],
    ['extra', 'Could Not Save "a.csv"', '「a.csv」を保存できませんでした', 'もう一度保存'],
  ] as const)('speaks of an %s in the words of its command, and of no changes', (of, en, ja, again) => {
    const labels = () => [...document.querySelectorAll('.dialog-buttons button')].map((b) => b.textContent);
    const { title, text } = open({ of, original: null });
    expect(title).toBe(en);
    expect(text).not.toContain(t('dialog.saveFailed.kept'));
    expect(labels()).toEqual(['Save As…', 'Cancel', 'Try Again']);
    document.querySelector('dialog')!.remove();
    setLocale('ja');
    expect(open({ of, original: null }).title).toBe(ja);
    expect(labels()).toEqual(['名前を付けて保存…', 'キャンセル', again]);
  });

  it('gives the words of the browser when they are all that is known', () => {
    expect(open().text).not.toContain('In the words of the browser.');
    document.querySelector('dialog')!.remove();
    expect(open({ reason: 'unknown' }).text).toContain('In the words of the browser.');
  });

  it('shows a name and an error with formatting marks in them as they are', () => {
    const { title, text, dialog } = open({
      name: '**a** `b`.csv',
      reason: 'unknown',
      details: '**not** `this`',
    });
    expect(title).toBe('Could Not Overwrite "**a** `b`.csv"');
    expect(text).toContain('**not** `this`');
    expect(dialog.querySelectorAll('code, kbd')).toHaveLength(0);
  });

  it.each([
    [
      ['retry', 'saveAs'],
      ['Save As…', 'Keep Editing', 'Try Again'],
    ],
    [['saveAs'], ['Keep Editing', 'Save As…']],
    [['retry'], ['Keep Editing', 'Try Again']],
  ] as const)('puts the best of %j at the end, with the focus', (next, labels) => {
    const { footer } = open({ next });
    expect(footer.map((button) => button.textContent)).toEqual(labels);
    const last = footer[footer.length - 1];
    expect(last.classList.contains('primary')).toBe(true);
    expect(footer.filter((button) => button.hasAttribute('data-autofocus'))).toEqual([last]);
    expect(footer.filter((button) => button.classList.contains('button-start'))).toEqual(
      footer.slice(0, labels.length - 2),
    );
  });

  it('answers with the button that was pressed', async () => {
    const press = async (find: (opened: ReturnType<typeof open>) => HTMLButtonElement) => {
      const opened = open();
      find(opened).click();
      return opened.answer;
    };
    const answers: AfterFailedSave[] = [
      await press(({ footer }) => footer[0]),
      await press(({ footer }) => footer[1]),
      await press(({ footer }) => footer[2]),
      await press(({ download }) => download),
    ];
    expect(answers).toEqual(['saveAs', 'keep', 'retry', 'download']);
  });

  it('keeps the changes when it is closed with Escape', async () => {
    const { answer, dialog } = open();
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(await answer).toBe('keep');
  });
});
