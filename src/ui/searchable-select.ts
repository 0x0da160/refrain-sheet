// SPDX-License-Identifier: MIT
/**
 * A search field for long lists of choices (time zones, a wide sheet's
 * columns, fonts, toolbar buttons). The `<select>` stays: it holds the value,
 * shows it, and fires `change`, so its dialog reads it as before. Only its
 * list is replaced: a button over it opens the app's own, with a field that
 * narrows it as you type. The button also keeps the system's picker from
 * opening, on a phone too. A short list keeps the plain `<select>`.
 *
 * A choice may have a note at its right (a zone's offset) and other words it
 * is found by (see {@link describeChoices}). Matching is the action search's:
 * ignoring case, width, and hiragana versus katakana.
 */
import { Check } from 'lucide';
import { t } from '../app/i18n';
import { clearChildren, el, focusOnOpen } from './dom';
import { createIcon } from './icon';
import { isComposingKey } from './ime';
import { playOpening } from './opening-motion';
import { onViewportResize, positionPopup, rectOf } from './popup';
import { foldForSearch, matchedLabel } from './search-text';
import { partButton } from './components/button';
import { searchField } from './components/search-field';

/** A list longer than this gets the search field: about what shows without scrolling. */
const LONG_LIST = 12;

let listSeq = 0;

export interface ChoiceDetails {
  /** Shown after the choice's text. */
  note?: string;
  /** Other words that find it. */
  words?: string;
}

const describers = new WeakMap<HTMLSelectElement, (value: string) => ChoiceDetails>();

/** Says more about each of `select`'s choices, asked for only when its list opens. */
export function describeChoices(select: HTMLSelectElement, describe: (value: string) => ChoiceDetails): void {
  describers.set(select, describe);
}

interface Choice {
  option: HTMLOptionElement;
  group: string | null;
  note: string;
  folded: string;
}

/** Folded as the action search folds text, but keeping a plus: "+9" is not "-9". */
function fold(text: string): string {
  return foldForSearch(text.normalize('NFKC').replace(/\+/g, ' plus'));
}

/** The options that can be chosen, with the text a search looks through. */
function choicesOf(select: HTMLSelectElement): Choice[] {
  const describe = describers.get(select);
  return [...select.options]
    .filter((option) => !option.disabled && !option.hidden)
    .map((option) => {
      const group = option.parentElement instanceof HTMLOptGroupElement ? option.parentElement.label : null;
      const { note = '', words = '' } = describe?.(option.value) ?? {};
      return { option, group, note, folded: fold(`${option.text} ${note} ${words} ${group ?? ''}`) };
    });
}

/**
 * Gives `select` the search field once it has enough choices: now, or when
 * they are filled in later. One not yet put anywhere gets it as soon as the
 * code building the form has done so. `label` names it where it has no
 * `aria-label` of its own.
 */
export function searchWhenLong(select: HTMLSelectElement, label?: HTMLLabelElement): void {
  if (select.parentNode === null) {
    queueMicrotask(() => {
      if (select.parentNode !== null) {
        searchWhenLong(select, label);
      }
    });
    return;
  }
  if (select.options.length > LONG_LIST) {
    addSearch(select, label);
    return;
  }
  const observer = new MutationObserver(() => {
    if (select.options.length > LONG_LIST) {
      observer.disconnect();
      addSearch(select, label);
    }
  });
  observer.observe(select, { childList: true, subtree: true });
}

/** What the page finds a control by, moved from the select to its button. */
const FOUND_BY = ['autofocus', 'key', 'focusKey'] as const;

