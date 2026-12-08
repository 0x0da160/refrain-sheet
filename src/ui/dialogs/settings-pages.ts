// SPDX-License-Identifier: MIT
/**
 * File > Settings…'s frame: a search field on top, the categories down the
 * left and the chosen category's settings beside them (a row of categories
 * above them on a phone). The categories are tabs (Up and Down move between
 * them); the search shows every setting whose label, choices or category
 * contain each typed word, from every category at once.
 *
 * A setting is an element marked `settings-item`. While a search is typed,
 * the items that do not match are left out, and so is everything else in a
 * page that is not an item, apart from what is marked `settings-keep` (the
 * display settings' level switch) and what holds a matching item.
 */
import { t } from '../../app/i18n';
import { el } from '../dom';

export interface SettingsPage {
  readonly id: string;
  readonly label: string;
  readonly content: readonly Node[];
}

/** Lower-cased, width-folded text, so "ＣＳＶ" finds "CSV" and "Dark" finds "dark". */
function fold(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

export function settingsPages(pages: readonly SettingsPage[]): {
  element: HTMLElement;
  search: HTMLInputElement;
} {
  const search = el('input', {
    className: 'settings-search',
    attrs: {
      type: 'search',
      id: 'settings-search',
      placeholder: t('dialog.settings.search'),
      'aria-label': t('dialog.settings.search'),
      autocomplete: 'off',
    },
  }) as HTMLInputElement;
  const nav = el('div', {
    className: 'settings-nav',
    attrs: { role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': t('dialog.settings.categories') },
  });
  const empty = el('p', { className: 'dialog-note settings-no-results', attrs: { role: 'status' } });
  const tabs: HTMLButtonElement[] = [];
  const panels: HTMLElement[] = [];
  for (const page of pages) {
    const tab = el('button', {
      className: 'settings-tab',
      text: page.label,
      attrs: {
        type: 'button',
        role: 'tab',
        id: `settings-tab-${page.id}`,
        'aria-controls': `settings-page-${page.id}`,
      },
    }) as HTMLButtonElement;
    const panel = el(
      'section',
      {
        className: 'settings-page',
        attrs: { role: 'tabpanel', id: `settings-page-${page.id}`, 'aria-labelledby': tab.id },
      },
      [el('h3', { className: 'form-section-title settings-page-title', text: page.label }), ...page.content],
    );
    tabs.push(tab);
    panels.push(panel);
  }
  nav.append(...tabs);

  let current = 0;
  const select = (index: number, focus = false): void => {
    current = index;
    if (search.value !== '') {
      search.value = '';
      filter();
    }
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
    if (focus) {
      tabs[index].focus();
    }
  };

  const filter = (): void => {
    const searching = search.value.trim() !== '';
    const found = applySearch(pages, panels, search.value, current);
    nav.classList.toggle('settings-nav-searching', searching);
    tabs.forEach((tab, i) => tab.setAttribute('aria-selected', String(!searching && i === current)));
    empty.textContent =
      searching && found === 0 ? t('dialog.settings.noResults', { query: search.value }) : '';
  };

  tabs.forEach((tab, i) => tab.addEventListener('click', () => select(i)));
  nav.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    const index =
      step !== undefined
        ? (current + step + tabs.length) % tabs.length
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? tabs.length - 1
            : null;
    if (index !== null) {
      event.preventDefault();
      select(index, true);
    }
  });
  search.addEventListener('input', filter);
  // Esc in a typed search clears it; the dialog closes on the next Esc.
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && search.value !== '') {
      event.preventDefault();
      event.stopPropagation();
      search.value = '';
      filter();
    }
  });
  select(0);

  const element = el('div', { className: 'settings-frame' }, [
    search,
    el('div', { className: 'settings-layout' }, [
      nav,
      el('div', { className: 'settings-pages' }, [...panels, empty]),
    ]),
  ]);
  return { element, search };
}

/**
 * Show only the settings that contain every word of `query` (all of them
 * when it is blank, with the `current` page alone shown); returns how many
 * match.
 */
function applySearch(
  pages: readonly SettingsPage[],
  panels: readonly HTMLElement[],
  query: string,
  current: number,
): number {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const searching = words.length > 0;
  let found = 0;
  pages.forEach((page, i) => {
    const panel = panels[i];
    let shown = 0;
    for (const item of panel.querySelectorAll<HTMLElement>('.settings-item')) {
      const text = fold(`${page.label} ${item.textContent ?? ''}`);
      const match = !searching || words.every((word) => text.includes(word));
      item.classList.toggle('settings-filtered-out', !match);
      if (match) shown++;
    }
    // Notes and headings that are not settings step aside during a search.
    for (const node of panel.querySelectorAll<HTMLElement>('*')) {
      if (
        node.classList.contains('settings-item') ||
        node.closest('.settings-item, .settings-keep') ||
        node.classList.contains('settings-page-title')
      ) {
        continue;
      }
      const holdsMatch = node.querySelector('.settings-item:not(.settings-filtered-out), .settings-keep');
      node.classList.toggle('settings-search-hidden', searching && !holdsMatch);
    }
    panel.hidden = searching ? shown === 0 : i !== current;
    found += shown;
  });
  return found;
}
