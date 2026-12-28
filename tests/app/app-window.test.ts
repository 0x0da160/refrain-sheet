// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The installed app's own window: how it is told from a browser tab, and its title bar. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeFileShortcut, installWindowTitle, isAppWindow } from '../../src/app/app-window';

type DisplayMode = 'browser' | 'standalone' | 'fullscreen';

let mode: DisplayMode;
let listeners: Array<() => void>;

/** The window changes to another display mode, as when it is moved to a tab. */
function changeTo(next: DisplayMode): void {
  mode = next;
  listeners.forEach((listener) => listener());
}

beforeEach(() => {
  mode = 'browser';
  listeners = [];
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === `(display-mode: ${mode})`,
    addEventListener: (_type: string, listener: () => void) => listeners.push(listener),
  }));
  isAppWindow();
  document.title = 'Refrain Sheet — a page title for search';
});

afterEach(() => vi.unstubAllGlobals());

describe('isAppWindow', () => {
  it('is true only in the window of the installed app', () => {
    expect(isAppWindow()).toBe(false);
    changeTo('standalone');
    expect(isAppWindow()).toBe(true);
  });

  it('keeps its answer in full screen, which either can be in', () => {
    changeTo('fullscreen');
    expect(isAppWindow()).toBe(false);
    changeTo('standalone');
    isAppWindow();
    changeTo('fullscreen');
    expect(isAppWindow()).toBe(true);
  });

  it('decides which key the menus show for Close File', () => {
    expect(closeFileShortcut()).toBe('Alt+W');
    changeTo('standalone');
    expect(closeFileShortcut()).toBe('Ctrl+W');
  });
});

describe('installWindowTitle', () => {
  it('leaves the title of a browser tab as the page has it', () => {
    installWindowTitle();
    expect(document.title).toBe('Refrain Sheet — a page title for search');
  });

  it("is the app's name alone in its own window, and the page's title again in a tab", () => {
    mode = 'standalone';
    installWindowTitle();
    expect(document.title).toBe('Refrain Sheet');
    changeTo('browser');
    expect(document.title).toBe('Refrain Sheet — a page title for search');
  });
});
