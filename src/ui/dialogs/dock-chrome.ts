// SPDX-License-Identifier: MIT
/**
 * The chrome a top- or bottom-docked side panel sits between and never
 * covers, measured live so the panels follow its actual height (#399/#541):
 * the menu bar and book tabs above, the worksheet tabs, status bar and, on a
 * phone, the action bar below (see `src/ui/dialogs/side-panel.ts`). And the
 * edge of the app that gives way to the panels.
 */

export type SidePanelPosition = 'top' | 'right' | 'bottom' | 'left';

/**
 * The live height of the row under the sheet: the worksheet tabs and the
 * status bar, beside each other or, on a phone, one over the other. With the
 * tabs in a column beside the grid (Sheet Tabs on the Left) the row
 * has no box of its own (`foot-row.css`), and only the status bar is under
 * the sheet.
 */
function footRowHeight(): number {
  const row = document.querySelector('.foot-row');
  const under = row && getComputedStyle(row).display === 'contents' ? row.querySelector('.status-bar') : row;
  return under?.getBoundingClientRect().height ?? 0;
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
  return footRowHeight() + actionBarHeight() + padding;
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

/**
 * Reserves `size` pixels along `position`'s edge so the docked side panel
 * shares the screen with the sheet as a genuine split view instead of
 * floating over it and hiding whatever is underneath (#396). A left/right
 * reservation pads `#app` itself (`box-sizing: border-box`, filling the
 * viewport), narrowing the menu bar and status bar along with everything
 * else. A top/bottom reservation instead pads `#app-content` — the flex
 * column between the two tab strips (book tabs above, worksheet tabs below)
 * — so a top dock lands below the book tab strip and a bottom dock lands
 * above the worksheet tab strip, rather than covering either one
 * (#399/#541). Given back by {@link releaseAppEdge} when the last side panel
 * closes. A no-op outside a full app shell (e.g. a unit test that never
 * mounts it).
 */
export function reserveAppEdge(position: SidePanelPosition, size: number): void {
  const app = document.getElementById('app');
  if (app) {
    app.style.paddingLeft = position === 'left' ? `${size}px` : '';
    app.style.paddingRight = position === 'right' ? `${size}px` : '';
  }
  const appContent = document.getElementById('app-content');
  if (appContent) {
    appContent.style.paddingTop = position === 'top' ? `${size}px` : '';
    appContent.style.paddingBottom = position === 'bottom' ? `${size}px` : '';
  }
  // A worksheet strip standing beside the grid (View > Sheet Tabs on the
  // Left) spans the same height as `#app-content`, so it takes the same
  // inset through these properties (sheet-bar.css) instead of sliding under
  // the panel.
  app?.style.setProperty('--dock-inset-top', position === 'top' ? `${size}px` : '0px');
  app?.style.setProperty('--dock-inset-bottom', position === 'bottom' ? `${size}px` : '0px');
}

/** Gives back what {@link reserveAppEdge} reserved. */
export function releaseAppEdge(): void {
  const app = document.getElementById('app');
  if (app) {
    app.style.paddingLeft = '';
    app.style.paddingRight = '';
  }
  const appContent = document.getElementById('app-content');
  if (appContent) {
    appContent.style.paddingTop = '';
    appContent.style.paddingBottom = '';
  }
  app?.style.removeProperty('--dock-inset-top');
  app?.style.removeProperty('--dock-inset-bottom');
}
