// SPDX-License-Identifier: MIT

/**
 * Whether the app is installed and runs in a window of its own, not in a
 * browser tab. Such a window has no browser tabs, so the browser hands the
 * page keys that a tab never gets: Ctrl+W above all.
 */

function displayModeIs(mode: 'standalone' | 'browser'): boolean {
  return (
    typeof globalThis.matchMedia === 'function' && globalThis.matchMedia(`(display-mode: ${mode})`).matches
  );
}

let ownWindow = displayModeIs('standalone');

/**
 * Asked each time, because a running app can be moved between its window and
 * a tab. Full screen (F11) is a display mode of its own and does not say
 * which of the two is under it, so the last answer stands.
 */
export function isAppWindow(): boolean {
  if (displayModeIs('standalone')) {
    ownWindow = true;
  } else if (displayModeIs('browser')) {
    ownWindow = false;
  }
  return ownWindow;
}

/** The key the menus show for Close File: Ctrl+W wherever it reaches the app. */
export function closeFileShortcut(): string {
  return isAppWindow() ? 'Ctrl+W' : 'Alt+W';
}
