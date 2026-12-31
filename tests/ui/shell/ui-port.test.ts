// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The app's UI port hands every argument through to the dialogs: an optional
 * argument a forwarding arrow leaves out would still compile, so the ones
 * that matter are checked here, and so is what it does besides.
 */
import { describe, expect, it, vi } from 'vitest';
import type { FailedSave } from '../../../src/app/ports/ui-port';
import type { Dialogs } from '../../../src/ui/dialogs';
import { createUiPort, type UiPortParts } from '../../../src/ui/shell/ui-port';
import { Toasts } from '../../../src/ui/toasts';

describe('createUiPort', () => {
  it('passes the Number Format preview number and date preview to the dialog', async () => {
    const chooseNumberFormat = vi.fn(async () => null);
    const port = createUiPort({ dialogs: { chooseNumberFormat } as unknown as Dialogs } as UiPortParts);
    const dates = { sample: 46372, language: 'ja' as const };
    await port.chooseNumberFormat(null, 42, dates);
    expect(chooseNumberFormat).toHaveBeenCalledWith(null, 42, dates);
  });

  it('does not leave the note of an earlier save beside the question about one that failed', async () => {
    const failed: FailedSave = {
      of: 'tab',
      name: 'a.csv',
      reason: 'no-space',
      details: '',
      original: 'unchanged',
      next: ['retry'],
    };
    const toasts = new Toasts();
    const seen: number[] = [];
    const chooseAfterFailedSave = vi.fn(async () => {
      seen.push(toasts.element.children.length);
      return 'keep' as const;
    });
    const port = createUiPort({
      dialogs: { chooseAfterFailedSave } as unknown as Dialogs,
      toasts,
    } as UiPortParts);
    toasts.notify('Saved to the original file.', 'info');
    expect(await port.chooseAfterFailedSave(failed)).toBe('keep');
    expect(chooseAfterFailedSave).toHaveBeenCalledWith(failed);
    expect(seen).toEqual([0]);
  });

  it('offers a step on a notice, which goes once the step was taken or no longer applies', () => {
    const toasts = new Toasts();
    const focusGridSilently = vi.fn();
    const port = createUiPort({ toasts, grid: () => ({ focusGridSilently }) } as unknown as UiPortParts);
    const button = (): HTMLElement | null => toasts.element.querySelector('.toast-action');
    let applies = true;
    const run = vi.fn();
    const offer = (): void => port.offer('Closed "a.csv".', { label: 'Reopen', run, applies: () => applies });

    offer();
    expect(button()?.textContent).toBe('Reopen');
    button()!.click();
    expect(run).toHaveBeenCalledTimes(1);
    expect(focusGridSilently).toHaveBeenCalledTimes(1);
    expect(toasts.element.children).toHaveLength(0);

    offer();
    toasts.refresh();
    expect(button()).not.toBeNull();
    applies = false;
    toasts.refresh();
    expect(toasts.element.children).toHaveLength(0);
  });
});
