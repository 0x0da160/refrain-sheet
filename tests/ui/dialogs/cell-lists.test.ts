// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The dialogs about characters the encoding cannot hold name the cells as the
 * formula bar does (`B2`), with the characters or their count behind each.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale } from '../../../src/app/i18n';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';

/** The text of the one open dialog, which is then closed with its first button. */
function shown(): string {
  const dialog = document.querySelector('dialog')!;
  const text = dialog.textContent!;
  dialog.querySelector<HTMLButtonElement>('.dialog-buttons button')!.click();
  return text;
}

describe('the cells a dialog lists', () => {
  const locale = getLocale();
  beforeEach(() => shimDialogElement());
  afterEach(() => {
    setLocale(locale);
    document.querySelectorAll('dialog').forEach((dialog) => dialog.remove());
  });

  it.each([
    ['en', 'B2 (😀 𠮷), G4 (€)', 'B2 (3), G4 (1)', 'A1, A2, A3, A4, A5, A6, A7, A8, A9, A10, and 2 more'],
    ['ja', 'B2（😀 𠮷）、G4（€）', 'B2（3 文字）、G4（1 文字）', 'A10、ほか 2 件'],
  ] as const)('%s', async (id, characters, counts, cut) => {
    setLocale(id);
    const dialogs = new Dialogs();
    const cells = [
      { row: 1, col: 1, chars: ['😀', '𠮷'] },
      { row: 3, col: 6, chars: ['€'] },
    ];
    const asked = dialogs.confirmUnrepresentable('Shift-JIS', cells);
    expect(shown()).toContain(characters);
    expect(await asked).toBe(false);

    const told = dialogs.notifyNcr([
      { row: 1, col: 1, count: 3 },
      { row: 3, col: 6, count: 1 },
    ]);
    expect(shown()).toContain(counts);
    await told;

    const many = Array.from({ length: 12 }, (_, row) => ({ row, col: 0 }));
    const askedMany = dialogs.confirmUndecodableEdit(many);
    expect(shown()).toContain(cut);
    expect(await askedMany).toBe(false);
  });
});
