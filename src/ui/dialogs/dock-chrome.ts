// SPDX-License-Identifier: MIT
/**
 * The chrome a top- or bottom-docked side panel sits between and never
 * covers, measured live so the panels follow its actual height (#399/#541):
 * the menu bar and book tabs above, the worksheet tabs, status bar and, on a
 * phone, the action bar below (see `src/ui/dialogs/side-panel.ts`).
 */

/** The live height of the status bar (always visible, even in welcome mode). */
function statusBarHeight(): number {
  return document.querySelector('.status-bar')?.getBoundingClientRect().height ?? 0;
}

/** The live height of the phone's action bar below the status bar (0 where it is hidden: wider than a phone). */
function actionBarHeight(): number {
  return document.querySelector('.action-bar')?.getBoundingClientRect().height ?? 0;
}

/**
 * Where a bottom-docked panel ends: just above the bottom chrome, the
 * worksheet tab strip, the status bar and, on a phone, the action bar
 * (design system D-56), which it never covers, and the safe-area padding
 * below them (`#app`, base.css: the home indicator of a notched phone).
 */
export function bottomChromeInset(): number {
  const app = document.getElementById('app');
  const padding = app ? Number.parseFloat(getComputedStyle(app).paddingBottom) || 0 : 0;
  return sheetBarHeight() + statusBarHeight() + actionBarHeight() + padding;
}

/**
 * Where a top-docked panel starts: just below the top chrome — the menu bar
 * and the book tab strip, whether stacked or sharing one row on a wide
 * window (#596) — which is exactly where `#app-content` begins. On a phone,
 * which has no menu bar (design system D-56), that is just below the tab
 * strip.
 * 0 when no app shell is mounted (e.g. a unit test).
 */
export function topChromeInset(): number {
  const content = document.getElementById('app-content');
  return content ? Math.max(0, content.getBoundingClientRect().top) : 0;
}

/** The live height of the worksheet tab strip (0 when hidden, e.g. a plain
 * CSV document, which has no worksheet strip, or the welcome screen). Also 0
 * when the strip stands as a column beside the grid (View > Sheet Tabs on
 * the Left): it then takes no height from the bottom edge. */
function sheetBarHeight(): number {
  const bar = document.querySelector<HTMLElement>('.sheet-bar');
  if (!bar || bar.hidden || getComputedStyle(bar).flexDirection === 'column') {
    return 0;
  }
  return bar.getBoundingClientRect().height;
}
