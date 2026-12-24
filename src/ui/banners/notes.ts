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
import { Hash, Trash2 } from 'lucide';
import { t } from '../../app/i18n';
import type { AppState, Tab } from '../../app/state';
import { isCsv } from '../../core/editor-document';
import { buildBanner, type Banner } from '../components/banner';

export class NotesBanner {
  readonly element: HTMLElement;
  private readonly banner: Banner;
  /** Tabs whose banner the person closed. */
  private readonly closed = new WeakSet<Tab>();

  /** `remove` deletes the active tab's notes (`sheet.removeLeadingNotes`). */
  constructor(
    private readonly state: AppState,
    remove: () => void,
  ) {
    this.banner = buildBanner({
      className: 'notes-banner',
      icon: Hash,
      actionIcon: Trash2,
      onAction: remove,
      onClose: () => {
        const tab = this.state.activeTab;
        if (tab) {
          this.closed.add(tab);
        }
        this.render();
      },
    });
    this.element = this.banner.element;
  }

  /** Show the banner while the active tab is a CSV file with notes above its table that the person has not closed it for. */
  render(): void {
    const tab = this.state.activeTab;
    const rows = tab !== null && !this.closed.has(tab) && isCsv(tab.doc) ? tab.doc.leadingNoteRows : 0;
    const first = rows + 1;
    this.banner.show(
      rows === 0
        ? null
        : {
            title: t('leadingNotes.banner.title', { n: rows }),
            hint: t('leadingNotes.banner.hint', { first }),
            action: t('leadingNotes.banner.remove'),
            actionTitle: t('leadingNotes.banner.removeTitle', { n: rows, first }),
            close: t('leadingNotes.banner.close'),
          },
    );
  }
}
