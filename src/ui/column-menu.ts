// SPDX-License-Identifier: MIT
/**
 * The header-row column menu: a compact popover that a filter button on a
 * header cell opens (see `Grid`'s header-row filter buttons and
 * `FilterCommands.columnMenu`). It puts the two things people reach for most
 * on a column within one click — ordering the rows by this column, and
 * picking which of its values stay visible — while the full Filter side
 * panel (comparison conditions, AND/OR) stays one button away.
 *
 * Layout, wording, and icons are this app's own: a title line naming the
 * column, a pair of direction buttons, a search field over a checkbox list
 * (each value with how many rows hold it) whose first entry toggles every
 * listed value, and a footer with the Conditions… hand-over, Reapply and
 * Apply. Everything is text-only (`textContent`).
 *
 * Behavior: opens below the button (flipped/clamped by {@link positionPopup}),
 * focuses the search field, and resolves exactly once — with the chosen
 * action, or null on Escape, an outside pointer interaction, window blur,
 * resize, or a scroll outside the popover (the anchor has moved away).
 */
import { ArrowDownWideNarrow, ArrowUpNarrowWide, ListFilter, ListRestart } from 'lucide';
import type { ColumnMenuInput, ColumnMenuResult } from '../app/commands';
import { t } from '../app/i18n';
import { foldFilterText } from '../core/workbook/filter';
import { valueCount } from './dialogs/filter';
import { el, focusOnOpen } from './dom';
import { isComposingKey } from './ime';
import { playOpening } from './opening-motion';
import { positionPopup } from './popup';
import { closesOnly } from './press-again';
import { textButton } from './components/button';
import { searchField } from './components/search-field';

/** Values beyond this many are not rendered (mirrors the Filter panel's list cap). */
const VALUE_DISPLAY_CAP = 200;

let openClose: (() => void) | null = null;

/** Close the column menu if one is open (resolving it with null). */
export function closeColumnMenu(): void {
  openClose?.();
}

export function openColumnMenu(input: ColumnMenuInput): Promise<ColumnMenuResult | null> {
  closeColumnMenu();
  return new Promise((resolve) => {
    const title = input.header !== '' ? input.header : input.colLetter;
    const root = el('div', {
      className: 'floating-card column-menu',
      attrs: {
        role: 'dialog',
        'aria-modal': 'false',
        'aria-label': t('columnMenu.label', { letter: input.colLetter, header: title }),
      },
    });
    const listeners: Array<() => void> = [];
    let done = false;
    const finish = (result: ColumnMenuResult | null): void => {
      if (done) {
        return;
      }
      done = true;
      openClose = null;
      for (const off of listeners) {
        off();
      }
      root.remove();
      resolve(result);
    };
    openClose = () => finish(null);
    const on = (
      target: EventTarget,
      type: string,
      handler: (event: Event) => void,
      capture = false,
    ): void => {
      target.addEventListener(type, handler, capture);
      listeners.push(() => target.removeEventListener(type, handler, capture));
    };

    // ----- Title -----
    root.append(
      el('div', { className: 'floating-title column-menu-title' }, [
        el('span', { className: 'badge column-menu-letter', text: input.colLetter }),
        el('span', { className: 'column-menu-header', text: title }),
      ]),
    );

    // ----- Order by this column -----
    root.append(...sortSection(input, finish));

    // ----- Values to show -----
    const { search, allCheck, allLabel, list } = valuesSection(root, input);

    const selected = input.selected === null ? null : new Set(input.selected);
    const counts = input.counts;
    const countOf = counts ? new Map(input.values.map((v, i) => [v, counts[i] ?? 0])) : null;
    const checked = new Set(input.values.filter((v) => selected === null || selected.has(v)));
    let matches: string[] = input.values;

    // ----- Footer -----
    const apply = (): void => {
      if (checked.size === 0) {
        return;
      }
      const all = checked.size === input.values.length && !input.valuesTruncated;
      finish({ action: 'apply', values: all ? null : input.values.filter((v) => checked.has(v)) });
    };
    const { foot, applyBtn } = footer(input, finish, apply);
    root.append(foot);

    const syncAll = (): void => {
      const count = matches.filter((v) => checked.has(v)).length;
      allCheck.checked = matches.length > 0 && count === matches.length;
      allCheck.indeterminate = count > 0 && count < matches.length;
      allCheck.disabled = matches.length === 0;
      allLabel.textContent =
        search.value === ''
          ? t('columnMenu.all', { n: input.values.length })
          : t('columnMenu.allMatches', { n: matches.length });
      applyBtn.disabled = checked.size === 0;
    };
    const renderValues = (): void => {
      const term = foldFilterText(search.value);
      matches = term === '' ? input.values : input.values.filter((v) => foldFilterText(v).includes(term));
      list.replaceChildren(...valueRows(matches, countOf, checked, syncAll));
      syncAll();
    };
    allCheck.addEventListener('change', () => {
      for (const v of matches) {
        if (allCheck.checked) {
          checked.add(v);
        } else {
          checked.delete(v);
        }
      }
      renderValues();
    });
    search.addEventListener('input', renderValues);
    search.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !isComposingKey(event)) {
        event.preventDefault();
        apply();
      }
    });
    renderValues();

    // ----- Dismissal -----
    wireDismissal(root, `[data-headerfilter="${input.col}"]`, on, finish);

    document.body.append(root);
    const a = input.anchor;
    if (a) {
      positionPopup(root, { kind: 'below', rect: a });
    } else {
      positionPopup(root, { kind: 'point', x: 16, y: 16 });
    }
    playOpening(root);
    focusOnOpen(root, search);
  });
}

