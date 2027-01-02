// SPDX-License-Identifier: MIT
/**
 * All Actions: the phone's whole-screen list of every command (design system
 * D-56). It opens from the bottom action bar. At the top is the same search
 * as the action search (D-54); below it the menus follow one another, each
 * under its name as a heading, with the actions used most recently first. A
 * submenu opens as a page of its own that slides in from the right, and Back
 * at the top left returns to the page before; nothing ever opens on top of
 * its parent, which a finger could not choose from. Running an action
 * closes the list first.
 *
 * The bottom action bar stays in reach under the list: a modal dialog covers
 * the page's own, so it has one of its own in the same place ({@link AllActions.bar}).
 * The icon the list was opened from closes it again (D-121).
 *
 * A native modal `<dialog>`: it keeps the keyboard inside and turns Escape
 * into Back, and into closing on the first page.
 */
import { closeOnBackdrop } from '../dialog-backdrop';
import { Check, ChevronLeft, ChevronRight, X, type IconNode } from 'lucide';
import type { CommandId, Commands } from '../../app/commands';
import { t } from '../../app/i18n';
import { RECENT_ACTIONS_MAX, getRecentActions, rememberAction } from '../../app/recent-actions';
import { ICON_BY_COMMAND } from '../command-icons';
import { claimModalFocus, clearChildren, el } from '../dom';
import { createIcon } from '../icon';
import { menuItemsUnavailable } from '../menu-availability';
import { playOpening } from '../opening-motion';
import { matchedLabel } from '../search-text';
import { actionEntries, entryLabel, entryPlace, searchActions, type ActionEntry } from './action-index';
import type { ActionBar } from './action-bar';
import { offeredItems } from './menu-items';
import type { MenuDef, MenuItemDef } from './menu-model';
import { barButton, iconButton, partButton } from '../components/button';
import { searchField } from '../components/search-field';

/** Enough to find what was meant without a long scroll (as the action search). */
const MAX_RESULTS = 20;

/** One page of the list: the first page (every menu), or a menu or submenu of its own. */
interface Page {
  title: string;
  /** The items of this page; absent on the first page, which shows every menu. */
  items?: ReadonlyArray<MenuItemDef | 'separator'>;
  /** The menu (by its label key) this page is, or is inside of. */
  menu?: string;
}

/** What {@link AllActions.open} starts on. */
export interface AllActionsOpenOptions {
  /** A menu by its label key (`menu.format`): opens on that menu's page, with Back to the first page. */
  menu?: string;
  /** Put the keyboard in the search field (Help > Search Actions…, Alt+/). */
  search?: boolean;
}

const labelOf = (labelKey: MenuItemDef['labelKey']): string => {
  const key = typeof labelKey === 'function' ? labelKey() : labelKey;
  return key.includes('.') ? t(key) : key;
};

export class AllActions {
  private readonly menus: readonly MenuDef[];
  private readonly entries: ActionEntry[];
  private dialog: HTMLDialogElement | null = null;
  private body: HTMLElement | null = null;
  private title: HTMLElement | null = null;
  private back: HTMLButtonElement | null = null;
  private searchRow: HTMLElement | null = null;
  private input: HTMLInputElement | null = null;
  private pages: Page[] = [];
  private from: string | null = null;
  /** The action bar shown under the list. */
  bar: ActionBar | null = null;
  private restoreFocus: HTMLElement | null = null;

  constructor(
    private readonly commands: Commands,
    menus: readonly MenuDef[],
  ) {
    this.menus = menus;
    this.entries = actionEntries(menus);
  }

  get isOpen(): boolean {
    return this.dialog !== null;
  }

  /** The menu it was opened on (`all` for the first page), or null when it is closed. */
  get openedOn(): string | null {
    return this.dialog ? this.from : null;
  }

  open(options: AllActionsOpenOptions = {}): void {
    this.from = options.menu ?? 'all';
    if (!this.dialog) {
      this.restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.build();
    }
    const first: Page = { title: t('allActions.title') };
    const menu = options.menu ? this.menus.find((m) => m.labelKey === options.menu) : undefined;
    this.pages = menu
      ? [first, { title: labelOf(menu.labelKey), items: menu.items, menu: menu.labelKey }]
      : [first];
    if (this.input) this.input.value = '';
    this.bar?.render();
    this.render('none');
    if (options.search && this.input) {
      this.input.focus();
    } else if (this.title) {
      this.title.focus();
    }
  }

