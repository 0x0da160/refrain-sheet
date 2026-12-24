// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Opening a dialog, popover, docked panel or the Find panel puts the keyboard
 * in its first field, so it can be used at once. On a touch screen that would
 * open the on-screen keyboard, or (Safari) the list of a `<select>`, before
 * anything was tapped, and cover what just opened (#497). There the opened
 * surface takes the focus and the field waits for a tap: Safari opens the
 * keyboard even for a field that was read-only while it was focused.
 */
import { Funnel } from 'lucide';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from '../../src/app/state';
import { Commands } from '../../src/app/commands';
import { getLocale, setLocale } from '../../src/app/i18n';
import { Dialogs } from '../../src/ui/dialogs';
import { openSidePanel } from '../../src/ui/dialogs/side-panel';
import { focusOnOpen } from '../../src/ui/dom';
import { FindBar } from '../../src/ui/find/bar';
import { Grid } from '../../src/ui/grid';
import { doc } from '../support/helpers';
import { stubUi, PLAIN_CSV_EXPORT } from '../support/stub-ui';
import { shimDialogElement } from '../support/dialog-shim';

function stubMatchMedia(coarsePointer: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query === '(pointer: coarse)' && coarsePointer,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => true,
    })),
  );
}

/** `inner` in a surface on the page, as an opened panel holds it. */
function surfaceWith<T extends HTMLElement>(inner: T): { surface: HTMLElement; inner: T } {
  const surface = document.createElement('div');
  surface.append(inner);
  document.body.append(surface);
  return { surface, inner };
}

describe('focusOnOpen', () => {
  beforeEach(() => {
    document.body.textContent = '';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(['input', 'textarea', 'select'] as const)(
    'gives the surface the focus instead of a %s on a touch screen',
    (tag) => {
      stubMatchMedia(true);
      const { surface, inner } = surfaceWith(document.createElement(tag));
      const focus = vi.spyOn(inner, 'focus');
      expect(focusOnOpen(surface, inner)).toBe(false);
      expect(focus).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(surface);
    },
  );

  it.each(['input', 'textarea', 'select'] as const)('focuses a %s on a mouse device', (tag) => {
    stubMatchMedia(false);
    const { surface, inner } = surfaceWith(document.createElement(tag));
    expect(focusOnOpen(surface, inner)).toBe(true);
    expect(document.activeElement).toBe(inner);
    expect(surface.hasAttribute('tabindex')).toBe(false);
  });

  it('focuses a button or a check box on a touch screen: neither opens anything', () => {
    stubMatchMedia(true);
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    for (const control of [document.createElement('button'), checkbox]) {
      const { surface, inner } = surfaceWith(control);
      expect(focusOnOpen(surface, inner)).toBe(true);
      expect(document.activeElement).toBe(inner);
    }
  });
});

const noopUi = stubUi({
  chooseExportCsv: vi.fn(async () => ({ ...PLAIN_CSV_EXPORT })),
});

describe('the Find/Replace bar does not pop the on-screen keyboard when opened on a touch device (#497)', () => {
  beforeEach(() => {
    document.body.textContent = '';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function openedFindBar(): { findBar: FindBar; findInput: HTMLInputElement } {
    const state = new AppState();
    const commands = new Commands(state, noopUi, document);
    const grid = new Grid(state, commands);
    document.body.append(grid.element);
    state.addTab('data.csv', doc('foo,x\n'), null);
    const findBar = new FindBar(state, commands, grid);
    document.body.append(findBar.element);
    const findInput = findBar.element.querySelector<HTMLInputElement>('input[type="text"]')!;
    findInput.value = 'foo';
    return { findBar, findInput };
  }

  it('leaves the find field alone on a touch screen, its text unselected', () => {
    stubMatchMedia(true);
    const { findBar, findInput } = openedFindBar();
    const selectSpy = vi.spyOn(findInput, 'select');
    findBar.open(false);
    expect(document.activeElement).toBe(findBar.element);
    // Safari focuses a field whose text is selected from script.
    expect(selectSpy).not.toHaveBeenCalled();
  });

  it('focuses the find field and selects its text on a mouse device', () => {
    stubMatchMedia(false);
    const { findBar, findInput } = openedFindBar();
    const selectSpy = vi.spyOn(findInput, 'select');
    findBar.open(false);
    expect(document.activeElement).toBe(findInput);
    expect(selectSpy).toHaveBeenCalled();
  });
});

describe('dialog autofocus does not pop the on-screen keyboard on a touch device (#497)', () => {
  const locale = getLocale();

  beforeEach(() => {
    setLocale('en');
    document.body.textContent = '';
    shimDialogElement();
  });

  afterEach(() => {
    setLocale(locale);
    vi.unstubAllGlobals();
    document.querySelectorAll('dialog').forEach((d) => d.remove());
  });

  it('puts the focus on the dialog title, before and after it opens, on a touch screen', () => {
    stubMatchMedia(true);
    void new Dialogs().promptMoveTarget('A1:B2', 'C1', () => null);
    const title = document.querySelector<HTMLElement>('.dialog-title')!;
    // `showModal()` focuses the first control unless something asks for the focus.
    expect(title.hasAttribute('autofocus')).toBe(true);
    expect(document.activeElement).toBe(title);
  });

  it('accepts with Enter from the title, as from the field', async () => {
    stubMatchMedia(true);
    const answer = new Dialogs().promptMoveTarget('A1:B2', 'C1', () => null);
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await expect(answer).resolves.toBe('C1');
  });

  it('focuses the first field on a mouse device', () => {
    stubMatchMedia(false);
    void new Dialogs().promptMoveTarget('A1:B2', 'C1', () => null);
    expect(document.activeElement).toBe(document.querySelector('.move-target-input'));
    expect(document.querySelector('.dialog-title')!.hasAttribute('autofocus')).toBe(false);
  });

  it('leaves the list of a docked panel alone on a touch screen', () => {
    stubMatchMedia(true);
    void openSidePanel({ title: 'Filter', icon: Funnel, fallback: null }, (body) => {
      const select = document.createElement('select');
      select.setAttribute('data-autofocus', 'true');
      body.append(select);
    });
    const panel = document.querySelector<HTMLElement>('.side-panel')!;
    expect(document.activeElement).toBe(panel);
    panel.remove();
  });
});