/** The "order by this column" buttons (pressing the active one clears the sort) and the sorted note. */
function sortSection(
  input: ColumnMenuInput,
  finish: (result: ColumnMenuResult | null) => void,
): HTMLElement[] {
  const sortButton = (ascending: boolean): HTMLButtonElement => {
    const pressed = input.sorted === (ascending ? 'asc' : 'desc');
    const label = t(ascending ? 'columnMenu.sortAsc' : 'columnMenu.sortDesc');
    return textButton({
      label,
      icon: ascending ? ArrowUpNarrowWide : ArrowDownWideNarrow,
      className: 'column-menu-sort',
      attrs: { 'aria-pressed': String(pressed) },
      onClick: () => finish(pressed ? { action: 'clearSort' } : { action: 'sort', ascending }),
    });
  };
  const out: HTMLElement[] = [
    el(
      'div',
      { className: 'column-menu-sorts', attrs: { role: 'group', 'aria-label': t('columnMenu.sortGroup') } },
      [sortButton(true), sortButton(false)],
    ),
  ];
  if (input.sorted !== null) {
    out.push(el('p', { className: 'dialog-note', text: t('columnMenu.sortedNote') }));
  }
  return out;
}

/**
 * "More filter options…" and "Clear filter" (when the column has one), a line
 * each, then Reapply, and Apply last at the right (design system D-49).
 */
function footer(
  input: ColumnMenuInput,
  finish: (result: ColumnMenuResult | null) => void,
  apply: () => void,
): { foot: HTMLElement; applyBtn: HTMLButtonElement } {
  const moreBtn = textButton({ label: t('columnMenu.more'), icon: ListFilter });
  moreBtn.addEventListener('click', () => finish({ action: 'more' }));
  const applyBtn = textButton({ label: t('columnMenu.apply'), primary: true });
  applyBtn.addEventListener('click', apply);
  const start = el('div', { className: 'button-row' }, [moreBtn]);
  const foot = el('div', { className: 'button-row column-menu-foot' }, [start]);
  if (input.hasColumnFilter) {
    const clearBtn = textButton({ label: t('columnMenu.clearColumn') });
    clearBtn.addEventListener('click', () => finish({ action: 'clearColumn' }));
    start.append(clearBtn);
  }
  if (input.hasFilter) {
    const reapplyBtn = textButton({
      label: t('columnMenu.reapply'),
      icon: ListRestart,
      attrs: { 'data-tooltip': t('columnMenu.reapplyTitle') },
    });
    reapplyBtn.addEventListener('click', () => finish({ action: 'reapply' }));
    foot.append(reapplyBtn);
  }
  foot.append(applyBtn);
  return { foot, applyBtn };
}

