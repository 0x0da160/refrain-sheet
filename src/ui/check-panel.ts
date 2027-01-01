// SPDX-License-Identifier: MIT
import { CircleCheck, CircleDashed, Ellipsis, Info, ShieldCheck, TriangleAlert, type IconNode } from 'lucide';
import { pct } from '../app/commands/shared';
import { t } from '../app/i18n';
import type { AppState, Tab } from '../app/state';
import { hasTable, isCsv, type EditorDocument } from '../core/editor-document';
import { findingsOf, lookThrough, type CheckLinks, type CheckTone, type Seen } from './check-findings';
import { textButton } from './components/button';
import { findingRow } from './components/finding-row';
import {
  buildSidePanelChrome,
  hideDockedPanel,
  showDockedPanel,
  type SidePanelChrome,
} from './dialogs/side-panel';
import { clearChildren, el } from './dom';
import { FileLook } from './file-look';
import { createIcon } from './icon';

const SIGNS: Record<CheckTone, IconNode> = {
  clear: CircleCheck,
  found: TriangleAlert,
  note: Info,
  open: CircleDashed,
};

const cellsOf = (doc: EditorDocument): number =>
  isCsv(doc)
    ? doc.rowCount * doc.columnCount
    : doc.sheets.reduce((sum, sheet) => sum + sheet.rowCount * sheet.columnCount, 0);

/**
 * File > Check Before Sending…: everything about a file that is worth
 * a look before it goes to somebody else, in one list (design system D-111).
 * Each row says how things stand, and a press opens the place, or the tool
 * that shows the places (`check-findings.ts`). A side panel like the tools it
 * leads to, so those open beside it and its list is there to come back to.
 *
 * It only reads the file, so it works on a protected one too. A file of up to
 * `LARGE_OP_CELLS` cells is looked through again whenever it changes; a larger
 * one keeps its last list, marked as out of date, until Check Again is pressed.
 */
export class CheckPanel {
  readonly element: HTMLElement;
  readonly message = el('p', { className: 'check-message', attrs: { role: 'status' } });
  readonly list = el('ul', { className: 'result-list check-list-rows' });
  readonly recheckButton = textButton({ label: '' });
  private readonly note = el('p', { className: 'dialog-note' });
  private readonly staleBox = el('div', { className: 'form-section' });
  private readonly chrome: SidePanelChrome;
  private readonly look = new FileLook<Seen>(
    (done) => (this.message.textContent = t('panel.check.looking', { pct: pct(done, 1) })),
    () => this.render(),
  );

  constructor(
    private readonly state: AppState,
    private readonly links: CheckLinks,
  ) {
    this.element = el('div', { className: 'side-panel check-panel', attrs: { role: 'complementary' } });
    this.chrome = buildSidePanelChrome(this.element, {
      icon: ShieldCheck,
      title: t('panel.check.title'),
      closeLabel: t('panel.check.close'),
      onClose: () => this.close(),
    });
    this.recheckButton.addEventListener('click', () => {
      this.look.forget();
      this.render();
    });
    const head = el('div', { className: 'form-layout' }, [this.message, this.note, this.staleBox]);
    const body = el('div', { className: 'dialog-body dialog-body-flush' }, [head, this.list]);
    this.element.append(this.chrome.heading, body, this.chrome.resizeHandle);
    this.element.hidden = true;
    this.relabel();
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  open(): void {
    // Also when it is open: another panel may be the one that is unfolded.
    showDockedPanel(this.element);
    this.render();
  }

  close(): void {
    hideDockedPanel(this.element);
    this.look.stop();
  }

  /** Re-translate labels (locale change) and show the list again. */
  refresh(): void {
    this.relabel();
    this.render();
  }

  private relabel(): void {
    this.chrome.relabel(t('panel.check.title'), t('panel.check.close'));
    this.element.setAttribute('aria-label', t('panel.check.title'));
    this.recheckButton.textContent = t('panel.checkChars.recheck');
    this.note.textContent = t('panel.check.note');
    this.staleBox.replaceChildren(
      el('p', { className: 'dialog-note', text: t('panel.checkChars.stale') }),
      this.recheckButton,
    );
  }

  /** Show how the active tab stands now, looking through it first when that is not known. */
  render(): void {
    if (!this.isOpen) {
      return;
    }
    const tab = this.state.activeTab;
    if (!tab || !hasTable(tab.doc)) {
      this.look.stop();
      this.look.forget();
      this.message.textContent = t('panel.check.noTable');
      this.note.hidden = true;
      this.staleBox.hidden = true;
      clearChildren(this.list);
      return;
    }
    const { doc } = tab;
    const { seen, isLooking, isStale } = this.look.at(doc, doc, cellsOf(doc), () => lookThrough(doc));
    this.show(tab, seen ?? {}, isLooking);
    this.staleBox.hidden = !isStale;
  }

  private show(tab: Tab, seen: Seen, isLooking: boolean): void {
    const findings = findingsOf(tab, seen, this.links);
    const found = findings.filter(({ tone }) => tone === 'found').length;
    this.note.hidden = false;
    this.message.textContent = isLooking
      ? t('panel.check.looking', { pct: 0 })
      : t(found > 0 ? 'panel.check.found' : 'panel.check.clear', { n: found });
    const held = this.list.contains(document.activeElement) ? document.activeElement!.id : '';
    this.list.replaceChildren(
      ...findings.map(({ id, tone, name, amount, detail, open }) =>
        findingRow({
          id: `check-${id}`,
          sign: createIcon(tone ? SIGNS[tone] : Ellipsis, `check-sign ${tone ?? 'looking'}`),
          ...{ name, amount, detail },
          isPressed: null,
          onPress: open,
        }),
      ),
    );
    // The list is drawn anew at every change; the keyboard stays on its row.
    if (held !== '') {
      this.list.querySelector<HTMLElement>(`#${held}`)?.focus();
    }
  }
}
