// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The dialog before an XLSX export, and the list of what a conversion changed. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import { XLSX_EXPORT_LOSSES, XLSX_IMPORT_LOSSES } from '../../src/core/interchange/xlsx/losses';
import { Dialogs } from '../../src/ui/dialogs';
import { shimDialogElement } from '../dialog-shim';

const dialog = (): HTMLDialogElement => document.querySelector<HTMLDialogElement>('dialog')!;
const press = (label: string): void =>
  [...dialog().querySelectorAll('button')].find((button) => button.textContent === label)!.click();

describe('XLSX dialogs', () => {
  const locale = getLocale();
  beforeEach(() => {
    setLocale('en');
    shimDialogElement();
  });
  afterEach(() => {
    setLocale(locale);
    document.querySelectorAll('dialog').forEach((d) => d.remove());
  });

  it('keeps formulas unless told otherwise', async () => {
    const kept = new Dialogs().chooseExportXlsx('book.rsf', true);
    expect(dialog().textContent).toContain('book.rsf');
    expect(dialog().querySelector('input')?.checked).toBe(false);
    press(t('dialog.exportXlsx.ok'));
    expect(await kept).toEqual({ values: false });

    const replaced = new Dialogs().chooseExportXlsx('book.rsf', true);
    dialog().querySelector('input')!.checked = true;
    press(t('dialog.exportXlsx.ok'));
    expect(await replaced).toEqual({ values: true });

    const cancelled = new Dialogs().chooseExportXlsx('book.rsf', true);
    press(t('dialog.exportXlsx.cancel'));
    expect(await cancelled).toBeNull();
  });

  it('asks nothing about formulas for a CSV file, which has none', async () => {
    const choice = new Dialogs().chooseExportXlsx('data.csv', false);
    expect(dialog().querySelector('input')).toBeNull();
    press(t('dialog.exportXlsx.ok'));
    expect(await choice).toEqual({ values: false });
  });

  it('lists what a conversion changed, as text', async () => {
    const closed = new Dialogs().showLossReport({
      title: 'Title',
      message: '**Point**. More.',
      rows: [{ what: 'Charts: left out', count: 1234, where: "'<b>'!B2" }],
    });
    const cells = [...dialog().querySelectorAll('tbody th, tbody td')].map((cell) => cell.textContent);
    expect(cells).toEqual(['Charts: left out', '1,234', "'<b>'!B2"]);
    expect(dialog().querySelector('b')).toBeNull();
    press(t('lossReport.close'));
    await closed;
  });

  it('has words for everything that can be lost, in both languages', () => {
    for (const language of ['en', 'ja'] as const) {
      setLocale(language);
      for (const key of [
        ...XLSX_IMPORT_LOSSES.map((kind) => `xlsxLoss.${kind}`),
        ...XLSX_EXPORT_LOSSES.map((kind) => `xlsxExportLoss.${kind}`),
      ]) {
        expect(t(key), key).not.toBe(key);
      }
    }
  });
});