/** Checkbox rows for the matching values (capped) with their row counts, plus "more" / "no matches" notes. */
function valueRows(
  matches: string[],
  countOf: ReadonlyMap<string, number> | null,
  checked: Set<string>,
  changed: () => void,
): HTMLElement[] {
  const shown = matches.slice(0, VALUE_DISPLAY_CAP);
  const rows: HTMLElement[] = shown.map((v) => {
    const cb = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
    cb.checked = checked.has(v);
    cb.addEventListener('change', () => {
      if (cb.checked) {
        checked.add(v);
      } else {
        checked.delete(v);
      }
      changed();
    });
    const label = el('label', { className: 'check-row' }, [
      cb,
      el('span', {
        className: v === '' ? 'check-row-text check-row-blank' : 'check-row-text',
        text: v === '' ? t('dialog.filter.blankValue') : v,
      }),
    ]);
    if (countOf) {
      label.append(valueCount('check-row-count', countOf.get(v) ?? 0));
    }
    return label;
  });
  if (matches.length > shown.length) {
    rows.push(
      el('p', {
        className: 'dialog-note',
        text: t('dialog.filter.valuesMore', { n: matches.length - shown.length }),
      }),
    );
  }
  if (matches.length === 0) {
    rows.push(el('p', { className: 'menu-note', text: t('columnMenu.noMatches') }));
  }
  return rows;
}

/** Escape, and any interaction outside the menu (press, scroll, resize, blur), dismisses it. */
function wireDismissal(
  root: HTMLElement,
  opener: string,
  on: (target: EventTarget, type: string, handler: (event: Event) => void, capture?: boolean) => void,
  finish: (result: ColumnMenuResult | null) => void,
): void {
  root.addEventListener('keydown', (event) => {
    event.stopPropagation(); // keys typed here never reach the grid or app shortcuts
    if (event.key === 'Escape' && !isComposingKey(event)) {
      event.preventDefault();
      finish(null);
    }
  });
  const outside = (event: Event): void => {
    const target = event.target as Node | null;
    if (!target || !root.contains(target)) {
      finish(null);
      if (event.type !== 'scroll') {
        closesOnly(event, opener);
      }
    }
  };
  on(document, 'mousedown', outside, true);
  on(document, 'touchstart', outside, true);
  on(document, 'scroll', outside, true);
  on(window, 'resize', () => finish(null));
  on(window, 'blur', () => finish(null));
}

/** The value search, the all-values checkbox, the value list, and their notes. */
function valuesSection(
  root: HTMLElement,
  input: ColumnMenuInput,
): { search: HTMLInputElement; allCheck: HTMLInputElement; allLabel: HTMLElement; list: HTMLElement } {
  const { element: searchBox, input: search } = searchField({ label: t('dialog.filter.searchValues') });
  const allCheck = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
  const allLabel = el('span');
  const list = el('div', {
    className: 'check-list',
    attrs: { role: 'group', 'aria-label': t('columnMenu.valuesGroup') },
  });
  root.append(searchBox, el('label', { className: 'check-row column-menu-all' }, [allCheck, allLabel]), list);
  if (input.valuesTruncated) {
    root.append(el('p', { className: 'dialog-note', text: t('dialog.filter.valuesTruncated') }));
  }
  if (input.hasConditions) {
    root.append(el('p', { className: 'dialog-note', text: t('columnMenu.conditionsNote') }));
  }
  return { search, allCheck, allLabel, list };
}
