// SPDX-License-Identifier: MIT
/**
 * The action search beside the menu bar (design system D-54): a field that
 * finds a command by its name, in either language, or by another word for
 * it, and runs it. The results are under the menu that holds them, with the
 * matched letters in bold, the submenu and the shortcut; one that cannot be
 * used now is greyed and says why. While the field is empty it lists the
 * actions used most recently. Alt+/ (Option+/ on
 * a Mac, `app.findAction`) puts the keyboard here; Escape, or running a
 * result, gives the keyboard back to where it was.
 *
 * The field is a combobox and the results its listbox: the keyboard stays in
 * the field, and the arrow keys move the highlighted result
 * (`aria-activedescendant`).
 */
import { Check, Search } from 'lucide';
import type { Commands } from '../../app/commands';
import { onLocaleChange, t } from '../../app/i18n';
import { RECENT_ACTIONS_MAX, getRecentActions, rememberAction } from '../../app/recent-actions';
import { displayShortcut, isMacPlatform } from '../../app/shortcuts';
import { clearChildren, el } from '../dom';
import { createIcon } from '../icon';
import { onViewportResize, positionPopup, visualViewportRect } from '../popup';
import {
  actionEntries,
  entryLabel,
  entryPlace,
  groupByMenu,
  matchedParts,
  searchActions,
  type ActionEntry,
} from './action-index';
import type { MenuDef } from './menu-model';

const LIST_ID = 'action-search-list';
const SHORTCUT = 'Alt+/';
/** Enough to find what was meant without a long scroll. */
const MAX_RESULTS = 20;
/** The gap kept between the list and the edge of the screen, in pixels. */
const LIST_MARGIN = 4;

/** A result's name with the letters that match `query` in bold. */
export function matchedLabel(label: string, query: string): Node[] {
  return matchedParts(label, query).map(({ text, matched }) =>
    matched ? el('b', { className: 'action-search-match', text }) : document.createTextNode(text),
  );
}

export class ActionSearch {
  /** The field and its icon, placed after the menu names. */
  readonly element: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly keyHint: HTMLElement;
  /** The results, in `document.body` like the menus' submenus, placed below the field. */
  private readonly list: HTMLElement;
  private readonly entries: ActionEntry[];
  private shown: ActionEntry[] = [];
  private active = -1;
  /** Where the keyboard was before it came here, to give it back. */
  private returnFocus: HTMLElement | null = null;

  constructor(
    private readonly commands: Commands,
    menus: readonly MenuDef[],
    private readonly shortcutLabel: (shortcut: ActionEntry['shortcut']) => string,
  ) {
    this.entries = actionEntries(menus);
    this.input = el('input', {
      className: 'action-search-input',
      attrs: {
        type: 'text',
        role: 'combobox',
        'aria-autocomplete': 'list',
        'aria-expanded': 'false',
        'aria-controls': LIST_ID,
        'aria-keyshortcuts': SHORTCUT,
        enterkeyhint: 'go',
        spellcheck: 'false',
      },
    });
    this.keyHint = el('kbd', { className: 'action-search-key', attrs: { 'aria-hidden': 'true' } });
    this.element = el('div', { className: 'action-search' }, [
      createIcon(Search, 'action-search-icon', 14),
      this.input,
      this.keyHint,
    ]);
    this.list = el('div', { className: 'action-search-list', attrs: { id: LIST_ID, role: 'listbox' } });
    this.list.hidden = true;
    document.body.append(this.list);
    this.wireInput();
    const replace = (): void => {
      if (!this.list.hidden) this.place();
    };
    window.addEventListener('resize', replace);
    onViewportResize(replace);
    this.applyLocale();
    onLocaleChange(() => this.applyLocale());
  }

  /** Alt+/: put the keyboard in the field, with the list open. */
  open(): void {
    if (document.activeElement !== this.input) {
      const previous = document.activeElement;
      this.returnFocus = previous instanceof HTMLElement && previous !== document.body ? previous : null;
      this.input.focus();
    }
    this.input.select();
    this.show();
  }

  private applyLocale(): void {
    const name = t('actionSearch.placeholder');
    const key = displayShortcut(SHORTCUT, isMacPlatform());
    this.input.placeholder = name;
    this.input.setAttribute('aria-label', t('actionSearch.label', { key }));
    this.keyHint.textContent = key;
    this.list.setAttribute('aria-label', name);
    if (!this.list.hidden) this.render();
  }

