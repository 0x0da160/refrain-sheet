// SPDX-License-Identifier: MIT
import { Check } from 'lucide';
import type { Commands } from '../../app/commands';
import { t } from '../../app/i18n';
import { isPhoneWidth } from '../../app/phone-layout';
import { rememberAction } from '../../app/recent-actions';
import { createAppIcon, createAppLogotype } from '../app-icon';
import { el } from '../dom';
import { ICON_BY_COMMAND } from '../command-icons';
import { createIcon } from '../icon';
import { menuItemsUnavailable } from '../menu-availability';
import { playOpening } from '../opening-motion';
import { onViewportResize, positionPopup, rectOf } from '../popup';

import { ActionSearch } from './action-search';
import { AllActions } from './all-actions';
import { itemLabel, offeredItems } from './menu-items';
import { defaultMenus, shortcutLabel, type MenuChecks, type MenuDef, type MenuItemDef } from './menus';
import { barButton, partButton } from '../components/button';
import { setTooltip } from '../tooltip';

/**
 * Desktop-style menu bar. Fully keyboard operable: Enter/Space or ArrowDown
 * opens a menu, arrows navigate, Esc closes, Left/Right switch menus, and
 * ArrowRight/ArrowLeft open and close a submenu (and a submenu's own
 * submenu, one level deeper at most by convention). Every item simply runs a
 * command; the command layer is shared with context menus, shortcuts, and
 * drag-and-drop.
 *
 * Both the drop-down and any open submenu are placed by the shared
 * viewport-aware helper (`positionPopup`), so they flip or clamp instead of
 * being clipped near a window edge, and become scrollable rather than
 * overflowing when the viewport is shorter than the menu. Placement is
 * recomputed on every render — which is what a locale switch, a zoom change,
 * or opening a submenu triggers — and on window/visual-viewport resize.
 */
export class MenuBar {
  readonly element: HTMLElement;
  /**
   * The action search after the menu names (design system D-54). Kept
   * across renders, so the field keeps its text and the keyboard.
   */
  readonly search: ActionSearch;
  /**
   * The phone's whole-screen list of the same menus (design system D-56),
   * opened from the bottom action bar. The phone hides the menu bar.
   */
  readonly allActions: AllActions;
  private menus: MenuDef[];
  private openIndex: number | null = null;
  /**
   * `labelKey`s of the open submenu parents, outermost first: `[a]` is a
   * submenu open in the current menu, `[a, b]` one open inside it.
   */
  private openPath: string[] = [];
  /** The mounted submenu lists, outermost first (in `document.body`, so they are never clipped). */
  private submenuEls: HTMLElement[] = [];

  constructor(
    private readonly commands: Commands,
    checks: MenuChecks,
  ) {
    this.menus = defaultMenus(checks);
    this.element = el('div', { className: 'menu-bar' });
    this.search = new ActionSearch(commands, this.menus, shortcutLabel);
    this.element.append(this.search.element);
    this.allActions = new AllActions(commands, this.menus);
    document.addEventListener('mousedown', (event) => {
      const target = event.target as Node | null;
      // The action search closes an open menu like any other click outside it.
      const inSearch = this.search.element.contains(target);
      const insideBar = this.element.contains(target) && !inSearch;
      const insideSubmenu = Boolean(target && this.submenuEls.some((list) => list.contains(target)));
      if (insideBar || insideSubmenu) {
        return;
      }
      if (this.openIndex !== null) {
        this.openIndex = null;
        this.openPath = [];
        this.render();
      }
    });
    // The open menu must stay inside the viewport when it changes size.
    const replace = (): void => {
      if (this.openIndex !== null) {
        this.placePopups();
      }
    };
    window.addEventListener('resize', replace);
    // Coalesced across every subscriber onto one shared rAF tick — see
    // `onViewportResize` — rather than the menu bar doing its own
    // independent measure/write on every `visualViewport` resize event.
    // `MenuBar` is a session-lived singleton with no teardown path, same as
    // the plain `window` listener just above, so the returned unsubscribe
    // is intentionally left unused.
    onViewportResize(replace);
    this.render();
  }

  /**
   * Alt+/: the action search, with the keyboard in it. A phone has no menu
   * bar, so its search at the top of All Actions takes the keyboard instead.
   */
  openSearch(): void {
    if (this.openIndex !== null) this.closeMenu();
    if (isPhoneWidth()) {
      this.allActions.open({ search: true });
      return;
    }
    this.search.open();
  }

