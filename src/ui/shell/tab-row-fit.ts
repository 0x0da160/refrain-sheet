// SPDX-License-Identifier: MIT

/**
 * The narrowest the document tab strip may get when it shares the menu
 * bar's row; any less and the tabs keep their own row instead.
 */
export const MIN_SHARED_TAB_STRIP_PX = 240;

/**
 * The narrowest the action search's field may get where the tabs have a row
 * of their own; any less shows hardly a word of it, and it is an icon.
 */
export const MIN_SEARCH_FIELD_PX = 128;

/** Set on `#app` while the document tabs sit in the menu bar's row. */
export const TABS_IN_MENU_ROW_CLASS = 'tabs-in-menu-row';

/** Set on `#app` while the action search is an icon that opens when pressed. */
export const SEARCH_AS_ICON_CLASS = 'search-as-icon';

const px = (value: string): number => Number.parseFloat(value) || 0;

/** The width of the action search (menu-bar.css): the field's, or the icon's alone. */
function searchWidth(search: HTMLElement | null, asIcon: boolean): number {
  if (!search) {
    return 0;
  }
  const style = getComputedStyle(search);
  return px(asIcon ? style.minWidth : style.maxWidth);
}

/**
 * Decides whether the document tab strip fits in the menu bar's row (#596),
 * between the logotype and the menu names with the action search, and sets
 * `TABS_IN_MENU_ROW_CLASS` on `#app` to match; the CSS in tab-bar.css does
 * the rest (desktop widths only — phones keep their own layout). It fits
 * when the app's content width, which a left/right docked side panel
 * narrows through `#app`'s padding, leaves at least `MIN_SHARED_TAB_STRIP_PX`
 * after the menu bar's own parts at their natural widths. Where only the
 * search field is in the way, it gives up its words and is an icon
 * (`SEARCH_AS_ICON_CLASS`, design system D-99); a window narrower still puts
 * the tabs back on their own row instead of wrapping the menu names or
 * squeezing the tabs away. The search has the menu bar's room to itself again
 * there, and is an icon only where that is too little for its words.
 *
 * Synchronous, so a caller that changes `#app`'s padding (docking a side
 * panel) can re-run it and then measure the resulting layout at once. A
 * no-op outside a full app shell.
 */
export function updateShellLayout(): void {
  const app = document.getElementById('app');
  const menuBar = app?.querySelector<HTMLElement>(':scope > .menu-bar');
  const menuRow = menuBar?.querySelector<HTMLElement>(':scope > .menu-row');
  if (!app || !menuBar || !menuRow) {
    return;
  }
  const style = getComputedStyle(app);
  const available = app.clientWidth - px(style.paddingLeft) - px(style.paddingRight);
  const bar = menuBar.getBoundingClientRect();
  const barStyle = getComputedStyle(menuBar);
  // Both layouts keep the logotype packed at the row's start and the menu
  // names and the action search packed together at its end, so each group
  // measures the same in either: the tabs, or free space, go between them.
  let lead = px(barStyle.paddingLeft);
  for (let child = menuRow.previousElementSibling; child; child = child.previousElementSibling) {
    if (getComputedStyle(child).display !== 'none') {
      lead = child.getBoundingClientRect().right + px(getComputedStyle(child).marginRight) - bar.left;
      break;
    }
  }
  // A column of sheet tabs (View > Sheet Tabs on the Left) stands under the
  // logotype, and the tabs start after whichever of the two is wider.
  const sheetBar = app.querySelector<HTMLElement>(':scope > .app-body .sheet-bar');
  if (sheetBar && !sheetBar.hidden && getComputedStyle(sheetBar).flexDirection === 'column') {
    lead = Math.max(lead, sheetBar.getBoundingClientRect().width);
  }
  const search = menuBar.querySelector<HTMLElement>(':scope > .action-search');
  const trail =
    menuRow.getBoundingClientRect().width +
    px(getComputedStyle(menuRow).marginRight) +
    px(barStyle.paddingRight);
  const room = available - lead - trail;
  const fits = (asIcon: boolean): boolean => room - searchWidth(search, asIcon) >= MIN_SHARED_TAB_STRIP_PX;
  const shared = fits(false) || fits(true);
  const asIcon = search !== null && !fits(false) && (shared || room < MIN_SEARCH_FIELD_PX);
  app.classList.toggle(TABS_IN_MENU_ROW_CLASS, shared);
  app.classList.toggle(SEARCH_AS_ICON_CLASS, asIcon);
  // The icon alone says what it is, and its key, in a tooltip.
  const name = search?.querySelector('input')?.getAttribute('aria-label');
  if (search && asIcon && name) {
    search.dataset.tooltip = name;
  } else if (search) {
    delete search.dataset.tooltip;
  }
}

/**
 * Keeps `updateShellLayout` current as the window resizes, as the menu
 * names change width (a language switch), and as a column of sheet tabs is
 * shown, hidden or resized.
 * Side-panel docking calls `updateShellLayout` itself, synchronously.
 */
export function installShellLayout(): void {
  updateShellLayout();
  const app = document.getElementById('app');
  const menuRow = app?.querySelector<HTMLElement>(':scope > .menu-bar .menu-row');
  if (!app || !menuRow || typeof ResizeObserver === 'undefined') {
    return;
  }
  const observer = new ResizeObserver(() => updateShellLayout());
  observer.observe(app);
  observer.observe(menuRow);
  const sheetBar = app.querySelector<HTMLElement>(':scope > .app-body .sheet-bar');
  if (sheetBar) {
    observer.observe(sheetBar);
  }
}
