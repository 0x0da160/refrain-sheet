// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A Data > Clean Up Values dialog (`src/ui/dialogs/clean-up.ts`): the count
 * is shown before anything can be applied, the button that applies names
 * it, a change of options takes the count again (typing after a pause), and
 * the dialog resolves with the options the count was taken for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CleanUpDialogInput, CleanUpPreview } from '../../../src/app/commands';
import { getLocale, setLocale } from '../../../src/app/i18n';
import type { CleanUpOptions } from '../../../src/core/clean-up';
import { Dialogs } from '../../../src/ui/dialogs';
import { shimDialogElement } from '../../support/dialog-shim';

const counted = (changes: number, sample: Array<[string, string, string]> = []): CleanUpPreview => ({
  ok: true,
  cells: 10,
  changes,
  formulas: 0,
  notDigits: 0,
  sample: sample.map(([cell, before, after]) => ({ cell, before, after })),
});

function input(overrides: Partial<CleanUpDialogInput> = {}): CleanUpDialogInput {
  return {
    tool: 'trim',
    counts: 'cells',
    targetLabel: 'Column B (11 rows)',
    offerKeepFirstRow: true,
    hiddenRows: 0,
    defaultDigits: 1,
    preview: vi.fn(async () => counted(2, [['B2', ' a', 'a']])),
    ...overrides,
  };
}

const dialog = (): HTMLDialogElement => document.querySelector('dialog')!;
const buttons = (): HTMLButtonElement[] => Array.from(dialog().querySelectorAll('button'));
const applyButton = (): HTMLButtonElement => buttons()[buttons().length - 1];
const status = (): string => dialog().querySelector('[role="status"]')!.textContent ?? '';
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('a Clean Up Values dialog', () => {
  const locale = getLocale();

  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    shimDialogElement();
  });

  afterEach(() => {
    vi.useRealTimers();
    setLocale(locale);
  });

  it('shows the count and a sample, then applies with the count on its button', async () => {
    const preview = vi.fn(async () => counted(2, [['B2', ' a', 'a']]));
    const promise = new Dialogs().chooseCleanUp(input({ preview }));
    expect(applyButton().disabled).toBe(true);
    await settle();
    expect(status()).toBe('2 of the 10 cells will change.');
    expect(dialog().textContent).toContain('Cells: Column B (11 rows)');
    expect(dialog().querySelector('.clean-up-space')?.textContent).toBe(' ');
    expect(applyButton().textContent).toBe('Change Cells (2)');
    expect(applyButton().disabled).toBe(false);
    applyButton().click();
    await expect(promise).resolves.toEqual({ options: { tool: 'trim' }, keepFirstRow: true });
    expect(preview).toHaveBeenCalledWith({ tool: 'trim' }, true);
  });

  it('takes the count again when the headings row is included, and stays off when nothing would change', async () => {
    const preview = vi.fn(async (_options: CleanUpOptions, keepFirstRow: boolean) =>
      counted(keepFirstRow ? 0 : 1, keepFirstRow ? [] : [['B1', 'Code ', 'Code']]),
    );
    const promise = new Dialogs().chooseCleanUp(input({ preview }));
    await settle();
    expect(status()).toBe('No cells will change.');
    expect(applyButton().disabled).toBe(true);
    const keep = dialog().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    keep.checked = false;
    keep.dispatchEvent(new Event('change'));
    await settle();
    expect(applyButton().textContent).toBe('Change Cells (1)');
    applyButton().click();
    await expect(promise).resolves.toEqual({ options: { tool: 'trim' }, keepFirstRow: false });
  });

  it('waits for a pause in typing, and shows why a search cannot run', async () => {
    vi.useFakeTimers();
    const preview = vi.fn(async (options: CleanUpOptions): Promise<CleanUpPreview> => {
      if (options.tool !== 'replace' || options.find === '') {
        return { ok: false, error: 'emptyFind', detail: '' };
      }
      return counted(3);
    });
    const promise = new Dialogs().chooseCleanUp(input({ tool: 'replace', preview }));
    await vi.runAllTimersAsync();
    expect(status()).toBe('Type the text to find.');
    // The empty field it opens with is not a mistake, so the request is plain text, not an error.
    expect(dialog().querySelector('.dialog-error')).toBeNull();
    const [find] = Array.from(dialog().querySelectorAll<HTMLInputElement>('input[type="text"]'));
    find.value = '株式会社';
    find.dispatchEvent(new Event('input'));
    expect(applyButton().disabled).toBe(true);
    expect(preview).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(250);
    expect(preview).toHaveBeenCalledTimes(2);
    expect(applyButton().textContent).toBe('Change Cells (3)');
    applyButton().click();
    await expect(promise).resolves.toMatchObject({ options: { tool: 'replace', find: '株式会社' } });
  });

  it('counts lines on a text, and says what it works on in a sentence', async () => {
    const sample: Array<[string, string, string]> = [['12', ' a', ' A']];
    const preview = vi.fn(async () => counted(8, sample));
    const text = { tool: 'case', counts: 'lines', offerKeepFirstRow: false } as const;
    const promise = new Dialogs().chooseCleanUp(input({ ...text, targetLabel: 'All of it.', preview }));
    expect(status()).toBe('Counting the lines that will change…');
    await settle();
    expect(status()).toBe('8 of the 10 lines will change.');
    const shown = dialog().textContent ?? '';
    expect(shown).toContain('All of it.');
    expect(shown).not.toMatch(/\bcells?\b/i);
    expect(Array.from(dialog().querySelectorAll('th'), (th) => th.textContent)).toEqual([
      ...['Line', 'Before', 'After', '12'],
    ]);
    expect(applyButton().textContent).toBe('Change Lines (8)');
    applyButton().click();
    await expect(promise).resolves.toMatchObject({ options: { tool: 'case', to: 'upper' } });
  });

  it('starts zero padding at the digit count it is given, and resolves null when cancelled', async () => {
    const preview = vi.fn(async () => counted(4));
    const promise = new Dialogs().chooseCleanUp(input({ tool: 'zeroPad', defaultDigits: 7, preview }));
    await settle();
    expect(preview).toHaveBeenCalledWith({ tool: 'zeroPad', digits: 7 }, true);
    expect(dialog().querySelector<HTMLInputElement>('input[type="number"]')!.value).toBe('7');
    buttons()
      .find((b) => b.textContent === 'Cancel')!
      .click();
    await expect(promise).resolves.toBeNull();
  });
});