function addSearch(select: HTMLSelectElement, label?: HTMLLabelElement): void {
  const name = select.getAttribute('aria-label') ?? label?.textContent ?? '';
  const button = partButton('searchable-select-button', {
    attrs: {
      id: `${select.id || `searchable-select-${++listSeq}`}-button`,
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
    },
  });
  const box = el('span', { className: 'searchable-select' });
  const hadFocus = document.activeElement === select;
  select.replaceWith(box);
  box.append(select, button);

  // The button stands in for the select, which only shows the value now.
  if (label) {
    label.htmlFor = button.id;
  }
  for (const key of FOUND_BY) {
    if (select.dataset[key] !== undefined) {
      button.dataset[key] = select.dataset[key];
      delete select.dataset[key];
    }
  }
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  select.focus = (options) => button.focus(options);
  const refresh = (): void => {
    button.disabled = select.disabled;
    box.hidden = select.hidden;
    button.setAttribute('aria-label', `${name}: ${select.selectedOptions[0]?.text ?? ''}`);
  };
  refresh();
  if (hadFocus) {
    button.focus();
  }
  select.addEventListener('change', refresh);
  button.addEventListener('focus', refresh);
  new MutationObserver(refresh).observe(select, {
    attributes: true,
    attributeFilter: ['disabled', 'hidden'],
    childList: true,
    subtree: true,
  });

  let list: ChoiceList | null = null;
  const open = (query = ''): void => {
    button.setAttribute('aria-expanded', 'true');
    list = new ChoiceList(select, box, name, query, () => {
      list = null;
      button.setAttribute('aria-expanded', 'false');
    });
  };
  button.addEventListener('click', () => (list ? list.close() : open()));
  button.addEventListener('keydown', (event) => {
    const typed = event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || (typed && !event.altKey)) {
      // As on a plain list: an arrow opens it, and a letter starts looking for it.
      event.preventDefault();
      event.stopPropagation();
      open(typed ? event.key : '');
    }
  });
}

/** How far a key moves the marked choice. */
const STEPS: Readonly<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 };

/** The open list, under the select it is for. */
class ChoiceList {
  private readonly id = `searchable-select-list-${++listSeq}`;
  private readonly choices: readonly Choice[];
  private readonly input: HTMLInputElement;
  private readonly list: HTMLElement;
  private readonly root: HTMLElement;
  /** The choices that match, as drawn, and which of them Enter takes. */
  private shown: Array<{ choice: Choice; row: HTMLElement }> = [];
  private active = -1;
  private readonly stopFollowing: () => void;
  private closed = false;

  constructor(
    private readonly select: HTMLSelectElement,
    private readonly box: HTMLElement,
    name: string,
    query: string,
    private readonly onClose: () => void,
  ) {
    this.choices = choicesOf(select);
    const { element: searchBox, input } = searchField({
      label: t('selectList.search'),
      className: 'select-list-search',
      attrs: {
        type: 'text',
        role: 'combobox',
        'aria-autocomplete': 'list',
        'aria-expanded': 'true',
        'aria-controls': this.id,
        enterkeyhint: 'done',
      },
    });
    input.classList.add('select-list-input');
    this.input = input;
    this.input.value = query;
    this.list = el('div', {
      className: 'select-list-options',
      attrs: { id: this.id, role: 'listbox', 'aria-label': name },
    });
    this.root = el(
      'div',
      { className: 'floating-list select-list', attrs: { role: 'dialog', 'aria-label': name } },
      [searchBox, this.list],
    );
    this.input.addEventListener('input', () => this.render());
    this.root.addEventListener('keydown', (event) => this.onKeyDown(event));
    this.show();
    document.addEventListener('pointerdown', this.pressed, true);
    document.addEventListener('scroll', this.scrolled, true);
    this.stopFollowing = onViewportResize(() => this.place());
    focusOnOpen(this.root, this.input);
  }

  private show(): void {
    const { root, list, box } = this;
    // Inside what holds the select: a modal dialog's or popover's own layer, a panel.
    (box.closest<HTMLElement>('dialog, [popover], .side-panel') ?? document.body).append(root);
    if (typeof root.showPopover === 'function') {
      root.setAttribute('popover', 'manual');
      root.showPopover();
    }
    root.style.minWidth = `${box.offsetWidth}px`;
    this.render();
    // It keeps its size while a search narrows the list.
    root.style.width = `${root.offsetWidth}px`;
    list.style.height = `${list.offsetHeight}px`;
    this.place();
    playOpening(root);
    this.setActive(this.active, 'center');
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    document.removeEventListener('pointerdown', this.pressed, true);
    document.removeEventListener('scroll', this.scrolled, true);
    this.stopFollowing();
    const hadFocus = this.root.contains(document.activeElement);
    this.root.remove();
    this.onClose();
    if (hadFocus) {
      this.select.focus({ preventScroll: true });
    }
  }

