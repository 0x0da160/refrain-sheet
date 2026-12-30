// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
// Close File from its key (src/ui/shell/input.ts). In the installed app's own
// window an untaken Ctrl+W closes the window, so when the key is taken matters
// as much as what it does.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { AppState } from '../../../src/app/state';
import { installShortcuts } from '../../../src/ui/shell/input';
import type { Surfaces } from '../../../src/ui/shell/surfaces';
import { doc } from '../../support/helpers';
import { stubUi } from '../../support/stub-ui';

let state: AppState;
let listener: (event: KeyboardEvent) => void;

beforeEach(() => {
  document.body.textContent = '';
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' }));
  state = new AppState();
  const surfaces = { grid: { isNavigating: () => false } } as unknown as Surfaces;
  const add = vi.spyOn(window, 'addEventListener');
  installShortcuts(state, new Commands(state, stubUi(), document), surfaces);
  listener = add.mock.calls.find(([type]) => type === 'keydown')![1] as typeof listener;
  add.mockRestore();
});

afterEach(() => {
  window.removeEventListener('keydown', listener);
  vi.unstubAllGlobals();
});

/** Presses Ctrl+W; true when the app took the key from the browser. */
function pressCtrlW(init: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent('keydown', {
    key: 'w',
    code: 'KeyW',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event.defaultPrevented;
}

const names = (): string[] => state.tabs.map((tab) => tab.name);

describe('Ctrl+W in the window of the installed app', () => {
  it('closes the file in front, and leaves the key to the window once no file is open', async () => {
    state.addTab('a.csv', doc('a\n'), null);
    state.addTab('b.csv', doc('b\n'), null);
    expect(pressCtrlW()).toBe(true);
    await vi.waitFor(() => expect(names()).toEqual(['a.csv']));
    expect(pressCtrlW()).toBe(true);
    await vi.waitFor(() => expect(names()).toEqual([]));
    expect(pressCtrlW()).toBe(false);
  });

  it('closes one file however long the key is held, and never the window', () => {
    state.addTab('a.csv', doc('a\n'), null);
    expect(pressCtrlW({ repeat: true })).toBe(true);
    expect(names()).toEqual(['a.csv']);
    state.closeTab(state.tabs[0].id);
    expect(pressCtrlW({ repeat: true })).toBe(true);
  });

  it('does nothing while a dialog is up', () => {
    state.addTab('a.csv', doc('a\n'), null);
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.append(dialog);
    expect(pressCtrlW()).toBe(true);
    expect(names()).toEqual(['a.csv']);
  });

  it('takes what is being typed in a field before it closes the file', async () => {
    const tab = state.addTab('a.csv', doc('a\n'), null);
    const field = document.createElement('input');
    field.addEventListener('blur', () => state.editCell(tab, 0, 0, field.value));
    document.body.append(field);
    field.focus();
    field.value = 'typed';
    const isDirtyAtClose: boolean[] = [];
    vi.spyOn(Commands.prototype, 'closeTab').mockImplementation(async (closing) => {
      isDirtyAtClose.push(closing.doc.isDirty);
    });
    expect(pressCtrlW()).toBe(true);
    expect(isDirtyAtClose).toEqual([true]);
    // The file is still open (Cancel): the keyboard is back in the field.
    await vi.waitFor(() => expect(document.activeElement).toBe(field));
    vi.restoreAllMocks();
  });
});
