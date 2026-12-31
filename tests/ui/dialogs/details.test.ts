// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Small dialog and panel behaviors: the conditional format panel says what
 * is missing only after a change, the Number Format panel starts with the
 * display language's currency, a confirmation with three buttons opens
 * at medium width so they fit one row (D-50), and a setting of the file that
 * its format cannot hold says so without being unfolded.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';

const FAILED_SAVE = {
  of: 'tab',
  name: 'a.csv',
  reason: 'no-space',
  details: '',
  original: 'unchanged',
  next: ['retry', 'saveAs'],
} as const;

function dialogButton(dialog: HTMLElement, label: string): HTMLButtonElement {
  const button = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!button) {
    throw new Error(`button "${label}" not found`);
  }
  return button;
}

describe('dialog and panel details', () => {
  const locale = getLocale();

  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    shimDialogElement();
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
    ['saving over a Google Drive file changed there', (d: Dialogs) => d.confirmChangedOnDrive('a.csv')],
    ['a file that could not be written', (d: Dialogs) => d.chooseAfterFailedSave(FAILED_SAVE)],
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
    ['timezone', (d: Dialogs, lostIn: 'xlsx' | 'text' | null) => d.chooseTimezone('UTC', lostIn)],
    [
      'displayLanguage',
      (d: Dialogs, lostIn: 'xlsx' | 'text' | null) => d.chooseDisplayLanguage('en', lostIn),
    ],
  ] as const)(
    'says at once that closing the file loses its %s, and folds that the file keeps it',
    (name, open) => {
      for (const lostIn of ['xlsx', 'text', null] as const) {
        void open(new Dialogs(), lostIn);
        const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!;
        const inView = dialog.querySelector('.callout-warning .callout-body')?.textContent;
        const folded = dialog.querySelector('details.dialog-help .dialog-note')?.textContent;
        expect([inView, folded]).toEqual(
          lostIn
            ? [t(`dialog.fileSetting.lost.${lostIn}`), undefined]
            : [undefined, t(`dialog.${name}.help`)],
        );
        dialog.remove();
      }
    },
  );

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

  it('offers a Date kind whose codes are listed as the date they draw, and applies a number format with that code', async () => {
    setLocale('ja');
    const promise = new Dialogs().chooseNumberFormat(null, null, { sample: 46372, language: 'ja' });
    const popover = document.querySelector<HTMLElement>('.number-format-popover')!;
    const kind = popover.querySelector<HTMLSelectElement>('#format-number-kind')!;
    const dateSelect = popover.querySelector<HTMLSelectElement>('#format-number-date')!;
    const decimals = popover.querySelector<HTMLInputElement>('#format-number-decimals')!;
    const preview = popover.querySelector('output.number-format-preview')!;
    expect(dateSelect.disabled).toBe(true);
    kind.value = 'date';
    kind.dispatchEvent(new Event('change'));
    expect(dateSelect.disabled).toBe(false);
    expect(decimals.disabled).toBe(true);
    // The Japanese display starts with the slash code; each choice shows the cell's date.
    expect(dateSelect.value).toBe('yyyy/mm/dd');
    expect(Array.from(dateSelect.options, (o) => o.textContent)).toContain('2026/12/16 水（yyyy/mm/dd ddd）');
    expect(popover.querySelector(`label[for="${preview.id}"]`)!.textContent).toBe(
      t('dialog.numberFormat.preview'),
    );
    expect(preview.textContent).toBe('2026/12/16');
    dateSelect.value = 'dddd';
    dateSelect.dispatchEvent(new Event('change'));
    expect(preview.textContent).toBe('水曜日');
    dialogButton(popover, t('dialog.numberFormat.apply')).click();
    expect(await promise).toEqual({
      action: 'apply',
      format: { kind: 'number', decimals: 0, thousands: false, dateFormat: 'dddd' },
    });
  });

  it('preselects a date format, keeps a code the list does not offer, and previews today without a date', async () => {
    setLocale('en');
    const current = { kind: 'number' as const, decimals: 0, thousands: false, dateFormat: 'dd.mm.yyyy' };
    const promise = new Dialogs().chooseNumberFormat(current, null, { sample: null, language: 'en' });
    const popover = document.querySelector<HTMLElement>('.number-format-popover')!;
    expect(popover.querySelector<HTMLSelectElement>('#format-number-kind')!.value).toBe('date');
    const dateSelect = popover.querySelector<HTMLSelectElement>('#format-number-date')!;
    expect(dateSelect.value).toBe('dd.mm.yyyy');
    expect(dateSelect.options).toHaveLength(9);
    const preview = popover.querySelector('output.number-format-preview')!;
    expect(popover.querySelector(`label[for="${preview.id}"]`)!.textContent).toBe(
      t('dialog.numberFormat.previewToday'),
    );
    expect(preview.textContent).toMatch(/^\d{2}\.\d{2}\.\d{4}$/);
    popover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await promise;
  });

  it('starts a new date format with the dash code in English', async () => {
    setLocale('en');
    const promise = new Dialogs().chooseNumberFormat(null);
    const popover = document.querySelector<HTMLElement>('.number-format-popover')!;
    expect(popover.querySelector<HTMLSelectElement>('#format-number-date')!.value).toBe('yyyy-mm-dd');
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
