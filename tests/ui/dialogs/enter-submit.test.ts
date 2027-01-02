// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Enter-to-submit consistency across single-line dialog inputs (issue #297).
 * `promptSheetName`/`promptMoveTarget`/`promptGoToCell` already wired Enter
 * explicitly; the Number Format, Conditional Format, and Settings dialogs did
 * not, so pressing Enter in their text/number inputs silently did nothing.
 * All six now share `submitOnEnter` (`src/ui/dialogs/shared.ts`).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { clampMaxFileSize, miBToBytes } from '../../../src/app/settings';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';

function enter(el: Element): void {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
}

describe('Enter submits single-line dialog inputs', () => {
  const locale = getLocale();

  beforeEach(() => {
    setLocale('en');
    shimDialogElement();
  });

  afterEach(() => {
    setLocale(locale);
    document.querySelectorAll('dialog').forEach((d) => d.remove());
    document.querySelectorAll('.side-panel').forEach((d) => d.remove());
  });

  it('submits the Number Format popover from the decimals input', async () => {
    const promise = new Dialogs().chooseNumberFormat(null);
    const panel = document.querySelector('.number-format-popover')!;
    const decimals = panel.querySelector<HTMLInputElement>('#format-number-decimals')!;
    decimals.value = '3';
    decimals.dispatchEvent(new Event('input', { bubbles: true }));

    enter(decimals);

    const result = await promise;
    expect(result).toMatchObject({ action: 'apply', format: { kind: 'number', decimals: 3 } });
    expect(document.querySelector('.number-format-popover')).toBeNull();
  });

  it('does not submit while the Enter that opened it is still held down', () => {
    void new Dialogs().chooseNumberFormat(null);
    const decimals = document.querySelector<HTMLInputElement>('#format-number-decimals')!;
    decimals.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }),
    );
    expect(document.querySelector('.number-format-popover')).not.toBeNull();
    enter(decimals);
    expect(document.querySelector('.number-format-popover')).toBeNull();
  });

  it('submits the Number Format popover from the currency symbol input', async () => {
    const promise = new Dialogs().chooseNumberFormat(null);
    const panel = document.querySelector('.number-format-popover')!;
    const kind = panel.querySelector<HTMLSelectElement>('#format-number-kind')!;
    kind.value = 'currency';
    kind.dispatchEvent(new Event('change', { bubbles: true }));
    const symbol = panel.querySelector<HTMLInputElement>('#format-number-symbol')!;
    symbol.value = '€';
    symbol.dispatchEvent(new Event('input', { bubbles: true }));

    enter(symbol);

    const result = await promise;
    expect(result).toMatchObject({ action: 'apply', format: { kind: 'currency', currencySymbol: '€' } });
  });

  it('submits the Conditional Format dialog from the value input', async () => {
    const promise = new Dialogs().chooseConditionalFormat({ rangeLabel: 'A1:A10', existing: null });
    const panel = document.querySelector('.side-panel')!;
    const value1 = panel.querySelector<HTMLInputElement>('#cf-value1')!;
    value1.value = '10';
    value1.dispatchEvent(new Event('input', { bubbles: true }));

    enter(value1);

    const result = await promise;
    expect(result).toMatchObject({
      action: 'apply',
      rule: { kind: 'compare', operator: 'greaterThan', value1: '10' },
    });
  });

  it('does not submit the Conditional Format dialog on Enter while incomplete', async () => {
    const promise = new Dialogs().chooseConditionalFormat({ rangeLabel: 'A1:A10', existing: null });
    const panel = document.querySelector('.side-panel')!;
    const value1 = panel.querySelector<HTMLInputElement>('#cf-value1')!;
    value1.value = 'not-a-number';
    value1.dispatchEvent(new Event('input', { bubbles: true }));

    enter(value1);
    expect(document.querySelector('.side-panel')).not.toBeNull();

    panel.querySelector<HTMLButtonElement>('.side-panel-close-btn')!.click();
    expect(await promise).toBeNull();
  });

  it('does not submit on the Enter that confirms a Japanese candidate in Safari', async () => {
    const promise = new Dialogs().chooseNumberFormat(null);
    const panel = document.querySelector('.number-format-popover')!;
    const decimals = panel.querySelector<HTMLInputElement>('#format-number-decimals')!;
    decimals.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    decimals.value = '3';
    decimals.dispatchEvent(new Event('compositionend', { bubbles: true }));

    // Safari (WebKit bug 165004) delivers the confirming Enter after
    // compositionend, with isComposing false and keyCode 229.
    const confirming = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    Object.defineProperty(confirming, 'keyCode', { value: 229 });
    decimals.dispatchEvent(confirming);
    expect(document.querySelector('.number-format-popover')).not.toBeNull();

    enter(decimals);
    const result = await promise;
    expect(result).toMatchObject({ action: 'apply', format: { kind: 'number', decimals: 3 } });
  });

  it('keeps Apply disabled for a blank or whitespace-only numeric value (issue #339)', async () => {
    const promise = new Dialogs().chooseConditionalFormat({ rangeLabel: 'A1:A10', existing: null });
    const panel = document.querySelector('.side-panel')!;
    const value1 = panel.querySelector<HTMLInputElement>('#cf-value1')!;
    const applyBtn = panel.querySelector<HTMLButtonElement>('.dialog-buttons button.primary')!;

    // Freshly opened with the default "greater than" operator and a blank value.
    expect(applyBtn.disabled).toBe(true);

    value1.value = '   ';
    value1.dispatchEvent(new Event('input', { bubbles: true }));
    expect(applyBtn.disabled).toBe(true);

    value1.value = '10';
    value1.dispatchEvent(new Event('input', { bubbles: true }));
    expect(applyBtn.disabled).toBe(false);

    applyBtn.click();
    const result = await promise;
    expect(result).toMatchObject({
      action: 'apply',
      rule: { kind: 'compare', operator: 'greaterThan', value1: '10' },
    });
  });

  it('keeps Apply disabled for a "between" rule with a blank second value', async () => {
    const promise = new Dialogs().chooseConditionalFormat({ rangeLabel: 'A1:A10', existing: null });
    const panel = document.querySelector('.side-panel')!;
    const operator = panel.querySelector<HTMLSelectElement>('#cf-operator')!;
    const value1 = panel.querySelector<HTMLInputElement>('#cf-value1')!;
    const value2 = panel.querySelector<HTMLInputElement>('#cf-value2')!;
    const applyBtn = panel.querySelector<HTMLButtonElement>('.dialog-buttons button.primary')!;

    operator.value = 'between';
    operator.dispatchEvent(new Event('change', { bubbles: true }));
    value1.value = '1';
    value1.dispatchEvent(new Event('input', { bubbles: true }));
    expect(applyBtn.disabled).toBe(true); // value2 still blank

    value2.value = '  ';
    value2.dispatchEvent(new Event('input', { bubbles: true }));
    expect(applyBtn.disabled).toBe(true);

    value2.value = '10';
    value2.dispatchEvent(new Event('input', { bubbles: true }));
    expect(applyBtn.disabled).toBe(false);

    applyBtn.click();
    const result = await promise;
    expect(result).toMatchObject({
      action: 'apply',
      rule: { kind: 'compare', operator: 'between', value1: '1', value2: '10' },
    });
  });

  it('submits the Settings dialog from the max file size input', async () => {
    const promise = new Dialogs().chooseSettings({
      locale: 'en',
      theme: 'system',
      colors: 'paper',
      keepRecentFiles: true,
      editHints: true,
      autoFitOnOpen: true,
      maxFileSize: 64 * 1024 * 1024,
      shiftPaste: 'values',
      showToolbar: true,
      autoGrowCells: true,
      askBeforeDroppingVersions: true,
      browserDisplay: { zoom: undefined, wrap: undefined, font: undefined, look: {} },
      fileDisplay: null,
    });
    const dialog = document.querySelector('dialog')!;
    const input = dialog.querySelector<HTMLInputElement>('input[type="number"]')!;
    input.value = '128';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    enter(input);

    const result = await promise;
    expect(result).toEqual({
      locale: 'en',
      theme: 'system',
      colors: 'paper',
      keepRecentFiles: true,
      editHints: true,
      autoFitOnOpen: true,
      maxFileSize: clampMaxFileSize(miBToBytes(128)),
      shiftPaste: 'values',
      showToolbar: true,
      autoGrowCells: true,
      askBeforeDroppingVersions: true,
      browserDisplay: { zoom: undefined, wrap: undefined, font: undefined, look: {} },
      fileDisplay: null,
      sheetDisplay: null,
    });
  });

  it('saves the cell height while typing choice from the Settings dialog', async () => {
    const promise = new Dialogs().chooseSettings({
      locale: 'en',
      theme: 'system',
      colors: 'paper',
      keepRecentFiles: true,
      editHints: true,
      autoFitOnOpen: true,
      maxFileSize: 64 * 1024 * 1024,
      shiftPaste: 'values',
      showToolbar: true,
      autoGrowCells: true,
      askBeforeDroppingVersions: true,
      browserDisplay: { zoom: undefined, wrap: undefined, font: undefined, look: {} },
      fileDisplay: null,
    });
    const dialog = document.querySelector('dialog')!;
    const box = dialog.querySelector<HTMLInputElement>('#settings-auto-grow')!;
    expect(box.checked).toBe(true);
    box.checked = false;

    enter(dialog.querySelector<HTMLInputElement>('input[type="number"]')!);

    const result = await promise;
    expect(result?.autoGrowCells).toBe(false);
  });

  it('saves the Ctrl+Shift+V choice from the Settings dialog', async () => {
    const promise = new Dialogs().chooseSettings({
      locale: 'en',
      theme: 'system',
      colors: 'paper',
      keepRecentFiles: true,
      editHints: true,
      autoFitOnOpen: true,
      maxFileSize: 64 * 1024 * 1024,
      shiftPaste: 'values',
      showToolbar: true,
      autoGrowCells: true,
      askBeforeDroppingVersions: true,
      browserDisplay: { zoom: undefined, wrap: undefined, font: undefined, look: {} },
      fileDisplay: null,
    });
    const dialog = document.querySelector('dialog')!;
    const select = dialog.querySelector<HTMLSelectElement>('#settings-shift-paste')!;
    select.value = 'formats';
    enter(dialog.querySelector<HTMLInputElement>('input[type="number"]')!);

    expect(await promise).toEqual({
      locale: 'en',
      theme: 'system',
      colors: 'paper',
      keepRecentFiles: true,
      editHints: true,
      autoFitOnOpen: true,
      maxFileSize: 64 * 1024 * 1024,
      shiftPaste: 'formats',
      showToolbar: true,
      autoGrowCells: true,
      askBeforeDroppingVersions: true,
      browserDisplay: { zoom: undefined, wrap: undefined, font: undefined, look: {} },
      fileDisplay: null,
      sheetDisplay: null,
    });
  });

  it('edits the browser- and file-level zoom and wrap in the Settings dialog', async () => {
    const promise = new Dialogs().chooseSettings({
      locale: 'en',
      theme: 'system',
      colors: 'paper',
      keepRecentFiles: true,
      editHints: true,
      autoFitOnOpen: true,
      maxFileSize: 64 * 1024 * 1024,
      shiftPaste: 'values',
      showToolbar: true,
      autoGrowCells: true,
      askBeforeDroppingVersions: true,
      browserDisplay: { zoom: undefined, wrap: true, font: 'ms', look: {} },
      fileDisplay: { zoom: 133, wrap: undefined, font: undefined, look: {} },
    });
    const dialog = document.querySelector('dialog')!;
    expect(dialog.querySelector<HTMLSelectElement>('#settings-browser-wrap')!.value).toBe('on');
    // A stored non-preset file zoom is still offered and preselected.
    expect(dialog.querySelector<HTMLSelectElement>('#settings-file-zoom')!.value).toBe('133');
    dialog.querySelector<HTMLSelectElement>('#settings-browser-zoom')!.value = '150';
    dialog.querySelector<HTMLSelectElement>('#settings-browser-wrap')!.value = '';
    dialog.querySelector<HTMLSelectElement>('#settings-file-wrap')!.value = 'off';
    expect(dialog.querySelector<HTMLSelectElement>('#settings-browser-font')!.value).toBe('ms');
    dialog.querySelector<HTMLSelectElement>('#settings-browser-font')!.value = '';
    dialog.querySelector<HTMLSelectElement>('#settings-file-font')!.value = 'meiryo-ui';
    enter(dialog.querySelector<HTMLInputElement>('input[type="number"]')!);

    expect(await promise).toMatchObject({
      browserDisplay: { zoom: 150, wrap: undefined, font: undefined, look: {} },
      fileDisplay: { zoom: 133, wrap: false, font: 'meiryo-ui', look: {} },
    });
  });

  it('names the value that applies when a setting is not specified', async () => {
    const promise = new Dialogs().chooseSettings({
      locale: 'en',
      theme: 'system',
      colors: 'paper',
      keepRecentFiles: true,
      editHints: true,
      autoFitOnOpen: true,
      maxFileSize: 64 * 1024 * 1024,
      shiftPaste: 'values',
      showToolbar: true,
      autoGrowCells: true,
      askBeforeDroppingVersions: true,
      browserDisplay: { zoom: undefined, wrap: undefined, font: undefined, look: { bandLevel: 3 } },
      fileDisplay: { zoom: undefined, wrap: undefined, font: undefined, look: {} },
    });
    const dialog = document.querySelector('dialog')!;
    const unset = (id: string): string =>
      dialog.querySelector<HTMLSelectElement>(`#${id}`)!.options[0].textContent ?? '';
    expect(unset('settings-browser-bands')).toBe(
      t('dialog.settings.unsetDefault', { value: t('dialog.settings.hide') }),
    );
    expect(unset('settings-browser-colHighlight')).toBe(
      t('dialog.settings.unsetDefault', { value: t('dialog.settings.highlightOff') }),
    );
    expect(unset('settings-browser-zoom')).toBe(t('dialog.settings.unsetLastUsed', { value: '100%' }));
    // The file level shows this browser's choice, and follows edits to it.
    expect(unset('settings-file-bandLevel')).toBe(
      t('dialog.settings.unsetBrowser', { value: t('dialog.settings.bandLevel.3') }),
    );
    const browserGrid = dialog.querySelector<HTMLSelectElement>('#settings-browser-gridlines')!;
    browserGrid.value = 'off';
    browserGrid.dispatchEvent(new Event('change'));
    expect(unset('settings-file-gridlines')).toBe(
      t('dialog.settings.unsetBrowser', { value: t('dialog.settings.hide') }),
    );
    enter(dialog.querySelector<HTMLInputElement>('input[type="number"]')!);
    await promise;
  });

  it('edits the grid look at the browser and file levels', async () => {
    const promise = new Dialogs().chooseSettings({
      locale: 'en',
      theme: 'system',
      colors: 'paper',
      keepRecentFiles: true,
      editHints: true,
      autoFitOnOpen: true,
      maxFileSize: 64 * 1024 * 1024,
      shiftPaste: 'values',
      showToolbar: true,
      autoGrowCells: true,
      askBeforeDroppingVersions: true,
      browserDisplay: {
        zoom: undefined,
        wrap: undefined,
        font: undefined,
        look: { bands: true, bandLevel: 2 },
      },
      fileDisplay: { zoom: undefined, wrap: undefined, font: undefined, look: { gridlines: false } },
    });
    const dialog = document.querySelector('dialog')!;
    const select = (id: string): HTMLSelectElement => dialog.querySelector<HTMLSelectElement>(`#${id}`)!;
    expect(select('settings-browser-bands').value).toBe('on');
    expect(select('settings-browser-bandLevel').value).toBe('2');
    expect(select('settings-file-gridlines').value).toBe('off');
    expect(select('settings-file-colHighlight').value).toBe('');
    select('settings-browser-bandLevel').value = '1';
    select('settings-browser-colHighlight').value = 'on';
    select('settings-file-gridlines').value = '';
    select('settings-file-rowHighlight').value = 'off';
    dialog
      .querySelector<HTMLInputElement>('input[type="number"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(await promise).toMatchObject({
      browserDisplay: { look: { bands: true, bandLevel: 1, colHighlight: true } },
      fileDisplay: { look: { rowHighlight: false } },
    });
  });

  it('omits the file level from the Settings dialog when no RSF file is active', async () => {
    const promise = new Dialogs().chooseSettings({
      locale: 'en',
      theme: 'system',
      colors: 'paper',
      keepRecentFiles: true,
      editHints: true,
      autoFitOnOpen: true,
      maxFileSize: 64 * 1024 * 1024,
      shiftPaste: 'values',
      showToolbar: true,
      autoGrowCells: true,
      askBeforeDroppingVersions: true,
      browserDisplay: { zoom: undefined, wrap: undefined, font: undefined, look: {} },
      fileDisplay: null,
    });
    const dialog = document.querySelector('dialog')!;
    expect(dialog.querySelector('#settings-file-zoom')).toBeNull();
    enter(dialog.querySelector<HTMLInputElement>('input[type="number"]')!);
    expect((await promise)?.fileDisplay).toBeNull();
  });

  it('still submits the sheet-name prompt on Enter after sharing the helper', async () => {
    const promise = new Dialogs().promptSheetName('add', 'Sheet1', () => null);
    const dialog = document.querySelector('dialog')!;
    const input = dialog.querySelector<HTMLInputElement>('input[type="text"]')!;
    input.value = 'Renamed';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    enter(input);

    expect(await promise).toEqual({ name: 'Renamed', kind: 'grid' });
  });

  it('still submits the Go to Cell prompt on Enter after sharing the helper', async () => {
    const promise = new Dialogs().promptGoToCell('A1', () => null);
    const dialog = document.querySelector('dialog')!;
    const input = dialog.querySelector<HTMLInputElement>('input[type="text"]')!;
    input.value = 'B2';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    enter(input);

    expect(await promise).toBe('B2');
  });

  it('submits the Go to Line prompt on Enter, and only a line it can go to', async () => {
    const promise = new Dialogs().promptGoToLine({ line: 7, lines: 9 }, (text) =>
      text === '99' ? 'No.' : null,
    );
    const dialog = document.querySelector('dialog')!;
    const input = dialog.querySelector<HTMLInputElement>('input[type="text"]')!;
    expect(input.value).toBe('7');
    expect(input.inputMode).toBe('numeric');
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 1]);
    expect(dialog.textContent).toContain(t('dialog.goToLine.hint', { lines: 9 }));
    const type = (text: string): void => {
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      enter(input);
    };

    type('99');
    expect(document.querySelector('dialog')).toBe(dialog);
    expect(dialog.textContent).toContain('No.');
    type('3');

    expect(await promise).toBe('3');
  });

  it('ignores Enter that only ends an IME composition', async () => {
    const promise = new Dialogs().promptGoToCell('A1', () => null);
    const dialog = document.querySelector('dialog')!;
    const input = dialog.querySelector<HTMLInputElement>('input[type="text"]')!;
    input.value = 'B2';
    input.dispatchEvent(new Event('input', { bubbles: true }));

    input.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(document.querySelector('dialog')).not.toBeNull();

    input.dispatchEvent(new Event('compositionend', { bubbles: true }));
    enter(input);
    expect(await promise).toBe('B2');
  });
});