  /**
   * Re-render only when a menu is open: a closed bar shows no state a
   * worksheet switch changes, and rebuilding it (logotype, every top-level
   * button) is a measurable part of switching worksheets.
   */
  refreshOpenMenu(): void {
    if (this.openIndex !== null) {
      this.render();
    }
  }

  render(): void {
    // Submenus live in document.body, so they must be torn down explicitly
    // before the list that owns them is rebuilt.
    this.submenuEls.forEach((list) => list.remove());
    this.submenuEls = [];
    // Everything but the action search, which stays put (and keeps focus).
    for (const child of Array.from(this.element.children)) {
      if (child !== this.search.element) child.remove();
    }
    // Two theme-aware brand assets: the full icon+wordmark logotype the
    // menu bar shows, and the compact decorative icon + visually-hidden name
    // that styles.css keeps hidden (a phone hides the whole menu bar and has
    // the bottom action bar instead, design system D-56). Explicit
    // width/height on both reserve space so neither ever shifts layout or
    // stretches; both stay crisp at any DPI and swap to the dark-theme
    // variant with the theme.
    this.element.prepend(
      createAppIcon('app-icon', 20),
      el('span', { className: 'app-name', text: t('app.title') }),
      createAppLogotype('app-logotype', 22),
    );
    const row = el('div', { className: 'menu-row', attrs: { id: 'menu-bar-row', role: 'menubar' } });
    this.menus.forEach((menu, index) => {
      const wrapper = el('div', { className: 'menu' });
      const label = menu.labelKey.includes('.') ? t(menu.labelKey) : menu.labelKey;
      const button = barButton({
        label: label,
        className: 'menu-name',
        attrs: {
          'aria-haspopup': 'true',
          'aria-expanded': this.openIndex === index ? 'true' : 'false',
          'data-menu': menu.labelKey,
        },
      });
      button.addEventListener('click', () => {
        if (this.openIndex === index) {
          this.closeMenu();
        } else {
          this.openMenu(index);
        }
      });
      button.addEventListener('mouseenter', () => {
        if (this.openIndex !== null && this.openIndex !== index) {
          this.openMenu(index);
        }
      });
      button.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          this.openMenu(index);
        } else if (event.key === 'ArrowRight') {
          this.focusTopButton(index + 1);
        } else if (event.key === 'ArrowLeft') {
          this.focusTopButton(index - 1);
        }
      });
      wrapper.append(button);
      if (this.openIndex === index) {
        wrapper.append(this.buildList(menu.items, index));
      }
      row.append(wrapper);
    });
    this.search.element.before(row);
    document.body.append(...this.submenuEls);
    if (this.openIndex !== null) {
      this.placePopups();
    }
  }

  /**
   * Place the open drop-down (and any submenus) against the visual viewport.
   * Runs after every render, because a render is exactly what a locale change,
   * a state change, or opening a submenu produces. Each submenu is placed
   * after its parent list, beside that list's expanded item.
   */
  private placePopups(): void {
    const list = this.element.querySelector<HTMLElement>('.menu > .menu-list');
    const button = list?.parentElement?.querySelector('button');
    if (!list || !button) {
      return;
    }
    positionPopup(list, { kind: 'below', rect: rectOf(button) });
    let parentList = list;
    for (const submenu of this.submenuEls) {
      const parentItem = parentList.querySelector<HTMLElement>('.menu-item[aria-expanded="true"]');
      if (!parentItem) {
        return;
      }
      positionPopup(submenu, { kind: 'beside', rect: rectOf(parentItem) });
      parentList = submenu;
    }
  }

  /** One list of the open menu: `depth` 0 is the drop-down, 1 a submenu, 2 a submenu's submenu. */
  private buildList(items: Array<MenuItemDef | 'separator'>, menuIndex: number, depth = 0): HTMLElement {
    const nested = depth > 0;
    const list = el('div', {
      className: nested ? 'floating-list menu-list submenu' : 'floating-list menu-list',
      attrs: { role: 'menu' },
    });
    for (const item of offeredItems(items)) {
      if (item === 'separator') {
        list.append(el('hr', { className: 'menu-separator' }));
        continue;
      }
      const resolvedLabelKey = typeof item.labelKey === 'function' ? item.labelKey() : item.labelKey;
      const label = resolvedLabelKey.includes('.') ? t(resolvedLabelKey) : resolvedLabelKey;
      if (item.submenu && item.submenu.length > 0) {
        list.append(this.buildSubmenuParent(item, item.submenu, list, menuIndex, label, depth));
        continue;
      }
      if (item.heading || !item.command) {
        // Non-interactive group heading (e.g. "Spreadsheet Font"). Skipped by
        // arrow-key navigation, which only visits `.menu-item` buttons.
        list.append(
          el('div', {
            className: 'menu-heading',
            text: label,
            attrs: { role: 'presentation' },
          }),
        );
        continue;
      }
      const command = item.command;
      const checked = item.checked ? item.checked() : null;
      // A checkable item's checkmark and a plain item's decorative icon
      // share the same reserved left-hand column — never both at once — so
      // adding icons never widens the menu (#393).
      const icon = checked === null ? (item.icon ?? ICON_BY_COMMAND[command]) : undefined;
      const button = partButton(
        'menu-item',
        {
          attrs: {
            role: checked === null ? 'menuitem' : 'menuitemcheckbox',
            ...(checked === null ? {} : { 'aria-checked': String(checked) }),
            'data-command': command,
          },
        },
        [
          el(
            'span',
            { className: 'check', attrs: { 'aria-hidden': 'true' } },
            checked ? [createIcon(Check, 'check-icon', 14)] : icon ? [createIcon(icon, 'item-icon', 14)] : [],
          ),
          itemLabel(label, item.labelFont),
          el('span', {
            className: 'shortcut',
            text: shortcutLabel(item.shortcut),
          }),
        ],
      );
      button.disabled = !this.commands.isEnabled(command);
      const disabledReason = button.disabled ? this.commands.disabledReason(command) : null;
      if (disabledReason) {
        setTooltip(button, disabledReason);
      }
      button.addEventListener('click', () => {
        this.closeMenu();
        // Listed by the action search while its field is empty.
        rememberAction(command);
        void this.commands.run(command);
      });
      button.addEventListener('mouseenter', () => {
        // Moving onto a plain item dismisses a sibling's open submenu.
        if (this.openPath.length > depth) {
          this.setOpenPath(this.openPath.slice(0, depth));
        }
      });
      button.addEventListener('keydown', (event) =>
        this.onItemKeyDown(event, list, button, menuIndex, depth),
      );
      list.append(button);
    }
    return list;
  }

  /** A menu entry that opens a nested list (e.g. View > Spreadsheet Zoom), at `depth` of its own list. */
  private buildSubmenuParent(
    item: MenuItemDef,
    submenu: Array<MenuItemDef | 'separator'>,
    list: HTMLElement,
    menuIndex: number,
    label: string,
    depth: number,
  ): HTMLButtonElement {
    // Submenu parents always use the plain-string form in practice (only
    // leaf items need state-dependent wording), but resolve defensively so
    // the identity key in openPath is always a plain string.
    const key = typeof item.labelKey === 'function' ? item.labelKey() : item.labelKey;
    const expanded = this.openPath[depth] === key;
    // Greyed when nothing inside can be used now, yet never `disabled`: it
    // still opens, so the greyed items and their reasons can be read.
    const unavailable = menuItemsUnavailable(submenu, this.commands);
    const button = partButton(
      'menu-item',
      {
        className: 'has-submenu',
        attrs: {
          role: 'menuitem',
          'aria-haspopup': 'menu',
          'aria-expanded': String(expanded),
          'data-submenu': key,
          ...(unavailable ? { 'aria-disabled': 'true' } : {}),
        },
      },
      [
        el(
          'span',
          { className: 'check', attrs: { 'aria-hidden': 'true' } },
          item.icon ? [createIcon(item.icon, 'item-icon', 14)] : [],
        ),
        el('span', { className: 'label', text: label }),
        el('span', { className: 'submenu-arrow', attrs: { 'aria-hidden': 'true' } }),
      ],
    );
    const open = (focusFirst: boolean): void => {
      // Hovering an already open parent keeps any submenu open inside it.
      if (expanded && !focusFirst) {
        return;
      }
      this.setOpenPath([...this.openPath.slice(0, depth), key], focusFirst);
    };
    button.addEventListener('click', () => open(false));
    button.addEventListener('mouseenter', () => open(false));
    button.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open(true);
        return;
      }
      this.onItemKeyDown(event, list, button, menuIndex, depth);
    });
    if (expanded) {
      // Mounted in document.body (by render, outermost first) so a
      // scrollable parent list cannot clip it; positioned (and mirrored
      // when needed) after the render completes. Its slot is taken before
      // it is built, so a deeper submenu lands after it.
      const index = this.submenuEls.length;
      this.submenuEls.push(el('div'));
      this.submenuEls[index] = this.buildList(submenu, menuIndex, depth + 1);
    }
    return button;
  }

  private onItemKeyDown(
    event: KeyboardEvent,
    list: HTMLElement,
    button: HTMLButtonElement,
    menuIndex: number,
    depth: number,
  ): void {
    const nested = depth > 0;
    const items = Array.from(list.querySelectorAll<HTMLButtonElement>('.menu-item')).filter(
      (item) => !item.disabled,
    );
    const current = items.indexOf(button);
    const focusAt = (index: number): void => {
      const target = items[(index + items.length) % items.length];
      target?.focus();
      // Keeps the focused entry visible when the list had to become scrollable.
      target?.scrollIntoView?.({ block: 'nearest' });
    };
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusAt(current + 1);
        return;
      case 'ArrowUp':
        event.preventDefault();
        focusAt(current - 1);
        return;
      case 'Home':
        event.preventDefault();
        focusAt(0);
        return;
      case 'End':
        event.preventDefault();
        focusAt(items.length - 1);
        return;
      case 'Escape':
        event.preventDefault();
        if (nested) {
          // Escape leaves the submenu first, never the whole menu.
          this.setOpenPath(this.openPath.slice(0, depth - 1), false, true);
          return;
        }
        this.closeMenu();
        this.focusTopButton(menuIndex);
        return;
      case 'ArrowRight':
        if (nested) {
          return; // a plain item opens nothing deeper
        }
        this.openMenu(menuIndex + 1);
        return;
      case 'ArrowLeft':
        if (nested) {
          event.preventDefault();
          this.setOpenPath(this.openPath.slice(0, depth - 1), false, true);
          return;
        }
        this.openMenu(menuIndex - 1);
        return;
      default:
        return;
    }
  }

  /**
   * Open (or close) submenus down to `path` and re-render. `focusFirst` moves
   * focus into the innermost submenu for keyboard users; `focusParent`
   * returns it to the item whose submenu was dismissed with Escape /
   * ArrowLeft. Otherwise (the pointer opened or closed a submenu) focus goes to
   * the item of the innermost submenu, or of the one just closed: the render
   * drops the item that held it, and without focus no key reaches the menu.
   */
  private setOpenPath(path: string[], focusFirst = false, focusParent = false): void {
    if (path.join('\n') === this.openPath.join('\n') && !focusFirst) {
      return;
    }
    const closed = this.openPath[path.length];
    const hadFocus = [this.element, ...this.submenuEls].some((list) => list.contains(document.activeElement));
    this.openPath = path;
    this.render();
    const innermost = this.submenuEls[this.submenuEls.length - 1];
    const listAbove = (depth: number): HTMLElement | null =>
      depth === 0
        ? this.element.querySelector<HTMLElement>('.menu > .menu-list')
        : (this.submenuEls[depth - 1] ?? null);
    const parentItem = (depth: number, key: string | undefined): HTMLButtonElement | undefined =>
      Array.from(listAbove(depth)?.querySelectorAll<HTMLButtonElement>('.menu-item.has-submenu') ?? []).find(
        (item) => item.dataset.submenu === key,
      );
    if (focusFirst && innermost) {
      // With every entry disabled, focus stays on the item that opened it.
      const first = innermost.querySelector<HTMLButtonElement>('.menu-item:not(:disabled)');
      (first ?? parentItem(path.length - 1, path[path.length - 1]))?.focus();
      return;
    }
    if (focusParent) {
      parentItem(path.length, closed)?.focus();
    } else if (hadFocus) {
      (parentItem(path.length - 1, path[path.length - 1]) ?? parentItem(path.length, closed))?.focus();
    }
  }

  private openMenu(index: number): void {
    const wrapped = (index + this.menus.length) % this.menus.length;
    const wasOpen = this.openIndex !== null;
    this.openIndex = wrapped;
    this.openPath = [];
    this.render();
    const list = this.element.querySelector<HTMLElement>('.menu > .menu-list');
    if (list && !wasOpen) {
      playOpening(list);
    }
    const first = this.element.querySelector<HTMLButtonElement>('.menu-item:not(:disabled)');
    first?.focus();
  }

  private closeMenu(): void {
    this.openIndex = null;
    this.openPath = [];
    this.render();
  }

  private focusTopButton(index: number): void {
    const buttons = this.element.querySelectorAll<HTMLButtonElement>('.menu > button');
    if (buttons.length === 0) return;
    const wrapped = (index + buttons.length) % buttons.length;
    buttons[wrapped].focus();
  }
}