  private wireInput(): void {
    this.input.addEventListener('focus', (event) => {
      // A click (Alt+/ has already noted where the keyboard was).
      if (this.returnFocus === null && event.relatedTarget instanceof HTMLElement) {
        this.returnFocus = event.relatedTarget;
      }
      this.show();
    });
    this.input.addEventListener('blur', () => {
      // Left by Tab or a click elsewhere: the keyboard went where the person sent it.
      this.returnFocus = null;
      this.hide();
    });
    this.input.addEventListener('input', () => this.render());
    this.input.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (this.list.hidden) this.show();
        else this.move(event.key === 'ArrowDown' ? 1 : -1);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        const entry = this.shown[this.active];
        if (entry) this.run(entry);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        this.dismiss();
      }
    });
  }

  private show(): void {
    this.list.hidden = false;
    this.input.setAttribute('aria-expanded', 'true');
    this.render();
  }

  private hide(): void {
    this.list.hidden = true;
    this.input.setAttribute('aria-expanded', 'false');
    this.input.removeAttribute('aria-activedescendant');
  }

  /** Close, empty the field, and give the keyboard back. */
  private dismiss(): void {
    const back = this.returnFocus;
    this.returnFocus = null;
    this.input.value = '';
    this.hide();
    if (back?.isConnected) back.focus({ preventScroll: true });
    else this.input.blur();
  }

  private run(entry: ActionEntry): void {
    if (!this.commands.isEnabled(entry.command)) return;
    rememberAction(entry.command);
    this.dismiss();
    void this.commands.run(entry.command);
  }

  /** The results for the field's text, or the recent actions while it is empty. */
  private results(): ActionEntry[] {
    const query = this.input.value;
    if (query.trim() !== '') return searchActions(this.entries, query).slice(0, MAX_RESULTS);
    const byCommand = new Map(this.entries.map((entry) => [entry.command as string, entry]));
    return getRecentActions()
      .flatMap((id) => byCommand.get(id) ?? [])
      .slice(0, RECENT_ACTIONS_MAX);
  }

  private render(): void {
    if (this.list.hidden) return;
    clearChildren(this.list);
    const found = this.results();
    const query = this.input.value.trim();
    // One group of recent actions while the field is empty, else one for each menu.
    const groups =
      query === ''
        ? [{ menuKey: 'actionSearch.recent', entries: found }].filter((group) => group.entries.length > 0)
        : groupByMenu(found);
    this.shown = groups.flatMap((group) => group.entries);
    if (this.shown.length === 0) {
      this.list.append(
        el('div', {
          className: 'action-search-note',
          text: query === '' ? t('actionSearch.hint') : t('actionSearch.none', { query }),
        }),
      );
    }
    let index = 0;
    groups.forEach((group, i) => {
      const headingId = `${LIST_ID}-group-${i}`;
      this.list.append(
        el(
          'div',
          { className: 'action-search-group', attrs: { role: 'group', 'aria-labelledby': headingId } },
          [
            el('div', {
              className: 'action-search-heading',
              text: t(group.menuKey),
              attrs: { id: headingId, role: 'presentation' },
            }),
            ...group.entries.map((entry) => this.option(entry, index++, query)),
          ],
        ),
      );
    });
    this.setActive(this.shown.length > 0 ? 0 : -1);
    this.place();
  }

  private option(entry: ActionEntry, index: number, query: string): HTMLElement {
    const enabled = this.commands.isEnabled(entry.command);
    const reason = enabled ? null : this.commands.disabledReason(entry.command);
    const checked = entry.checked ? entry.checked() : null;
    const place = entryPlace(entry, query === '' ? 0 : 1); // the heading names the menu
    const option = el(
      'div',
      {
        className: 'action-search-option',
        attrs: {
          id: `${LIST_ID}-${index}`,
          role: 'option',
          'aria-selected': 'false',
          'data-command': entry.command,
          ...(enabled ? {} : { 'aria-disabled': 'true' }),
        },
      },
      [
        el(
          'span',
          { className: 'check', attrs: { 'aria-hidden': 'true' } },
          checked
            ? [createIcon(Check, 'check-icon', 14)]
            : entry.icon
              ? [createIcon(entry.icon, 'item-icon', 14)]
              : [],
        ),
        el('span', { className: 'action-search-text' }, [
          el('span', { className: 'label' }, matchedLabel(entryLabel(entry), query)),
          ...(place ? [el('span', { className: 'action-search-place', text: place })] : []),
          ...(reason ? [el('span', { className: 'action-search-reason', text: reason })] : []),
        ]),
        el('span', { className: 'shortcut', text: this.shortcutLabel(entry.shortcut) }),
      ],
    );
    // The keyboard stays in the field.
    option.addEventListener('mousedown', (event) => event.preventDefault());
    option.addEventListener('mousemove', () => {
      if (this.active !== index) this.setActive(index);
    });
    option.addEventListener('click', () => this.run(entry));
    return option;
  }

  private move(step: 1 | -1): void {
    if (this.shown.length === 0) return;
    this.setActive((this.active + step + this.shown.length) % this.shown.length);
  }

  private setActive(index: number): void {
    this.active = index;
    const options = this.list.querySelectorAll<HTMLElement>('[role="option"]');
    options.forEach((option, i) => option.setAttribute('aria-selected', i === index ? 'true' : 'false'));
    const current = options[index];
    if (current) {
      this.input.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView?.({ block: 'nearest' });
    } else {
      this.input.removeAttribute('aria-activedescendant');
    }
  }

  /**
   * Below the field, or above it on a phone (where the field sits at the
   * bottom). The list never covers the field it belongs to: its height is
   * capped to the room on the roomier side, and it scrolls within that.
   */
  private place(): void {
    const rect = this.element.getBoundingClientRect();
    const vp = visualViewportRect();
    const below = vp.top + vp.height - rect.bottom - LIST_MARGIN;
    const above = rect.top - vp.top - LIST_MARGIN;
    this.list.style.setProperty(
      '--action-search-room',
      `${Math.max(0, Math.round(Math.max(below, above)))}px`,
    );
    positionPopup(this.list, { kind: 'below', rect });
  }
}
