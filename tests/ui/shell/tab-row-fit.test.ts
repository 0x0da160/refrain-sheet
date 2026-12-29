// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The document tabs share the menu bar's row only while they fit between
 * the logotype and the menu names with the action search (#596):
 * the search is an icon where its field would leave too little (D-99).
 * `updateShellLayout` compares `#app`'s content width — which a
 * left/right-docked side panel narrows through padding — with the menu
 * bar's parts at their natural widths, wherever the row puts them.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MIN_SEARCH_FIELD_PX,
  MIN_SHARED_TAB_STRIP_PX,
  SEARCH_AS_ICON_CLASS,
  TABS_IN_MENU_ROW_CLASS,
  updateShellLayout,
} from '../../../src/ui/shell/tab-row-fit';

function rect(left: number, right: number): DOMRect {
  return {
    left,
    right,
    top: 0,
    bottom: 32,
    width: right - left,
    height: 32,
    x: left,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect;
}

function child(parent: HTMLElement, className: string, left: number, right: number): HTMLElement {
  const element = document.createElement('div');
  element.className = className;
  element.getBoundingClientRect = () => rect(left, right);
  parent.append(element);
  return element;
}

/**
 * `#app > .menu-bar` packed at the start, as on its own row: a hidden icon,
 * the logotype ending at 92px with an 8px end margin, and the menu names
 * from 100px to 540px, so the bar's natural width with its 4px end padding
 * is 544px.
 */
function mountShell(appWidth: number): HTMLElement {
  const app = document.createElement('div');
  app.id = 'app';
  Object.defineProperty(app, 'clientWidth', { configurable: true, get: () => appWidth });
  const menuBar = child(app, 'menu-bar', 0, appWidth);
  menuBar.style.paddingRight = '4px';
  child(menuBar, 'app-icon', 0, 0).style.display = 'none';
  child(menuBar, 'app-logotype', 4, 92).style.marginRight = '8px';
  child(menuBar, 'menu-row', 100, 540);
  document.body.append(app);
  return app;
}

beforeEach(() => {
  document.body.textContent = '';
});

describe('updateShellLayout', () => {
  it('puts the tabs in the menu row when enough width is left beside the menu names', () => {
    const app = mountShell(1280);
    updateShellLayout();
    expect(app.classList.contains(TABS_IN_MENU_ROW_CLASS)).toBe(true);
  });

  it('keeps the tabs on their own row when a docked side panel narrows the app', () => {
    const app = mountShell(1280);
    updateShellLayout();
    // 1280 - 700 of reserved panel space leaves 580px: 544px of menu bar
    // plus 36px, under the minimum tab strip width.
    app.style.paddingRight = '700px';
    updateShellLayout();
    expect(app.classList.contains(TABS_IN_MENU_ROW_CLASS)).toBe(false);

    app.style.paddingRight = '';
    updateShellLayout();
    expect(app.classList.contains(TABS_IN_MENU_ROW_CLASS)).toBe(true);
  });

  it('switches exactly at the minimum tab strip width', () => {
    // Natural menu bar width: 540px row edge + 4px end padding.
    const fits = mountShell(544 + MIN_SHARED_TAB_STRIP_PX);
    updateShellLayout();
    expect(fits.classList.contains(TABS_IN_MENU_ROW_CLASS)).toBe(true);

    document.body.textContent = '';
    const tooNarrow = mountShell(544 + MIN_SHARED_TAB_STRIP_PX - 1);
    updateShellLayout();
    expect(tooNarrow.classList.contains(TABS_IN_MENU_ROW_CLASS)).toBe(false);
  });

  it('has the action search give up its field before the tabs give up the row', () => {
    // As in the shared row: the menu names and the action search are packed at
    // the right end. Natural width: 100px of logotype, 440px of menu names,
    // 12px and the search (208px, or 28px as an icon), and 4px of end padding.
    const mount = (appWidth: number): { app: HTMLElement; search: HTMLElement } => {
      document.body.textContent = '';
      const app = mountShell(appWidth);
      const menuBar = app.querySelector<HTMLElement>('.menu-bar')!;
      const menuRow = menuBar.querySelector<HTMLElement>('.menu-row')!;
      menuRow.style.marginRight = '12px';
      menuRow.getBoundingClientRect = () => rect(900, 1340);
      const search = child(menuBar, 'action-search', 1352, 1560);
      search.style.minWidth = '28px';
      search.style.maxWidth = '208px';
      const input = document.createElement('input');
      input.setAttribute('aria-label', 'Search actions (Alt+/)');
      search.append(input);
      return { app, search };
    };
    const layout = (app: HTMLElement): boolean[] =>
      [TABS_IN_MENU_ROW_CLASS, SEARCH_AS_ICON_CLASS].map((name) => app.classList.contains(name));

    const roomy = mount(764 + MIN_SHARED_TAB_STRIP_PX);
    updateShellLayout();
    expect(layout(roomy.app)).toEqual([true, false]);
    expect(roomy.search.dataset.tooltip).toBeUndefined();

    const narrower = mount(764 + MIN_SHARED_TAB_STRIP_PX - 1);
    updateShellLayout();
    expect(layout(narrower.app)).toEqual([true, true]);
    // The icon has no words, so its tooltip names it and its key.
    expect(narrower.search.dataset.tooltip).toBe('Search actions (Alt+/)');

    const narrowest = mount(584 + MIN_SHARED_TAB_STRIP_PX);
    updateShellLayout();
    expect(layout(narrowest.app)).toEqual([true, true]);

    // On a row of its own the menu bar has room for the field again.
    const tooNarrow = mount(584 + MIN_SHARED_TAB_STRIP_PX - 1);
    updateShellLayout();
    expect(layout(tooNarrow.app)).toEqual([false, false]);
    expect(tooNarrow.search.dataset.tooltip).toBeUndefined();

    // A panel docked in a small window: less than a few words of the field.
    const room = (width: number): boolean[] => {
      const { app } = mount(556 + width);
      updateShellLayout();
      return layout(app);
    };
    expect(room(MIN_SEARCH_FIELD_PX)).toEqual([false, false]);
    expect(room(MIN_SEARCH_FIELD_PX - 1)).toEqual([false, true]);
  });

  it('starts the tabs after a column of sheet tabs wider than the logotype', () => {
    // 1280 - 544 leaves 736px; a 600px column of sheet tabs, wider than the
    // 100px logotype, leaves 1280 - 600 - 444 = 236px, under the minimum.
    const app = mountShell(1280);
    const body = document.createElement('div');
    body.className = 'app-body';
    app.append(body);
    const sheetBar = child(body, 'sheet-bar', 0, 600);
    sheetBar.style.display = 'flex';
    sheetBar.style.flexDirection = 'column';
    updateShellLayout();
    expect(app.classList.contains(TABS_IN_MENU_ROW_CLASS)).toBe(false);

    // A plain CSV document has no sheet tabs.
    sheetBar.hidden = true;
    updateShellLayout();
    expect(app.classList.contains(TABS_IN_MENU_ROW_CLASS)).toBe(true);

    // Sheet tabs in a row under the grid take nothing from the top row.
    sheetBar.hidden = false;
    sheetBar.style.flexDirection = 'row';
    updateShellLayout();
    expect(app.classList.contains(TABS_IN_MENU_ROW_CLASS)).toBe(true);
  });

  it('does nothing without an app shell', () => {
    expect(() => updateShellLayout()).not.toThrow();
  });
});
