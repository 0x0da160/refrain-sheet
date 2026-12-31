// SPDX-License-Identifier: MIT
/**
 * Toasts previously only disappeared after a 7-second auto-dismiss timeout,
 * with no way to close one early. `Toasts.notify()` now appends a close
 * button that removes the toast immediately and cancels its pending
 * auto-dismiss timer. Toasts sit at the bottom centre of the sheet. An error toast stays until it is closed, and a long
 * info or warning toast stays up longer than a short one.
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocale, setLocale, t } from '../../src/app/i18n';
import { Toasts, toastDuration } from '../../src/ui/toasts';

describe('Toasts', () => {
  const locale = getLocale();

  beforeEach(() => {
    setLocale('en');
    vi.useFakeTimers();
  });

  afterEach(() => {
    setLocale(locale);
    vi.useRealTimers();
  });

  it('renders a close button labeled for accessibility', () => {
    const toasts = new Toasts();
    toasts.notify('Saved.', 'info');

    const closeBtn = toasts.element.querySelector<HTMLButtonElement>('.toast-close');
    expect(closeBtn).not.toBeNull();
    expect(closeBtn?.getAttribute('aria-label')).toBe(t('toast.close'));
  });

  it('removes the toast immediately when the close button is clicked', () => {
    const toasts = new Toasts();
    toasts.notify('Saved.', 'info');

    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(1);
    toasts.element.querySelector<HTMLButtonElement>('.toast-close')?.click();
    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(0);
  });

  it('cancels the pending auto-dismiss timer once closed manually', () => {
    const toasts = new Toasts();
    toasts.notify('Saved.', 'info');
    toasts.element.querySelector<HTMLButtonElement>('.toast-close')?.click();

    // If the auto-dismiss timer were still pending, advancing past its
    // 7-second delay would throw calling .remove() on an already-detached
    // node's parent — this just confirms it's a no-op, not a crash.
    expect(() => vi.advanceTimersByTime(7000)).not.toThrow();
    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(0);
  });

  it('still auto-dismisses after 7 seconds when left unclosed', () => {
    const toasts = new Toasts();
    toasts.notify('Saved.', 'info');

    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(1);
    vi.advanceTimersByTime(7000);
    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(0);
  });

  it('merges a repeated message into one toast with a count', () => {
    const toasts = new Toasts();
    toasts.notify('Saved.', 'info');
    toasts.notify('Saved.', 'info');
    toasts.notify('Saved.', 'info');

    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(1);
    const count = toasts.element.querySelector<HTMLElement>('.toast-count');
    expect(count?.hidden).toBe(false);
    expect(count?.textContent).toBe('×3');
  });

  it('keeps different messages or kinds as separate toasts', () => {
    const toasts = new Toasts();
    toasts.notify('Saved.', 'info');
    toasts.notify('Saved.', 'warn');
    toasts.notify('Opened.', 'info');

    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(3);
    expect(toasts.element.querySelector<HTMLElement>('.toast-count')?.hidden).toBe(true);
  });

  it('restarts the dismiss timer from the latest repeat', () => {
    const toasts = new Toasts();
    toasts.notify('Saved.', 'info');
    vi.advanceTimersByTime(5000);
    toasts.notify('Saved.', 'info');
    vi.advanceTimersByTime(5000);
    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(1);
    vi.advanceTimersByTime(2000);
    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(0);
  });

  it('shows a fresh toast after the merged one was closed', () => {
    const toasts = new Toasts();
    toasts.notify('Saved.', 'info');
    toasts.notify('Saved.', 'info');
    toasts.element.querySelector<HTMLButtonElement>('.toast-close')?.click();
    toasts.notify('Saved.', 'info');

    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(1);
    expect(toasts.element.querySelector<HTMLElement>('.toast-count')?.hidden).toBe(true);
  });

  it('keeps an error toast until it is closed', () => {
    const toasts = new Toasts();
    toasts.notify('Could not save.', 'error');
    vi.advanceTimersByTime(60_000);
    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(1);
    toasts.element.querySelector<HTMLButtonElement>('.toast-close')?.click();
    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(0);
  });

  it('keeps a long message up longer than a short one, up to 15 seconds', () => {
    expect(toastDuration('Saved.', 'info')).toBe(7000);
    expect(toastDuration('あ'.repeat(80), 'warn')).toBe(10_000);
    expect(toastDuration('x'.repeat(500), 'info')).toBe(15_000);
    expect(toastDuration('x'.repeat(500), 'error')).toBeNull();

    const toasts = new Toasts();
    toasts.notify('あ'.repeat(80), 'info');
    vi.advanceTimersByTime(9000);
    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(0);
  });

  it('marks its kind with an icon and puts the first sentence of a longer message in bold', () => {
    const toasts = new Toasts();
    toasts.notify('Sorted by A. Use Data > Clear Sort to restore it (Ctrl+Z does not undo a sort).', 'warn');
    toasts.notify('Saved.', 'info');
    const [sorted, saved] = Array.from(toasts.element.querySelectorAll<HTMLElement>('.toast'));
    expect(sorted.querySelector('.toast-icon')?.getAttribute('aria-hidden')).toBe('true');
    expect(sorted.querySelector('.toast-lead')?.textContent).toBe('Sorted by A.');
    expect(sorted.querySelector('.fmt-path')?.textContent).toBe('Data > Clear Sort');
    expect(sorted.querySelector('.fmt-keys')?.textContent).toBe('Ctrl+Z');
    expect(sorted.querySelector('.toast-message')?.textContent).toBe(
      'Sorted by A. Use Data > Clear Sort to restore it (Ctrl+Z does not undo a sort).',
    );
    // A one-sentence message has nothing to set apart.
    expect(saved.querySelector('.toast-lead')).toBeNull();
    expect(saved.querySelector('.toast-message')?.textContent).toBe('Saved.');
  });

  it('replaces an earlier information toast, but keeps the ones from the same step and warnings', () => {
    const toasts = new Toasts();
    const messages = () =>
      Array.from(toasts.element.querySelectorAll('.toast-message'), (node) => node.textContent);
    toasts.notify('Removed 3 rows.', 'info');
    toasts.notify('The filter was cleared.', 'info');
    toasts.notify('Some rows are hidden.', 'warn');
    expect(messages()).toHaveLength(3);
    vi.advanceTimersByTime(2000);
    toasts.notify('Copied.', 'info');
    expect(messages()).toEqual(['Some rows are hidden.', 'Copied.']);
  });

  it('takes away what was only information when asked, and keeps warnings and errors', () => {
    const toasts = new Toasts();
    toasts.notify('Saved.', 'info');
    toasts.notify('Some rows are hidden.', 'warn');
    toasts.notify('Could not open the file.', 'error');
    toasts.dismissInfo();
    expect(Array.from(toasts.element.querySelectorAll('.toast-message'), (node) => node.textContent)).toEqual(
      ['Some rows are hidden.', 'Could not open the file.'],
    );
  });

  it('offers a button that acts once, and goes when the button no longer applies', () => {
    const toasts = new Toasts();
    let applies = true;
    const run = vi.fn();
    const action = { label: 'Undo', title: 'Ctrl+Z', run, applies: () => applies };
    toasts.notify('Deleted the sheet.', 'info', action);
    const button = toasts.element.querySelector<HTMLButtonElement>('.toast-action');
    expect(button?.textContent).toBe('Undo');
    expect(button?.dataset.tooltip).toBe('Ctrl+Z');
    // There is time to reach the button.
    vi.advanceTimersByTime(9000);
    button?.click();
    expect(run).toHaveBeenCalledTimes(1);
    expect(toasts.element.querySelector('.toast')).toBeNull();

    toasts.notify('Deleted the sheet.', 'info', action);
    toasts.refresh();
    expect(toasts.element.querySelectorAll('.toast')).toHaveLength(1);
    applies = false;
    toasts.refresh();
    expect(toasts.element.querySelector('.toast')).toBeNull();
  });
});
