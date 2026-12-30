// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The dialog of Edit > Lines > Insert Numbers… (`src/ui/dialogs/insert-numbers.ts`):
 * what it shows of the numbers, and what it answers. How a text is counted on
 * is in `tests/core/source/numbering.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';

function open(count: number, lineStarts = false) {
  const texts = new Dialogs().chooseNumbers({ count, lineStarts });
  const dialog = document.querySelector('dialog')!;
  const field = (id: string): HTMLInputElement => dialog.querySelector<HTMLInputElement>(`#${id}`)!;
  const type = (id: string, value: string): void => {
    field(id).value = value;
    field(id).dispatchEvent(new Event('input', { bubbles: true }));
  };
  const button = (key: string): HTMLButtonElement =>
    [...dialog.querySelectorAll('button')].find((each) => each.textContent === t(key))!;
  const status = (): string => dialog.querySelector('[role="status"]')!.textContent;
  return { texts, dialog, type, button, status };
}

describe('the Insert Numbers dialog', () => {
  const locale = getLocale();

  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    shimDialogElement();
  });

  afterEach(() => setLocale(locale));

  it('counts from 1, shows what goes in, and gives a text for each place', async () => {
    const { texts, button, status } = open(12);
    expect(status()).toBe('Goes in: 1, 2, 3 … 12');
    button('numbers.insert').click();
    expect(await texts).toEqual(Array.from({ length: 12 }, (_, i) => String(i + 1)));
  });

  it('follows what is typed', async () => {
    const { texts, type, button, status } = open(3);
    type('numbers-first', 'No.08');
    type('numbers-step', '2');
    expect(status()).toBe('Goes in: No.08, No.10, No.12');
    button('numbers.insert').click();
    expect(await texts).toEqual(['No.08', 'No.10', 'No.12']);
  });

  it('asks for a number where there is none', async () => {
    const { texts, type, button, status } = open(3);
    type('numbers-first', 'No.');
    expect(status()).toBe(t('numbers.noNumber'));
    expect(button('numbers.insert').disabled).toBe(true);
    button('numbers.cancel').click();
    expect(await texts).toBeNull();
  });

  it('says where they go', () => {
    expect(open(3).dialog.textContent).toContain('at each of the 3 cursors');
    document.body.textContent = '';
    expect(open(1200, true).dialog.textContent).toContain('at the start of each of the 1,200 lines');
  });
});
