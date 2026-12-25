// SPDX-License-Identifier: MIT
import { t } from '../app/i18n';
import { handleListboxKey, type FormulaField } from './formula-autocomplete';
import { el } from './dom';
import { positionPopup } from './popup';

/** The most values shown at once; typing finds the others. */
const VALUE_DISPLAY_CAP = 1000;

let popupSeq = 0;

/**
 * The values a data-validation rule lists for the cell being edited, in a
 * list below it that the keyboard reaches. It opens with the cell editor,
 * with every value when the cell's own text is edited, and typing narrows it
 * to the values that hold the text. A value picked is entered at once; Enter
 * and Tab enter the chosen one and move on, as they do with any other text.
 *
 * It has the popup and the ARIA combobox of `FormulaAutocomplete`, which is
 * for formulas: the two are never shown at once.
 */
export class ValidationPicker {
  readonly popup: HTMLElement;
  private shown: string[] = [];
  /** The place of the chosen value in {@link shown}, or -1 while none is. */
  private active = -1;
  private readonly idBase: string;
  /** Opened for the list alone: a value taken from the keyboard leaves the cell selected, too. */
  private isAsked = false;

  constructor(
    private readonly field: FormulaField,
    parent: HTMLElement,
    private readonly values: readonly string[],
    /** Enters the text of the field and ends the edit. */
    private readonly enter: () => void,
  ) {
    this.idBase = `vp-${popupSeq++}`;
    this.popup = el('ul', {
      className: 'floating-list formula-autocomplete is-values floating',
      attrs: { role: 'listbox', id: this.idBase, hidden: 'hidden' },
    });
    parent.append(this.popup);
  }

  get isOpen(): boolean {
    return this.shown.length > 0 && !this.popup.hidden;
  }

  /**
   * Show the values that hold the field's text, or all of them, with the
   * likeliest chosen; none while `isBlocked`, when something else is shown there.
   */
  update(isBlocked = false, showsAll = false): void {
    const text = this.field.value.trim();
    const term = showsAll ? '' : text.toLowerCase();
    const matches = isBlocked ? [] : this.values.filter((value) => value.toLowerCase().includes(term));
    if (matches.length === 0) {
      this.hide();
      return;
    }
    this.shown = matches.slice(0, VALUE_DISPLAY_CAP);
    this.active = this.likeliest(text, showsAll);
    this.render();
  }

  /** Show every value, for a list that was asked for by itself. */
  open(): void {
    this.isAsked = true;
    this.update(false, true);
  }

  /**
   * Handle a keydown while the popup is open. Returns true when the key was
   * consumed and the host must not act on it. Up/Down move the highlight.
   * Escape closes a list that came with the edit, and the edit goes on; of a
   * list that was asked for alone, nothing is left to go on with. Enter and Tab
   * put the chosen value into the field, which the host then enters.
   */
  onKeyDown(event: KeyboardEvent): boolean {
    if (!this.isOpen) {
      return false;
    }
    const takes = event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey);
    if (takes && !this.isAsked) {
      this.take(this.active);
      return false;
    }
    if (event.key === 'Escape' && this.isAsked) {
      this.hide();
      return false;
    }
    return handleListboxKey(event, {
      move: (delta) => this.move(delta),
      accept: () => this.pick(this.active),
      dismiss: () => this.hide(),
    });
  }

  hide(): void {
    this.popup.hidden = true;
    this.popup.replaceChildren();
    this.shown = [];
    this.active = -1;
    this.field.removeAttribute('aria-activedescendant');
  }

  /** Remove the popup entirely (for a transient host such as the cell editor). */
  dispose(): void {
    this.hide();
    this.popup.remove();
  }

  private render(): void {
    this.popup.replaceChildren();
    this.shown.forEach((value, i) => {
      const item = el('li', {
        className: 'item ac-item',
        text: value,
        attrs: {
          role: 'option',
          id: `${this.idBase}-opt-${i}`,
          'aria-selected': 'false',
        },
      });
      // mousedown (not click) so the field does not blur before insertion.
      item.addEventListener('mousedown', (event) => {
        event.preventDefault();
        this.pick(i);
      });
      this.popup.append(item);
    });
    this.popup.hidden = false;
    const rect = this.field.getBoundingClientRect();
    this.popup.style.minWidth = `${rect.width}px`;
    positionPopup(this.popup, { kind: 'below', rect });
    this.popup.setAttribute('aria-label', t('dialog.dataValidation.pickerLabel'));
    this.mark(this.active);
  }

  /** The place of the value `text` most likely stands for: itself, or while it is typed the first that begins like it. */
  private likeliest(text: string, showsAll: boolean): number {
    if (text === '') {
      return -1; // Enter leaves the cell blank
    }
    const lower = text.toLowerCase();
    const tests: Array<(value: string) => boolean> = [
      (value) => value === text,
      (value) => value.toLowerCase() === lower,
      ...(showsAll ? [] : [(value: string) => value.toLowerCase().startsWith(lower), () => true]),
    ];
    return tests.reduce((found, test) => (found < 0 ? this.shown.findIndex(test) : found), -1);
  }

  private move(delta: number): void {
    const n = this.shown.length;
    this.mark(this.active < 0 && delta < 0 ? n - 1 : (this.active + delta + n) % n);
  }

  /** Have the value at `index` be the chosen one. */
  private mark(index: number): void {
    const items = this.popup.children;
    for (const [i, isActive] of [
      [this.active, false],
      [index, true],
    ] as const) {
      items[i]?.classList.toggle('is-active', isActive);
      items[i]?.setAttribute('aria-selected', String(isActive));
    }
    this.active = index;
    if (index < 0) {
      this.field.removeAttribute('aria-activedescendant');
    } else {
      this.field.setAttribute('aria-activedescendant', `${this.idBase}-opt-${index}`);
    }
    items[index]?.scrollIntoView?.({ block: 'nearest' });
  }

  /** Put the value at `index` into the field, or leave the field as it is when there is none, and close the list. */
  private take(index: number): void {
    const value = this.shown[index];
    if (value !== undefined) {
      this.field.setRangeText(value, 0, this.field.value.length, 'end');
    }
    this.hide();
  }

  private pick(index: number): void {
    this.take(index);
    this.field.focus();
    this.enter();
  }
}
