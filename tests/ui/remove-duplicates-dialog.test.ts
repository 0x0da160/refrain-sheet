// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The Remove Duplicate Rows dialog (`src/ui/dialogs/remove-duplicates.ts`):
 * the columns with their headings, the live count, the button that names it,
 * and what the dialog resolves with.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import type { RemoveDuplicatesChoice, RemoveDuplicatesDialogInput } from '../../src/app/ui-port';
import { Dialogs } from '../../src/ui/dialogs';
import { shimDialogElement } from '../dialog-shim';

function openDialog(): HTMLDialogElement {
  const dialogs = document.querySelectorAll('dialog');
  return dialogs[dialogs.length - 1];
}

function button(root: Element, label: RegExp): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((b) => label.test(b.textContent ?? ''));
  if (!found) throw new Error(`button ${label} not found`);
  return found;
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function input(overrides: Partial<RemoveDuplicatesDialogInput> = {}): RemoveDuplicatesDialogInput {
  return {
    columns: [
      { letter: 'A', heading: 'id' },
      { letter: 'B', heading: 'name' },
    ],
    offerHeaderRow: true,
    hiddenRows: 0,
    preview: vi.fn(async (choice: RemoveDuplicatesChoice) => ({
      rows: 10,
      duplicates: choice.columns.length === 2 ? 2 : 5,
      blank: 1,
      undecodable: 0,
    })),
    ...overrides,
  };
}

describe('the Remove Duplicate Rows dialog', () => {
  const locale = getLocale();
  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    shimDialogElement();
  });
  afterEach(() => setLocale(locale));

  it('lists the columns with their headings, counts, and deletes what the count says', async () => {
    const dialogInput = input({ hiddenRows: 3 });
    const choice = new Dialogs().chooseRemoveDuplicates(dialogInput);
    const dialog = openDialog();
    await settle();
    const labels = Array.from(dialog.querySelectorAll('.filter-value')).map((l) => l.textContent);
    expect(labels).toEqual(['A: id', 'B: name']);
    expect(dialog.querySelector('[role="status"]')!.textContent).toBe(
      t('removeDuplicates.summary', { n: '2', rows: '10' }),
    );
    expect(dialog.textContent).toContain(t('removeDuplicates.hiddenRows', { n: '3' }));
    expect(dialog.textContent).toContain(t('removeDuplicates.blank', { n: '1' }));
    const apply = button(dialog, /^Delete Rows/);
    expect(apply.textContent).toBe('Delete Rows (2)');
    expect(apply.disabled).toBe(false);

    // Comparing fewer columns counts again.
    const [, second] = Array.from(dialog.querySelectorAll<HTMLInputElement>('.filter-value input'));
    second.checked = false;
    second.dispatchEvent(new Event('change'));
    await settle();
    expect(button(dialog, /^Delete Rows/).textContent).toBe('Delete Rows (5)');
    button(dialog, /^Delete Rows/).click();
    await expect(choice).resolves.toEqual({ columns: [0], headerRow: true });
  });

  it('asks for a column when none is chosen, and labels by letter when row 1 is not the headings', async () => {
    const dialogInput = input();
    void new Dialogs().chooseRemoveDuplicates(dialogInput);
    const dialog = openDialog();
    await settle();
    button(dialog, /^Clear all$/).click();
    await settle();
    expect(dialog.querySelector('[role="status"]')!.textContent).toBe(t('removeDuplicates.noColumns'));
    expect(button(dialog, /^Delete Rows/).disabled).toBe(true);

    const header = dialog.querySelector<HTMLInputElement>('.form-check input')!;
    header.checked = false;
    header.dispatchEvent(new Event('change'));
    await settle();
    expect(Array.from(dialog.querySelectorAll('.filter-value')).map((l) => l.textContent)).toEqual([
      'A',
      'B',
    ]);
    button(dialog, /^Select all$/).click();
    await settle();
    expect(dialogInput.preview).toHaveBeenLastCalledWith({ columns: [0, 1], headerRow: false });
  });

  it('cancels with nothing chosen, in Japanese too', async () => {
    setLocale('ja');
    const choice = new Dialogs().chooseRemoveDuplicates(
      input({ preview: async () => ({ rows: 4, duplicates: 0, blank: 0, undecodable: 0 }) }),
    );
    const dialog = openDialog();
    await settle();
    expect(dialog.querySelector('[role="status"]')!.textContent).toBe(
      '選んだ列で、上の行と同じになる行はありません。',
    );
    expect(button(dialog, /行を削除$/).disabled).toBe(true);
    button(dialog, /^キャンセル$/).click();
    await expect(choice).resolves.toBeNull();
  });
});
