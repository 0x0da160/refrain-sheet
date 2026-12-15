// SPDX-License-Identifier: MIT
/**
 * The notes banner above the table. A CSV file whose top rows are notes
 * (lines starting with `#`, as a Google Analytics 4 report download has;
 * `LosslessDocument.leadingNoteRows`) says so and where its table starts,
 * and offers Remove Notes (`sheet.removeLeadingNotes`), which deletes them in
 * one undoable step. It never deletes anything on its own. Closing it hides
 * it for that file until the page is loaded again; Data > Clean Up Values
 * still offers the same command.
 */
import { Hash, Trash2, X } from 'lucide';
import { t } from '../app/i18n';
import type { AppState, Tab } from '../app/state';
import { isCsv } from '../core/editor-document';
import { el } from './dom';
import { createIcon } from './icon';

export class NotesBanner {
  readonly element: HTMLElement;
  private readonly title: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly removeButton: HTMLButtonElement;
  private readonly removeLabel: HTMLElement;
  private readonly closeButton: HTMLButtonElement;
  /** Tabs whose banner the person closed. */
  private readonly closed = new WeakSet<Tab>();

  /** `remove` deletes the active tab's notes (`sheet.removeLeadingNotes`). */
  constructor(
    private readonly state: AppState,
    remove: () => void,
  ) {
    this.title = el('span', { className: 'notes-banner-title' });
    this.hint = el('span', { className: 'notes-banner-hint' });
    this.removeLabel = el('span', { className: 'notes-banner-remove-label' });
    this.removeButton = el(
      'button',
      { className: 'panel-button notes-banner-remove', attrs: { type: 'button' } },
      [createIcon(Trash2, 'notes-banner-remove-icon', 16), this.removeLabel],
    );
    this.removeButton.addEventListener('click', remove);
    this.closeButton = el('button', { className: 'notes-banner-close', attrs: { type: 'button' } }, [
      createIcon(X, 'notes-banner-close-icon', 16),
    ]);
    this.closeButton.addEventListener('click', () => {
      const tab = this.state.activeTab;
      if (tab) {
        this.closed.add(tab);
      }
      this.render();
    });
    this.element = el('div', { className: 'notes-banner', attrs: { hidden: '', role: 'region' } }, [
      createIcon(Hash, 'notes-banner-icon', 16),
      el('span', { className: 'notes-banner-text' }, [this.title, this.hint]),
      this.removeButton,
      this.closeButton,
    ]);
  }

  /** Show the banner while the active tab is a CSV file with notes above its table that the person has not closed it for. */
  render(): void {
    const tab = this.state.activeTab;
    const rows = tab !== null && !this.closed.has(tab) && isCsv(tab.doc) ? tab.doc.leadingNoteRows : 0;
    this.element.hidden = rows === 0;
    if (rows === 0) {
      return;
    }
    const first = rows + 1;
    this.title.textContent = t('leadingNotes.banner.title', { n: rows });
    this.hint.textContent = t('leadingNotes.banner.hint', { first });
    this.element.setAttribute('aria-label', this.title.textContent);
    this.removeLabel.textContent = t('leadingNotes.banner.remove');
    this.removeButton.title = t('leadingNotes.banner.removeTitle', { n: rows, first });
    this.closeButton.title = t('leadingNotes.banner.close');
    this.closeButton.setAttribute('aria-label', t('leadingNotes.banner.close'));
  }
}