  close(): void {
    const dialog = this.dialog;
    if (!dialog) return;
    this.dialog = null;
    if (dialog.open) dialog.close();
    dialog.remove();
    const back = this.restoreFocus;
    this.restoreFocus = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }

  private build(): void {
    this.title = el('h2', {
      className: 'all-actions-title',
      attrs: { id: 'all-actions-title', tabindex: '-1' },
    });
    this.back = barButton({ label: t('allActions.back'), icon: ChevronLeft, className: 'all-actions-back' });
    this.back.addEventListener('click', () => this.goBack());
    const closeLabel = t('allActions.close');
    const close = iconButton({ label: closeLabel, icon: X, className: 'all-actions-close' });
    close.addEventListener('click', () => this.close());
    const { element: searchBox, input } = searchField({
      label: t('actionSearch.placeholder'),
      className: 'all-actions-search',
      attrs: { type: 'text', enterkeyhint: 'go' },
    });
    input.classList.add('all-actions-search-input');
    this.input = input;
    this.searchRow = searchBox;
    this.input.addEventListener('input', () => this.render('none'));
    this.input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      const first = this.body?.querySelector<HTMLButtonElement>('.all-actions-item:not(:disabled)');
      first?.click();
    });
    this.body = el('div', { className: 'all-actions-body' });
    const dialog = el(
      'dialog',
      { className: 'all-actions', attrs: { 'aria-labelledby': 'all-actions-title' } },
      [
        el('div', { className: 'all-actions-header' }, [this.back, this.title, close]),
        this.searchRow,
        this.body,
        ...(this.bar ? [this.bar.element] : []),
      ],
    );
    // Escape goes back a page, and closes the list only from the first one.
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (this.pages.length > 1) this.goBack();
      else this.close();
    });
    dialog.addEventListener('close', () => {
      if (this.dialog === dialog) this.close();
    });
    closeOnBackdrop(dialog, this.body, () => this.close());
    document.body.append(dialog);
    this.dialog = dialog;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    claimModalFocus(this.title);
    dialog.showModal();
    playOpening(dialog, 'fade');
  }

  private goBack(): void {
    if (this.pages.length <= 1) return;
    this.pages = this.pages.slice(0, -1);
    this.render('back');
    if (this.title) this.title.focus();
  }

  private goTo(page: Page): void {
    this.pages = [...this.pages, page];
    this.render('forward');
    if (this.title) this.title.focus();
  }

  /** Draws the current page; `motion` is the way it slides in. */
  private render(motion: 'none' | 'forward' | 'back'): void {
    const body = this.body;
    const page = this.pages[this.pages.length - 1];
    if (!body || !page || !this.title || !this.back || !this.searchRow) return;
    const firstPage = this.pages.length === 1;
    this.title.textContent = page.title;
    this.back.hidden = firstPage;
    this.searchRow.hidden = !firstPage;
    clearChildren(body);
    body.dataset.motion = motion;
    body.scrollTop = 0;
    const query = firstPage ? (this.input?.value ?? '') : '';
    if (query.trim() !== '') {
      this.renderResults(body, query);
    } else if (firstPage) {
      this.renderFirstPage(body);
    } else {
      this.renderItems(body, page.items ?? [], page.menu);
    }
  }

  private renderResults(body: HTMLElement, query: string): void {
    const enabled = (command: CommandId): boolean => this.commands.isEnabled(command);
    const found = searchActions(this.entries, query, enabled).slice(0, MAX_RESULTS);
    if (found.length === 0) {
      body.append(
        el('p', { className: 'menu-note all-actions-note', text: t('actionSearch.none', { query }) }),
      );
      return;
    }
    for (const entry of found) body.append(this.entryRow(entry));
  }

  private renderFirstPage(body: HTMLElement): void {
    const byCommand = new Map(this.entries.map((entry) => [entry.command as string, entry]));
    const recent = getRecentActions()
      .flatMap((id) => byCommand.get(id) ?? [])
      .slice(0, RECENT_ACTIONS_MAX);
    if (recent.length > 0) {
      body.append(
        this.section(
          t('actionSearch.recent'),
          recent.map((entry) => this.entryRow(entry)),
        ),
      );
    }
    for (const menu of this.menus) {
      const rows = el('div', { className: 'all-actions-rows' });
      this.renderItems(rows, menu.items, menu.labelKey);
      const section = this.section(labelOf(menu.labelKey), [rows]);
      section.dataset.menu = menu.labelKey;
      body.append(section);
    }
  }

  private section(title: string, children: HTMLElement[]): HTMLElement {
    return el('section', { className: 'all-actions-section' }, [
      el('h3', { className: 'menu-heading all-actions-heading', text: title }),
      ...children,
    ]);
  }

  private renderItems(
    container: HTMLElement,
    items: ReadonlyArray<MenuItemDef | 'separator'>,
    menu: string | undefined,
  ): void {
    for (const item of offeredItems(items)) {
      if (item === 'separator') {
        container.append(el('hr', { className: 'menu-separator' }));
      } else if (item.submenu && item.submenu.length > 0) {
        container.append(this.submenuRow(item, item.submenu, menu));
      } else if (item.heading || !item.command) {
        container.append(
          el('div', { className: 'menu-heading all-actions-subheading', text: labelOf(item.labelKey) }),
        );
      } else {
        const checked = item.checked ? item.checked() : null;
        container.append(
          this.commandRow(
            item.command,
            labelOf(item.labelKey),
            checked,
            item.icon ?? ICON_BY_COMMAND[item.command],
          ),
        );
      }
    }
  }

  private submenuRow(
    item: MenuItemDef,
    submenu: ReadonlyArray<MenuItemDef | 'separator'>,
    menu: string | undefined,
  ): HTMLButtonElement {
    const key = typeof item.labelKey === 'function' ? item.labelKey() : item.labelKey;
    const label = labelOf(item.labelKey);
    // Greyed when nothing inside can be used now, but it still opens its page.
    const unavailable = menuItemsUnavailable(submenu, this.commands);
    const row = partButton(
      'item',
      {
        className: 'all-actions-item has-submenu',
        attrs: { 'data-submenu': key, ...(unavailable ? { 'aria-disabled': 'true' } : {}) },
      },
      [
        this.lead(item.icon ? createIcon(item.icon, 'item-icon', 18) : null),
        el('span', { className: 'all-actions-text' }, [el('span', { className: 'label', text: label })]),
        createIcon(ChevronRight, 'all-actions-chevron', 18),
      ],
    );
    row.addEventListener('click', () => this.goTo({ title: label, items: submenu, menu }));
    return row;
  }

  private entryRow(entry: ActionEntry): HTMLButtonElement {
    const checked = entry.checked ? entry.checked() : null;
    const query = this.input?.value ?? '';
    return this.commandRow(entry.command, entryLabel(entry), checked, entry.icon, entryPlace(entry), query);
  }

  /** A command, greyed with the reason (in full: a phone has no tooltip) when it cannot run now. */
  private commandRow(
    command: CommandId,
    label: string,
    checked: boolean | null,
    icon: IconNode | undefined,
    place?: string,
    query = '',
  ): HTMLButtonElement {
    const enabled = this.commands.isEnabled(command);
    const reason = enabled ? null : this.commands.disabledReason(command);
    // A check mark takes the icon's place; an unchecked checkable item shows neither.
    const mark = checked
      ? createIcon(Check, 'check-icon', 18)
      : checked === null && icon
        ? createIcon(icon, 'item-icon', 18)
        : null;
    const row = partButton(
      'item',
      {
        className: 'all-actions-item',
        attrs: {
          'data-command': command,
          ...(checked === null ? {} : { role: 'menuitemcheckbox', 'aria-checked': String(checked) }),
        },
      },
      [
        this.lead(mark),
        el('span', { className: 'all-actions-text' }, [
          el('span', { className: 'label' }, matchedLabel(label, query)),
          ...(place ? [el('span', { className: 'all-actions-place', text: place })] : []),
          ...(reason ? [el('span', { className: 'all-actions-reason', text: reason })] : []),
        ]),
      ],
    );
    row.disabled = !enabled;
    row.addEventListener('click', () => {
      if (!this.commands.isEnabled(command)) return;
      this.close();
      rememberAction(command);
      void this.commands.run(command);
    });
    return row;
  }

  /** The leading column every row keeps, holding its icon or check mark. */
  private lead(icon: SVGElement | null): HTMLElement {
    return el(
      'span',
      { className: 'all-actions-lead', attrs: { 'aria-hidden': 'true' } },
      icon ? [icon] : [],
    );
  }
}
