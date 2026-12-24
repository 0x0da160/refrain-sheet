// SPDX-License-Identifier: MIT
/**
 * The years a date typed without one can be in, in one line at the field it
 * is typed into: this year, next year, last year. Enter and Tab take the
 * marked one, this year unless another was chosen, so nothing has to be
 * chosen. Alt+Down and Alt+Up mark another; a press takes it at once.
 */
import { getLocale, t } from '../app/i18n';
import { formatSerialAsDate } from '../core/formula/text-format';
import type { DayInYear } from '../core/workbook/date-years';
import { el } from './dom';
import type { FormulaField } from './formula-autocomplete';
import { onViewportResize, positionPopup } from './popup';

/** What a field knows about the text in it as a date. */
export interface YearField {
  /** The days `text` can name, this year's first; none for text that is no such date. */
  days: (text: string) => { days: readonly DayInYear[]; taken: number | null };
  /** End the edit with the year that was pressed. */
  apply: () => void;
}

/** A day by what differs from year to year: `2026 (Thu)`. */
export const yearAndWeekday = ({ year, serial }: DayInYear): string =>
  t('yearChoice.day', { year, weekday: formatSerialAsDate(serial, 'ddd', getLocale()) ?? '' });

let choiceSeq = 0;

export class YearChoice {
  readonly element: HTMLElement;
  /** The year that was chosen; undefined while none was, also after the edit has ended. */
  chosen: number | undefined;
  private days: readonly DayInYear[] = [];
  /** The year the date has without a choice, or null when it would stay a text. */
  private taken: number | null = null;
  private readonly id = `year-choice-${choiceSeq++}`;
  private readonly offViewportResize: () => void;

  constructor(
    private readonly field: FormulaField,
    private readonly source: YearField,
  ) {
    this.element = el('div', {
      className: 'floating-list year-choice',
      attrs: { role: 'listbox', id: this.id, 'aria-orientation': 'horizontal', hidden: 'hidden' },
    });
    document.body.append(this.element);
    this.offViewportResize = onViewportResize(() => this.place());
  }

  /** Follow the text of the field; it forgets the choice once the text is no date without a year. */
  update(): void {
    const { days, taken } = this.source.days(this.field.value);
    if (!days.some(({ year }) => year === this.chosen)) {
      this.chosen = undefined;
    }
    this.days = days;
    this.taken = taken;
    if (days.length === 0) {
      this.hide();
      return;
    }
    this.draw();
    this.field.setAttribute('aria-expanded', 'true');
    this.place();
  }

  /** Alt+Down and Alt+Up mark the next and the previous year. Returns whether the key was taken. */
  onKeyDown(event: KeyboardEvent): boolean {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (this.element.hidden || step === 0 || !event.altKey || event.ctrlKey || event.metaKey) {
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    const n = this.days.length;
    const at = this.days.findIndex(({ year }) => year === this.marked);
    this.chosen = this.days[at < 0 ? 0 : (at + step + n) % n].year;
    this.draw();
    this.field.setAttribute('aria-activedescendant', this.idOf(this.chosen));
    return true;
  }

  hide(): void {
    if (!this.element.hidden) {
      this.element.hidden = true;
      this.element.replaceChildren();
      this.field.setAttribute('aria-expanded', 'false');
      this.field.removeAttribute('aria-activedescendant');
    }
  }

  forget(): void {
    this.chosen = undefined;
  }

  /** Stay in the window, and at the field while that moves. */
  place(): void {
    if (!this.element.hidden) {
      const box = this.field.closest('.formula-field') ?? this.field;
      positionPopup(this.element, { kind: 'below', rect: box.getBoundingClientRect() });
    }
  }

  dispose(): void {
    this.hide();
    this.offViewportResize();
    this.element.remove();
  }

  private get marked(): number | null {
    return this.chosen ?? this.taken;
  }

  private readonly idOf = (year: number): string => `${this.id}-${year}`;

  private draw(): void {
    this.element.setAttribute('aria-label', t('yearChoice.label'));
    this.element.replaceChildren(
      ...this.days.map((day) => this.option(day)),
      el('span', { className: 'year-choice-key', text: 'Alt+↓', attrs: { 'aria-hidden': 'true' } }),
    );
    this.element.hidden = false;
  }

  private option({ year, serial }: DayInYear): HTMLElement {
    const now = new Date().getFullYear();
    const name = t(year === now ? 'yearChoice.this' : year > now ? 'yearChoice.next' : 'yearChoice.last');
    const option = el(
      'div',
      {
        className: 'item year-choice-item',
        attrs: { role: 'option', id: this.idOf(year), 'aria-selected': String(year === this.marked) },
      },
      [
        el('span', { text: name }),
        el('span', { className: 'year-choice-day', text: yearAndWeekday({ year, serial }) }),
      ],
    );
    // mousedown (not click) so that the field keeps the focus until the edit ends.
    option.addEventListener('mousedown', (event) => {
      event.preventDefault();
      this.chosen = year;
      this.source.apply();
    });
    return option;
  }
}
