// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** The installed app's own window: how it is told from a browser tab. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeFileShortcut, isAppWindow } from '../../src/app/app-window';

type DisplayMode = 'browser' | 'standalone' | 'fullscreen';

let mode: DisplayMode;

beforeEach(() => {
  mode = 'browser';
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === `(display-mode: ${mode})` }));
  isAppWindow();
});

afterEach(() => vi.unstubAllGlobals());

describe('isAppWindow', () => {
  it('is true only in the window of the installed app', () => {
    expect(isAppWindow()).toBe(false);
    mode = 'standalone';
    expect(isAppWindow()).toBe(true);
  });

  it('keeps its answer in full screen, which either can be in', () => {
    mode = 'fullscreen';
    expect(isAppWindow()).toBe(false);
    mode = 'standalone';
    isAppWindow();
    mode = 'fullscreen';
    expect(isAppWindow()).toBe(true);
  });

  it('decides which key the menus show for Close File', () => {
    expect(closeFileShortcut()).toBe('Alt+W');
    mode = 'standalone';
    expect(closeFileShortcut()).toBe('Ctrl+W');
  });
});
