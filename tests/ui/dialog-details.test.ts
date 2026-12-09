// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Small dialog and panel behaviors: the conditional format panel says what
 * is missing only after a change, the Number Format panel starts with the
 * display language's currency, and a confirmation with three buttons opens
 * at medium width so they fit one row (D-50).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import { Dialogs } from '../../src/ui/dialogs';

function dialogButton(dialog: HTMLElement, label: string): HTMLButtonElement {
  const button = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!button) {
    throw new Error(`button "${label}" not found`);
  }
  return button;
}

describe('dialog and panel details', () => {
  const locale = getLocale();

  // jsdom does not implement <dialog>.showModal(); the shim only needs to
  // make the element "open" so its content is queryable (see branding.test.ts).
  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    const proto = HTMLDialogElement.prototype as unknown as {
      showModal?: () => void;
      close?: () => void;
    };
    if (typeof proto.showModal !== 'function') {
      proto.showModal = function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
      };
      proto.close = function (this: HTMLDialogElement) {
        this.removeAttribute('open');
        this.dispatchEvent(new Event('close'));
      };
    }
  });

  afterEach(() => {
    setLocale(locale);
    document.querySelectorAll('.side-panel').forEach((n) => n.remove());
  });

  it('says nothing is missing in the conditional format panel until something was changed', async () => {
    const dialogs = new Dialogs();
    const promise = dialogs.chooseConditionalFormat({ rangeLabel: 'A1:A20', existing: null });
    const panel = document.querySelector<HTMLElement>('.side-panel')!;
    const error = panel.querySelector('.dialog-error')!;
    expect(error.textContent).toBe('');
    expect(dialogButton(panel, t('dialog.conditionalFormat.apply')).disabled).toBe(true);

    const value = panel.querySelector<HTMLInputElement>('input[type="text"]')!;
    value.value = '1';
    value.dispatchEvent(new Event('input', { bubbles: true }));
    expect(error.textContent).toBe('');
    value.value = '';
    value.dispatchEvent(new Event('input', { bubbles: true }));
    expect(error.textContent).toBe(t('dialog.conditionalFormat.incomplete'));

    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await promise;
  });

  it.each([
    ['closing with unsaved changes', (d: Dialogs) => d.confirmUnsaved(['a.csv'])],
    ['saving over a file changed elsewhere', (d: Dialogs) => d.confirmChangedOnDisk('a.csv')],
  ] as const)('opens the three-button confirmation for %s at medium width', async (_, open) => {
    const promise = open(new Dialogs());
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!;
    expect(dialog.dataset.size).toBe('md');
    expect(dialog.querySelectorAll('button:not(.dialog-close)').length).toBeGreaterThanOrEqual(3);
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    dialog.close();
    await promise;
  });

  it.each([
    ['en', '$'],
    ['ja', '¥'],
  ] as const)(
    'starts the Number Format popover with the currency of the %s display language',
    async (lang, symbol) => {
      setLocale(lang);
      const dialogs = new Dialogs();
      const promise = dialogs.chooseNumberFormat(null);
      const popover = document.querySelector<HTMLElement>('.number-format-popover')!;
      expect(popover.querySelector<HTMLInputElement>('#format-number-symbol')!.value).toBe(symbol);
      popover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await promise;
    },
  );

  it('previews the selected cell in the chosen Number Format as the fields change', async () => {
    setLocale('en');
    const promise = new Dialogs().chooseNumberFormat(
      { kind: 'number', decimals: 2, thousands: false },
      1234.567,
    );
    const popover = document.querySelector<HTMLElement>('.number-format-popover')!;
    const preview = popover.querySelector('output.number-format-preview')!;
    const label = popover.querySelector(`label[for="${preview.id}"]`)!;
    expect(label.textContent).toBe(t('dialog.numberFormat.preview'));
    expect(preview.textContent).toBe('1234.57');
    const thousands = popover.querySelector<HTMLInputElement>('#format-number-thousands')!;
    thousands.checked = true;
    thousands.dispatchEvent(new Event('change'));
    expect(preview.textContent).toBe('1,234.57');
    const kind = popover.querySelector<HTMLSelectElement>('#format-number-kind')!;
    kind.value = 'currency';
    kind.dispatchEvent(new Event('change'));
    expect(preview.textContent).toBe('$1,234.57');
    popover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await promise;
  });

  it('previews an example number when the selected cell holds none', async () => {
    setLocale('en');
    const promise = new Dialogs().chooseNumberFormat(
      { kind: 'percent', decimals: 1, thousands: false },
      null,
    );
    const popover = document.querySelector<HTMLElement>('.number-format-popover')!;
    const preview = popover.querySelector('output.number-format-preview')!;
    expect(popover.querySelector(`label[for="${preview.id}"]`)!.textContent).toBe(
      t('dialog.numberFormat.previewExample'),
    );
    expect(preview.textContent).toBe('12.5%');
    popover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await promise;
  });
});
