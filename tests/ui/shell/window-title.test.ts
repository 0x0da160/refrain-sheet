// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
// The title bar of the installed app's window (src/ui/shell/window-title.ts):
// what it says of the file in front, and when it must not name it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAppWindow } from '../../../src/app/app-window';
import { setLocale } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { HISTORY_TITLE_MS, installWindowTitle } from '../../../src/ui/shell/window-title';
import { doc } from '../../support/helpers';

const PAGE_TITLE = 'Refrain Sheet — a page title for search';

let state: AppState;
let mode: 'browser' | 'standalone';
let modeListeners: Array<() => void>;
let windowListeners: Array<[string, EventListener]>;

/** The app's name and `parts`, with an em space between them. */
const titleOf = (...parts: string[]): string => ['Refrain Sheet', ...parts].join('\u2003');

/** The window moves between a tab and a window of its own. */
function moveTo(next: typeof mode): void {
  mode = next;
  modeListeners.forEach((listener) => listener());
}

/** Install it in a page that has loaded, and wait until it may name the file. */
function installed(): void {
  installWindowTitle(state);
  vi.advanceTimersByTime(HISTORY_TITLE_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
  setLocale('en');
  mode = 'standalone';
  modeListeners = [];
  windowListeners = [];
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === `(display-mode: ${mode})`,
    addEventListener: (_type: string, listener: () => void) => modeListeners.push(listener),
  }));
  vi.stubGlobal('navigator', { userAgentData: { mobile: false } });
  isAppWindow();
  document.title = PAGE_TITLE;
  state = new AppState();
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation(((type: string, listener: EventListener) => {
    windowListeners.push([type, listener]);
    add(type, listener);
  }) as typeof window.addEventListener);
});

afterEach(() => {
  windowListeners.forEach(([type, listener]) => window.removeEventListener(type, listener));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the title of the installed app's window", () => {
  it('is the name of the app alone while no file is open', () => {
    installed();
    expect(document.title).toBe('Refrain Sheet');
  });

  it('names the file in front, where it is saved and what state it is in', () => {
    installed();
    const tab = state.addTab('sales.csv', doc('a,b\n1,2\n'), { name: 'sales.csv' } as FileSystemFileHandle);
    expect(document.title).toBe(titleOf('sales.csv', 'This device'));

    state.editCell(tab, 1, 0, '9');
    expect(document.title).toBe(titleOf('sales.csv', 'This device', 'Unsaved changes'));

    state.undo(tab);
    state.setReadOnly(tab, true);
    expect(document.title).toBe(titleOf('sales.csv', 'This device', 'Protected'));
  });

  it('follows the file in front, and drops it when the last one closes', () => {
    installed();
    const first = state.addTab('first.csv', doc('a\n'), null);
    const second = state.addTab('second.csv', doc('b\n'), null);
    expect(document.title).toContain('second.csv');
    state.activateTab(first.id);
    expect(document.title).toContain('first.csv');
    state.closeTab(first.id);
    state.closeTab(second.id);
    expect(document.title).toBe('Refrain Sheet');
  });

  it('says once that a new file has not been saved', () => {
    installed();
    const tab = state.addTab('Untitled.csv', doc('a\n'), null);
    state.editCell(tab, 0, 0, 'x');
    expect(document.title).toBe(titleOf('Untitled.csv', 'Not saved yet'));
  });

  it('says that nobody can tell whether a downloaded file was saved, until it is edited again', () => {
    installed();
    const tab = state.addTab('sales.csv', doc('a\n'), null);
    Object.assign(tab, { fileSize: 2, isUnconfirmed: true });
    state.emit('doc');
    const place = 'Opened without a save location (Save downloads it)';
    expect(document.title).toBe(titleOf('sales.csv', place, 'Save not confirmed'));
    state.editCell(tab, 0, 0, 'x');
    expect(document.title).toBe(titleOf('sales.csv', place, 'Unsaved changes'));
  });

  it('is in the language of the app', () => {
    installed();
    state.addTab('sales.csv', doc('a\n'), null);
    setLocale('ja');
    expect(document.title).toBe(titleOf('sales.csv', 'まだ保存していません'));
  });

  it('leaves the title of a browser tab as the page has it', () => {
    moveTo('browser');
    installed();
    state.addTab('sales.csv', doc('a\n'), null);
    expect(document.title).toBe(PAGE_TITLE);
    moveTo('standalone');
    expect(document.title).toContain('sales.csv');
    moveTo('browser');
    expect(document.title).toBe(PAGE_TITLE);
  });
});

describe('keeping file names out of the browsing history', () => {
  it('names no file until the browser has stopped copying the title', () => {
    installWindowTitle(state);
    state.addTab('sales.csv', doc('a\n'), null);
    vi.advanceTimersByTime(HISTORY_TITLE_MS - 1);
    expect(document.title).toBe('Refrain Sheet');
    vi.advanceTimersByTime(1);
    expect(document.title).toContain('sales.csv');
  });

  it('counts from when the page has loaded', () => {
    const loading = vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
    installWindowTitle(state);
    state.addTab('sales.csv', doc('a\n'), null);
    vi.advanceTimersByTime(HISTORY_TITLE_MS * 3);
    expect(document.title).toBe('Refrain Sheet');
    loading.mockReturnValue('complete');
    window.dispatchEvent(new Event('load'));
    vi.advanceTimersByTime(HISTORY_TITLE_MS);
    expect(document.title).toContain('sales.csv');
  });

  it('takes the file out before a reload, and puts it back if the page stays', () => {
    installed();
    state.addTab('sales.csv', doc('a\n'), null);
    window.dispatchEvent(new Event('beforeunload'));
    expect(document.title).toBe('Refrain Sheet');
    vi.advanceTimersByTime(HISTORY_TITLE_MS);
    expect(document.title).toContain('sales.csv');
  });

  it.each([
    ['a phone, which has no title bar', { userAgentData: { mobile: true } }],
    ['a browser other than Chrome and Edge', {}],
  ])('names no file on %s', (_where, nav) => {
    vi.stubGlobal('navigator', nav);
    installed();
    state.addTab('sales.csv', doc('a\n'), null);
    expect(document.title).toBe('Refrain Sheet');
  });
});
