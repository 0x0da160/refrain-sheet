// SPDX-License-Identifier: MIT
/**
 * The routine banner above the table (docs/proposals/csv-check-sheets.md,
 * decision 9). When a CSV file is opened whose headings a routine kept on
 * this device holds (saved steps with the headings of the file they are
 * for), the banner names the routine and offers Run Steps
 * (`data.runSteps`), which shows that routine first. It never runs
 * anything on its own. It shows only while the file is as it was opened:
 * after any change, or once closed, it stays hidden for that file until the
 * page is loaded again. It looks like the notes banner and shares its
 * styles (`src/styles/notes-banner.css`).
 */
import { ListVideo, X } from 'lucide';
import { isCommandAvailable } from '../app/edition';
import { t } from '../app/i18n';
import { getSavedCsvSteps } from '../app/saved-csv-steps';
import type { AppState, Tab } from '../app/state';
import { routineFor } from '../core/csv-routine';
import { removesLeadingNotes } from '../core/csv-steps';
import type { LosslessDocument } from '../core/csv/lossless-document';
import { isDelimitedFile, type EditorDocument } from '../core/editor-document';
import { el } from './dom';
import { createIcon } from './icon';

/** The headings `steps` name columns by: row 1, or the first row after the notes. */
function headingsFor(doc: LosslessDocument, notes: boolean): string[] {
  const row = notes ? doc.leadingNoteRows : 0;
  const fields = row < doc.rowCount ? doc.fieldCount(row) : 0;
  return Array.from({ length: fields }, (_, col) => doc.getValue(row, col));
}

export class RoutineBanner {
  readonly element: HTMLElement;
  private readonly title: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly runButton: HTMLButtonElement;
  private readonly runLabel: HTMLElement;
  private readonly closeButton: HTMLButtonElement;
  /** Tabs whose banner the person closed or used. */
  private readonly closed = new WeakSet<Tab>();
  /** The routine found for each tab's file when it was first shown, and the file's revision then. */
  private readonly offered = new WeakMap<
    Tab,
    { doc: EditorDocument; revision: number; name: string | null }
  >();

  /** `run` opens Run Steps on the active tab (`data.runSteps`). */
  constructor(
    private readonly state: AppState,
    run: () => void,
  ) {
    this.title = el('span', { className: 'notes-banner-title' });
    this.hint = el('span', { className: 'notes-banner-hint' });
    this.runLabel = el('span', { className: 'notes-banner-remove-label' });
    this.runButton = el(
      'button',
      { className: 'panel-button notes-banner-remove routine-banner-run', attrs: { type: 'button' } },
      [createIcon(ListVideo, 'notes-banner-remove-icon', 16), this.runLabel],
    );
    this.runButton.addEventListener('click', () => {
      this.hideForActiveTab();
      run();
    });
    this.closeButton = el('button', { className: 'notes-banner-close', attrs: { type: 'button' } }, [
      createIcon(X, 'notes-banner-close-icon', 16),
    ]);
    this.closeButton.addEventListener('click', () => this.hideForActiveTab());
    this.element = el(
      'div',
      { className: 'notes-banner routine-banner', attrs: { hidden: '', role: 'region' } },
      [
        createIcon(ListVideo, 'notes-banner-icon', 16),
        el('span', { className: 'notes-banner-text' }, [this.title, this.hint]),
        this.runButton,
        this.closeButton,
      ],
    );
  }

  private hideForActiveTab(): void {
    const tab = this.state.activeTab;
    if (tab) {
      this.closed.add(tab);
    }
    this.render();
  }

  /**
   * The routine to offer for `tab`'s file, or null. Looked up once per file,
   * when it is first shown, so a routine saved from this file is not offered
   * back to it.
   */
  private offerFor(tab: Tab, doc: LosslessDocument): string | null {
    let known = this.offered.get(tab);
    if (!known || known.doc !== doc) {
      const routine = routineFor(getSavedCsvSteps(), (steps) => headingsFor(doc, removesLeadingNotes(steps)));
      known = { doc, revision: doc.revisionCounter, name: routine?.name ?? null };
      this.offered.set(tab, known);
    }
    return known.revision === doc.revisionCounter ? known.name : null;
  }

  /**
   * Show the banner while the active tab is a CSV file, as opened, that a
   * routine kept on this device is for (never in the CSV-only edition, which
   * has no saved steps).
   */
  render(): void {
    const tab = this.state.activeTab;
    const name =
      tab !== null && !this.closed.has(tab) && isDelimitedFile(tab.doc) && isCommandAvailable('data.runSteps')
        ? this.offerFor(tab, tab.doc)
        : null;
    this.element.hidden = name === null;
    if (name === null) {
      return;
    }
    this.title.textContent = t('routineBanner.title', { name });
    this.hint.textContent = t('routineBanner.hint');
    this.element.setAttribute('aria-label', this.title.textContent);
    this.runLabel.textContent = t('routineBanner.run');
    this.runButton.title = t('routineBanner.runTitle', { name });
    this.closeButton.title = t('routineBanner.close');
    this.closeButton.setAttribute('aria-label', t('routineBanner.close'));
  }
}
