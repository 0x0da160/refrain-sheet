// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { t } from '../../src/app/i18n';
import { LoadingOverlay } from '../../src/ui/loading-overlay';
import { readBundledCss, utf8 } from '../support/helpers';
import { stubUi as sharedStubUi, PLAIN_CSV_EXPORT } from '../support/stub-ui';

function stubUi(overrides: Partial<UiPort> = {}): UiPort {
  return sharedStubUi({
    chooseExportCsv: vi.fn(async () => ({ ...PLAIN_CSV_EXPORT })),
    ...overrides,
  });
}

describe('loading overlay', () => {
  it('is hidden until a label is set and exposes accessible busy state', () => {
    const overlay = new LoadingOverlay();
    expect(overlay.element.hidden).toBe(true);
    expect(overlay.element.getAttribute('role')).toBe('status');
    expect(overlay.element.getAttribute('aria-live')).toBe('polite');

    overlay.set('Opening big.csv…');
    expect(overlay.element.hidden).toBe(false);
    expect(overlay.element.getAttribute('aria-busy')).toBe('true');
    expect(overlay.element.querySelector('.loading-label')!.textContent).toBe('Opening big.csv…');

    overlay.set(null);
    expect(overlay.element.hidden).toBe(true);
    expect(overlay.element.getAttribute('aria-busy')).toBe('false');
  });

  it('shows a determinate progress bar in place of the spinner when a percentage is given', () => {
    const overlay = new LoadingOverlay();
    const spinner = overlay.element.querySelector<HTMLElement>('.loading-spinner')!;
    const progress = overlay.element.querySelector<HTMLProgressElement>('.loading-progress')!;

    overlay.set('Converting… (0%)', 0);
    expect(spinner.hidden).toBe(true);
    expect(progress.hidden).toBe(false);
    expect(progress.value).toBe(0);
    expect(progress.max).toBe(100);

    overlay.set('Converting… (42%)', 42);
    expect(progress.value).toBe(42);

    // No percentage available (e.g. the RSF compression phase): the
    // indeterminate spinner is shown, unchanged.
    overlay.set('Compressing…');
    expect(spinner.hidden).toBe(false);
    expect(progress.hidden).toBe(true);

    overlay.set(null);
    expect(spinner.hidden).toBe(false);
    expect(progress.hidden).toBe(true);
  });

  describe('with an operation that can be stopped', () => {
    const cancelButton = (overlay: LoadingOverlay): HTMLButtonElement | null =>
      overlay.element.querySelector('button');
    const press = (key: string, target: EventTarget = document.body): boolean =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

    it('has a Cancel button, the same one while the operation goes on', () => {
      const overlay = new LoadingOverlay();
      const stops = [vi.fn(), vi.fn()];
      overlay.set('Opening big.csv…', 0, stops[0]);
      const button = cancelButton(overlay)!;
      expect(button.textContent).toBe(t('loading.cancel'));
      overlay.set('Opening big.csv… 40%', 40, stops[1]);
      expect(cancelButton(overlay)).toBe(button);
      button.click();
      expect(stops.map((stop) => stop.mock.calls.length)).toEqual([0, 1]);

      overlay.set('Saving big.csv…');
      expect(cancelButton(overlay)).toBeNull();
      overlay.set('Opening big.csv…', 0, stops[0]);
      overlay.set(null);
      expect(cancelButton(overlay)).toBeNull();
    });

    it('is stopped by Escape, unless something else takes the key', () => {
      const overlay = new LoadingOverlay();
      const stop = vi.fn();
      const menu = document.body.appendChild(document.createElement('div'));
      menu.addEventListener('keydown', (event) => event.preventDefault());
      const dialog = document.createElement('dialog');
      dialog.setAttribute('open', '');

      overlay.set('Opening big.csv…', 0, stop);
      press('Escape', menu);
      press('Enter');
      document.body.append(dialog);
      press('Escape');
      dialog.remove();
      expect(stop).not.toHaveBeenCalled();
      press('Escape');
      expect(stop).toHaveBeenCalledOnce();

      overlay.set(null);
      press('Escape');
      expect(stop).toHaveBeenCalledOnce();
      menu.remove();
    });
  });

  it('reveals itself only after a short delay, so a quick operation never flashes the scrim', () => {
    const css = readBundledCss();
    const rule = /\.loading-overlay \{[^}]*\}/.exec(css)?.[0] ?? '';
    expect(rule).toMatch(/animation: loading-reveal var\(--duration-fast\) var\(--ease-out\) 0\.3s both;/);
    expect(css).toMatch(/@keyframes loading-reveal \{\s*from \{\s*opacity: 0;/);
  });
});

describe('busy indicator during file open', () => {
  it('opens a small file synchronously, with no busy overlay flicker', async () => {
    const calls: Array<string | null> = [];
    const ui = stubUi({ setBusy: (label) => calls.push(label) });
    const state = new AppState();
    const commands = new Commands(state, ui, document);

    const bytes = utf8('x,y\n1,2\n');
    await commands.openFiles([{ name: 'a.csv', bytes, handle: null, size: bytes.length }]);

    // Small files complete well within LARGE_OPEN_BYTES: no overlay is shown at all.
    expect(calls).toHaveLength(0);
    expect(state.tabs).toHaveLength(1);
  });

  it('shows a labeled busy state for a large file and clears it afterward', async () => {
    const calls: Array<string | null> = [];
    const ui = stubUi({ setBusy: (label) => calls.push(label) });
    const state = new AppState();
    const commands = new Commands(state, ui, document);

    // Real bytes stay tiny (fast to parse in a test); only the reported
    // `size` needs to cross LARGE_OPEN_BYTES to exercise the "large" path.
    const bytes = utf8('x,y\n1,2\n');
    await commands.openFiles([{ name: 'big.csv', bytes, handle: null, size: 500_000 }]);

    // The busy state is raised (non-null label) and then cleared (null).
    expect(calls.some((c) => typeof c === 'string' && c.length > 0)).toBe(true);
    expect(calls[calls.length - 1]).toBeNull();
    expect(state.tabs).toHaveLength(1);
  });
});