  private pick({ option }: Choice): void {
    const changed = !option.selected;
    option.selected = true;
    this.close();
    if (changed) {
      this.select.dispatchEvent(new Event('input', { bubbles: true }));
      this.select.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  /** Draws the choices that match what is typed, under the groups they are in. */
  private render(): void {
    const { list } = this;
    const query = this.input.value.trim();
    const tokens = fold(query).split(' ');
    const found = this.choices.filter(({ folded }) => tokens.every((token) => folded.includes(token)));
    clearChildren(list);
    let group: string | null = null;
    let into: HTMLElement = list;
    this.shown = found.map((choice, index) => {
      if (choice.group !== group) {
        group = choice.group;
        into = group === null ? list : this.groupFor(group);
      }
      const row = this.rowFor(choice, index, query);
      into.append(row);
      return { choice, row };
    });
    if (found.length === 0) {
      list.append(
        el('p', { className: 'menu-note select-list-none', text: t('selectList.none', { query }) }),
      );
    }
    const chosen = query === '' ? found.findIndex(({ option }) => option.selected) : 0;
    list.scrollTop = 0;
    this.setActive(found.length === 0 ? -1 : Math.max(0, chosen), 'center');
  }

  private groupFor(name: string): HTMLElement {
    const group = el(
      'div',
      { className: 'select-list-group', attrs: { role: 'group', 'aria-label': name } },
      [
        el('div', {
          className: 'menu-heading select-list-heading',
          text: name,
          attrs: { role: 'presentation' },
        }),
      ],
    );
    this.list.append(group);
    return group;
  }

  private rowFor(choice: Choice, index: number, query: string): HTMLElement {
    const { option, note } = choice;
    const chosen = option.selected;
    const row = el(
      'div',
      {
        className: 'item select-list-option',
        attrs: { id: `${this.id}-${index}`, role: 'option', 'aria-selected': String(chosen) },
      },
      [
        el('span', { className: 'select-list-check' }, chosen ? [createIcon(Check, 'check-icon', 14)] : []),
        el('span', { className: 'select-list-label' }, matchedLabel(option.text, query)),
        ...(note === '' ? [] : [el('span', { className: 'select-list-note' }, matchedLabel(note, query))]),
      ],
    );
    row.addEventListener('click', () => this.pick(choice));
    return row;
  }

  private setActive(index: number, block: ScrollLogicalPosition = 'nearest'): void {
    this.shown[this.active]?.row.classList.remove('is-active');
    this.active = index;
    const row = this.shown[index]?.row;
    if (!row) {
      this.input.removeAttribute('aria-activedescendant');
      return;
    }
    row.classList.add('is-active');
    row.scrollIntoView?.({ block });
    this.input.setAttribute('aria-activedescendant', row.id);
  }

  private onKeyDown(event: KeyboardEvent): void {
    event.stopPropagation(); // neither the dialog nor the sheet acts on keys typed here
    if (isComposingKey(event)) {
      return;
    }
    const step = STEPS[event.key];
    if (step !== undefined) {
      event.preventDefault();
      this.setActive(Math.min(this.shown.length - 1, Math.max(0, this.active + step)));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const current = this.shown[this.active];
      if (current) {
        this.pick(current.choice);
      }
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      this.close();
    }
  }

  private place(): void {
    if (this.root.isConnected) {
      positionPopup(this.root, { kind: 'below', rect: rectOf(this.box) });
    } else {
      this.close(); // what held it has closed
    }
  }

  private readonly pressed = (event: Event): void => {
    if (!event.composedPath().some((node) => node === this.root || node === this.box)) {
      this.close();
    }
  };

  private readonly scrolled = (event: Event): void => {
    if (!this.root.contains(event.target as Node)) {
      this.place();
    }
  };
}
