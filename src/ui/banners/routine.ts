// SPDX-License-Identifier: MIT
/**
 * The routine banner above the table (knowledge/formats/csv-check-sheets.md,
 * decision 9). When a CSV file is opened whose headings a routine kept on
 * this device holds (saved steps with the headings of the file they are
 * for), the banner names the routine and offers Run Steps
 * (`data.runSteps`), which shows that routine first. It never runs
 * anything on its own. It shows only while the file is as it was opened:
 * after any change, or once closed, it stays hidden for that file until the
 * page is loaded again.
 */
import { ListVideo, Play } from 'lucide';
import { isCommandAvailable } from '../../app/edition';
import { t } from '../../app/i18n';
import { getSavedCsvSteps } from '../../app/saved-csv-steps';
import type { AppState, Tab } from '../../app/state';
import { routineFor } from '../../core/csv/routine';
import { removesLeadingNotes } from '../../core/csv/steps';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { isDelimitedFile, type EditorDocument } from '../../core/editor-document';
import { buildBanner, type Banner } from '../components/banner';

/** The headings `steps` name columns by: row 1, or the first row after the notes. */
function headingsFor(doc: LosslessDocument, notes: boolean): string[] {
  const row = notes ? doc.leadingNoteRows : 0;
  const fields = row < doc.rowCount ? doc.fieldCount(row) : 0;
  return Array.from({ length: fields }, (_, col) => doc.getValue(row, col));
}

export class RoutineBanner {
  readonly element: HTMLElement;
  private readonly banner: Banner;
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
    this.banner = buildBanner({
      className: 'routine-banner',
      icon: ListVideo,
      actionIcon: Play,
      onAction: () => {
        this.hideForActiveTab();
        run();
      },
      onClose: () => this.hideForActiveTab(),
    });
    this.element = this.banner.element;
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
    this.banner.show(
      name === null
        ? null
        : {
            title: t('routineBanner.title', { name }),
            hint: t('routineBanner.hint'),
            action: t('routineBanner.run'),
            actionTitle: t('routineBanner.runTitle', { name }),
            close: t('routineBanner.close'),
          },
    );
  }
}
