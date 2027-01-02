// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Every dialog follows the design system's layout rules: one of three widths
 * (D-50), the side panels' form layout in its body with labels above
 * full-width fields (D-47), and the footer's committing button last, Cancel
 * just before it, any other action marked to stand at the far left (D-49).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';
import { readBundledCss } from '../../support/helpers';

const locale = getLocale();
beforeEach(() => {
  setLocale('en');
  shimDialogElement();
});
afterEach(() => {
  setLocale(locale);
  document.querySelectorAll('dialog').forEach((d) => d.remove());
});

const dialog = (): HTMLDialogElement => document.querySelector('dialog')!;
const footer = (): HTMLButtonElement[] =>
  Array.from(dialog().querySelectorAll<HTMLButtonElement>('.dialog-buttons button'));

describe('dialog layout', () => {
  it('sizes a confirmation small and lays its body out as a form', () => {
    void new Dialogs().confirm('Delete rows', 'Delete 3 rows?', 'Delete', 'Cancel');
    expect(dialog().dataset.size).toBe('sm');
    expect(dialog().querySelector('.dialog-body')?.classList.contains('form-layout')).toBe(true);
    expect(footer().map((b) => b.textContent)).toEqual(['Cancel', 'Delete']);
  });

  it('puts Discard apart at the far left, Cancel before Save', () => {
    void new Dialogs().confirmUnsaved(['a.csv']);
    const buttons = footer();
    expect(buttons.map((b) => b.textContent)).toEqual([
      t('dialog.unsaved.discard'),
      t('dialog.unsaved.cancel'),
      t('dialog.unsaved.save'),
    ]);
    expect(buttons[0].classList.contains('button-start')).toBe(true);
    expect(buttons[2].classList.contains('primary')).toBe(true);
  });

  it('labels fields above their control in a popover too (Row Height)', async () => {
    const result = new Dialogs().promptRowHeight(24);
    const popover = document.querySelector<HTMLElement>('.row-height-popover')!;
    expect(document.querySelector('dialog')).toBeNull();
    const field = popover.querySelector('.form-field')!;
    const label = field.querySelector('label')!;
    const input = field.querySelector('input')!;
    expect(label.getAttribute('for')).toBe(input.id);
    expect(label.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const buttons = Array.from(popover.querySelectorAll<HTMLButtonElement>('.form-popover-buttons button'));
    expect(buttons.map((b) => b.textContent)).toEqual([t('dialog.rowHeight.auto'), t('dialog.rowHeight.ok')]);
    expect(buttons[0].classList.contains('button-start')).toBe(true);
    expect(buttons[1].classList.contains('primary')).toBe(true);
    input.value = '40';
    buttons[1].click();
    expect(await result).toBe(40);
  });

  it('opens Settings large', () => {
    void new Dialogs().chooseSettings({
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
    expect(dialog().dataset.size).toBe('lg');
    expect(dialog().querySelector('.form-row')).toBeNull();
  });

  it('lays out only an open dialog as a flex column, so a closed one stays hidden', () => {
    const css = readBundledCss().replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
      selectors: selectors.split(',').map((s) => s.trim()),
      body,
    }));
    // A rule on the dialog element itself (not on something inside it) that
    // does not require it to be open would override the browser's display:
    // none for a closed dialog.
    const onAnyDialog = (selector: string): boolean =>
      /^dialog(?![\w-])/.test(selector) && !/[\s>+~]/.test(selector) && !/\[open\]|:modal/.test(selector);
    const offending = rules.filter(
      (r) => r.selectors.some(onAnyDialog) && /(^|[;\s])display\s*:/.test(r.body),
    );
    expect(offending.map((r) => r.selectors.join(', '))).toEqual([]);
    const open = rules.find((r) => r.selectors.includes('dialog[open]'));
    expect(open?.body).toMatch(/display: flex;/);
    expect(open?.body).toMatch(/flex-direction: column;/);
  });
});
