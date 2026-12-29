// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The dialog before an XLSX export, and the list of what a conversion changed. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import {
  XLSX_EDIT_LOSSES,
  XLSX_EXPORT_LOSSES,
  XLSX_IMPORT_LOSSES,
} from '../../../src/core/interchange/xlsx/losses';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';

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

  it('asks where changes go that the .xlsx file cannot take', async () => {
    const rows = [{ what: 'Comments: not saved', count: 2, where: 'S!B2' }];
    const question = { name: '<b>.xlsx', reason: 'part', rows, losesPassword: false } as const;
    const buttons = (): Array<string | null> =>
      [...dialog().querySelectorAll('.dialog-buttons button')].map((button) => button.textContent);

    const part = new Dialogs().chooseXlsxSave(question);
    expect(dialog().querySelector('tbody')?.textContent).toBe('Comments: not saved2S!B2');
    expect(dialog().textContent).toContain('<b>.xlsx');
    expect(dialog().querySelector('.callout-warning')).toBeNull();
    press(t('dialog.xlsxSave.xlsx'));
    expect(await part).toBe('xlsx');

    const cancelled = new Dialogs().chooseXlsxSave(question);
    press(t('dialog.xlsxSave.cancel'));
    expect(await cancelled).toBeNull();

    // Nothing can go into the file: that choice is not offered.
    const moved = new Dialogs().chooseXlsxSave({ ...question, reason: 'moved', losesPassword: true });
    expect(dialog().querySelector('.callout-warning')?.textContent).toContain('password');
    expect(buttons()).toEqual([t('dialog.xlsxSave.cancel'), t('dialog.xlsxSave.rsf')]);
    press(t('dialog.xlsxSave.rsf'));
    expect(await moved).toBe('rsf');

    const odd = new Dialogs().chooseXlsxSave({ ...question, reason: 'odd', rows: [] });
    expect(dialog().querySelector('table')).toBeNull();
    expect(buttons()).toHaveLength(2);
    press(t('dialog.xlsxSave.rsf'));
    expect(await odd).toBe('rsf');
  });

  it('has words for everything that can be lost, in both languages', () => {
    for (const language of ['en', 'ja'] as const) {
      setLocale(language);
      for (const key of [
        ...XLSX_IMPORT_LOSSES.map((kind) => `xlsxLoss.${kind}`),
        ...XLSX_EXPORT_LOSSES.map((kind) => `xlsxExportLoss.${kind}`),
        ...XLSX_EDIT_LOSSES.map((kind) => `xlsxEditLoss.${kind}`),
      ]) {
        expect(t(key), key).not.toBe(key);
      }
    }
  });
});
