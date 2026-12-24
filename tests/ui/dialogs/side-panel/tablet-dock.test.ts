// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * A tablet held upright docks a new side panel at the bottom, as a phone
 * does, and beside the sheet when it is turned sideways (design system
 * D-56). Turning it with a panel open moves the panel too, unless a side was
 * chosen in Panel position, and not while the on-screen keyboard is open. A
 * desktop window keeps the right dock however tall it is. The tests share
 * the module's remembered choice, so the one that makes a choice runs last.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FilterDialogInput } from '../../../../src/app/commands';
import { getLocale, setLocale } from '../../../../src/app/i18n';
import { Dialogs } from '../../../../src/ui/dialogs';
import { dockSidePanel } from '../../../support/helpers';

function filterInput(): FilterDialogInput {
  return {
    col: 1,
    colLetter: 'B',
    header: 'name',
    rangeLabel: 'A1:B4',
    headerRow: true,
    hasActiveFilter: false,
    existing: null,
    otherColumns: 0,
    values: ['apple', 'banana', 'cherry'],
    valuesTruncated: false,
  };
}

/** The screen the media queries see. */
const screen = { width: 820, portrait: true, touch: true };

function stubMatchMedia(): void {
  const answers: Record<string, () => boolean> = {
    '(max-width: 43.75em)': () => screen.width <= 700,
    '(max-width: 43.75em) and (orientation: portrait)': () => screen.width <= 700 && screen.portrait,
    '(max-width: 64em) and (orientation: portrait) and (any-pointer: coarse)': () =>
      screen.width <= 1024 && screen.portrait && screen.touch,
  };
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: answers[query]?.() ?? false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => true,
    })),
  );
}

/** Turns the screen and lets the window report it. */
function turn(to: { width: number; portrait: boolean }): void {
  Object.assign(screen, to);
  window.dispatchEvent(new Event('resize'));
}

async function close(panel: HTMLElement, promise: Promise<unknown>): Promise<void> {
  panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await promise;
}

describe('side panel dock on a tablet (D-56)', () => {
  const locale = getLocale();

  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    Object.assign(screen, { width: 820, portrait: true, touch: true });
    stubMatchMedia();
  });

  afterEach(() => {
    setLocale(locale);
    delete document.documentElement.dataset.keyboardOpen;
    document.querySelectorAll('.side-panel').forEach((n) => n.remove());
    vi.unstubAllGlobals();
  });

  it('docks at the bottom on a tablet held upright', async () => {
    const promise = new Dialogs().chooseFilter(filterInput());
    const panel = document.querySelector<HTMLElement>('.side-panel')!;
    expect(panel.dataset.sidePanelPosition).toBe('bottom');
    await close(panel, promise);
  });

  it('docks beside the sheet on a tablet turned sideways', async () => {
    Object.assign(screen, { width: 1180, portrait: false });
    const promise = new Dialogs().chooseFilter(filterInput());
    const panel = document.querySelector<HTMLElement>('.side-panel')!;
    expect(panel.dataset.sidePanelPosition).toBe('right');
    await close(panel, promise);
  });

  it('keeps the right dock in a tall desktop window', async () => {
    Object.assign(screen, { width: 900, portrait: true, touch: false });
    const promise = new Dialogs().chooseFilter(filterInput());
    const panel = document.querySelector<HTMLElement>('.side-panel')!;
    expect(panel.dataset.sidePanelPosition).toBe('right');
    await close(panel, promise);
  });

  it('moves an open panel when the tablet is turned, both ways', async () => {
    const promise = new Dialogs().chooseFilter(filterInput());
    const panel = document.querySelector<HTMLElement>('.side-panel')!;
    expect(panel.dataset.sidePanelPosition).toBe('bottom');
    turn({ width: 1180, portrait: false });
    expect(panel.dataset.sidePanelPosition).toBe('right');
    turn({ width: 820, portrait: true });
    expect(panel.dataset.sidePanelPosition).toBe('bottom');
    await close(panel, promise);
  });

  it('leaves the panel where it is while the on-screen keyboard is open', async () => {
    const promise = new Dialogs().chooseFilter(filterInput());
    const panel = document.querySelector<HTMLElement>('.side-panel')!;
    document.documentElement.dataset.keyboardOpen = '';
    turn({ width: 1180, portrait: false });
    expect(panel.dataset.sidePanelPosition).toBe('bottom');
    await close(panel, promise);
  });

  it('keeps the side chosen in Panel position when the tablet is turned', async () => {
    const promise = new Dialogs().chooseFilter(filterInput());
    const panel = document.querySelector<HTMLElement>('.side-panel')!;
    dockSidePanel(panel, 'left');
    turn({ width: 1180, portrait: false });
    expect(panel.dataset.sidePanelPosition).toBe('left');
    turn({ width: 820, portrait: true });
    expect(panel.dataset.sidePanelPosition).toBe('left');
    await close(panel, promise);
  });
});
