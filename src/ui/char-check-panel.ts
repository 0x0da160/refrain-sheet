// SPDX-License-Identifier: MIT
import { ScanText } from 'lucide';
import { LARGE_OP_CELLS, pct } from '../app/commands/shared';
import { t } from '../app/i18n';
import type { AppState, Tab } from '../app/state';
import {
  CHAR_ISSUE_KINDS,
  CharCheckScan,
  MAX_CHAR_ISSUE_CELLS,
  type CharCheckResult,
  type CharIssueCell,
  type CharIssueGroup,
  type CharIssueKind,
} from '../core/csv/char-check';
import type { EncodingId } from '../core/csv/encoding';
import type { LosslessDocument } from '../core/csv/lossless-document';
import { isCsv } from '../core/editor-document';
import { cellLabel } from '../core/formula';
import { forEachIndexSliced } from '../core/scheduler';
import {
  buildSidePanelChrome,
  hideDockedPanel,
  showDockedPanel,
  type SidePanelChrome,
} from './dialogs/side-panel';
import { formCheck, formField, formSection } from './dialogs/form-layout';
import { helpDetails } from './dialogs/shared';
import { clearChildren, el } from './dom';
import type { Grid } from './grid';

const ENCODINGS: readonly EncodingId[] = ['utf-8', 'shift_jis', 'euc-jp'];

/** The most characters an entry shows for one kind before cutting off with "…". */
const MAX_SHOWN_CHARS = 10;

/** A character that would show as nothing, a space, or a mark on its own: written as its code point instead. */
const SHOWN_AS_CODE = /^[\p{C}\p{M}\p{Z}]$/u;

/** A finished check of one state of one document. */
interface ShownCheck {
  doc: LosslessDocument;
  revision: number;
  result: CharCheckResult;
}

/** A long check that is still running. */
interface RunningCheck {
  token: number;
  doc: LosslessDocument;
  target: EncodingId;
}

/**
 * Data > Check Characters…: the cells of a CSV file that hold characters
 * which may not survive saving it in an encoding or reading it into another
 * system (`src/core/csv/char-check.ts`): characters the chosen encoding
 * cannot hold, Shift_JIS / CP932 vendor characters, invisible characters and
 * half-width katakana. A dockable side panel like Check Data, created once
 * and opened and closed, closed only from its header ×. It only reads the
 * file, so it works on a protected file too.
 *
 * The encoding starts as the file's own; choosing another one checks the
 * file as Save with Options would write it. The kind checkboxes only filter
 * the finished check, so they never scan again. A file of up to
 * `LARGE_OP_CELLS` cells is checked again whenever it changes, so a fixed
 * cell drops off at once; a larger one is checked a slice at a time with its
 * progress shown, and after a change keeps its last list, marked as out of
 * date, until Check Again is pressed.
 *
 * Choosing an entry selects and reveals its cell: a view change only, never
 * an undoable edit.
 */
export class CharCheckPanel {
  readonly element: HTMLElement;
  readonly encodingSelect: HTMLSelectElement;
  readonly message: HTMLElement;
  readonly list: HTMLElement;
  readonly recheckButton: HTMLButtonElement;
  private readonly chrome: SidePanelChrome;
  private readonly encodingLabel: HTMLElement;
  private readonly encodingHint: HTMLElement;
  private readonly kindsTitle: HTMLElement;
  private kindsHelp: HTMLDetailsElement;
  private readonly kindChecks = new Map<CharIssueKind, { input: HTMLInputElement; label: HTMLElement }>();
  private readonly truncatedNote: HTMLElement;
  private readonly staleBox: HTMLElement;
  private readonly staleNote: HTMLElement;
  /** The tab the encoding choice belongs to: another tab starts again from its file's encoding. */
  private tab: Tab | null = null;
  private shown: ShownCheck | null = null;
  private running: RunningCheck | null = null;
  private token = 0;

  constructor(
    private readonly state: AppState,
    private readonly grid: Grid,
  ) {
    this.encodingSelect = el('select', { className: 'char-check-encoding' });
    for (const encoding of ENCODINGS) {
      this.encodingSelect.append(
        el('option', { text: t(`encoding.${encoding}`), attrs: { value: encoding } }),
      );
    }
    this.encodingSelect.addEventListener('change', () => this.render());
    const encodingField = formField(t('panel.checkChars.encoding'), this.encodingSelect);
    this.encodingLabel = encodingField.querySelector('label')!;
    this.encodingHint = el('p', {
      className: 'dialog-note form-field-hint',
      text: t('panel.checkChars.encodingHint'),
    });
    encodingField.append(this.encodingHint);

    const checks: HTMLElement[] = [];
    for (const kind of CHAR_ISSUE_KINDS) {
      const input = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
      input.checked = true;
      input.dataset.kind = kind;
      input.addEventListener('change', () => this.render());
      const check = formCheck(input, t(`panel.checkChars.kind.${kind}`));
      this.kindChecks.set(kind, { input, label: check.querySelector('span')! });
      checks.push(check);
    }
    // What the kinds are is background, folded away like a dialog's More details.
    this.kindsHelp = helpDetails(t('panel.checkChars.kindsHint'));
    const kindsSection = formSection(t('panel.checkChars.kinds'), [...checks, this.kindsHelp]);
    this.kindsTitle = kindsSection.querySelector('.form-section-title')!;

    this.message = el('p', { className: 'comments-empty', attrs: { role: 'status' } });
    this.truncatedNote = el('p', { className: 'dialog-note' });
    this.truncatedNote.hidden = true;
    this.staleNote = el('p', { className: 'dialog-note', text: t('panel.checkChars.stale') });
    this.recheckButton = el('button', {
      className: 'panel-button',
      text: t('panel.checkChars.recheck'),
      attrs: { type: 'button' },
    }) as HTMLButtonElement;
    this.recheckButton.addEventListener('click', () => this.recheck());
    this.staleBox = el('div', { className: 'form-section' }, [this.staleNote, this.recheckButton]);
    this.staleBox.hidden = true;

    this.list = el('ul', { className: 'comments-list' });
    this.element = el('div', {
      className: 'side-panel comments-panel char-check-panel',
      attrs: { role: 'complementary', 'aria-label': t('panel.checkChars.title') },
    });
    this.chrome = buildSidePanelChrome(this.element, {
      icon: ScanText,
      title: t('panel.checkChars.title'),
      closeLabel: t('panel.checkChars.close'),
      onClose: () => this.close(),
    });
    // The settings and the result take the form layout (D-47, D-48); the
    // list below runs edge to edge, as in Check Data.
    const controls = el('div', { className: 'form-layout comments-controls' }, [
      encodingField,
      kindsSection,
      this.message,
      this.truncatedNote,
      this.staleBox,
    ]);
    const body = el('div', { className: 'dialog-body' }, [controls, this.list]);
    this.element.append(this.chrome.heading, body, this.chrome.resizeHandle);
    this.element.hidden = true;
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  open(): void {
    if (!this.isOpen) {
      showDockedPanel(this.element);
    }
    this.render();
  }

  close(): void {
    hideDockedPanel(this.element);
    this.stop();
  }

  /** Re-translate labels (locale change) and show the list again. */
  refresh(): void {
    this.chrome.relabel(t('panel.checkChars.title'), t('panel.checkChars.close'));
    this.element.setAttribute('aria-label', t('panel.checkChars.title'));
    this.encodingLabel.textContent = t('panel.checkChars.encoding');
    this.encodingHint.textContent = t('panel.checkChars.encodingHint');
    ENCODINGS.forEach((encoding, i) => {
      this.encodingSelect.options[i].textContent = t(`encoding.${encoding}`);
    });
    this.kindsTitle.textContent = t('panel.checkChars.kinds');
    const kindsHelp = helpDetails(t('panel.checkChars.kindsHint'));
    kindsHelp.open = this.kindsHelp.open;
    this.kindsHelp.replaceWith(kindsHelp);
    this.kindsHelp = kindsHelp;
    this.staleNote.textContent = t('panel.checkChars.stale');
    this.recheckButton.textContent = t('panel.checkChars.recheck');
    this.render();
  }

  /**
   * Show the check of the active tab as it is now: the finished one when it
   * is current, otherwise check it (or, for a large file that has changed,
   * keep the last list and offer to check again).
   */
  render(): void {
    if (!this.isOpen) {
      return;
    }
    const tab = this.state.activeTab;
    const doc = tab && isCsv(tab.doc) ? tab.doc : null;
    this.setControlsEnabled(doc !== null);
    if (!tab || !doc) {
      this.stop();
      this.tab = null;
      this.shown = null;
      this.showMessage(t('panel.checkChars.csvOnly'));
      return;
    }
    if (tab !== this.tab) {
      this.stop();
      this.tab = tab;
      this.shown = null;
      this.encodingSelect.value = doc.encoding;
    }
    const target = this.target;
    const shown = this.shown;
    const sameFile = shown !== null && shown.doc === doc && shown.result.target === target;
    if (sameFile && shown.revision === doc.revisionCounter) {
      this.showResult(shown.result, false);
      return;
    }
    const running = this.running;
    if (running && running.doc === doc && running.target === target) {
      return;
    }
    if (sameFile && isLarge(doc)) {
      this.showResult(shown.result, true);
      return;
    }
    void this.check(doc, target);
  }

  private get target(): EncodingId {
    return this.encodingSelect.value as EncodingId;
  }

  private get chosenKinds(): CharIssueKind[] {
    return CHAR_ISSUE_KINDS.filter((kind) => this.kindChecks.get(kind)!.input.checked);
  }

  /** Check Again: the large file's list is out of date. */
  private recheck(): void {
    const tab = this.state.activeTab;
    if (tab && isCsv(tab.doc)) {
      void this.check(tab.doc, this.target);
    }
  }

  /** Stop a running check; it shows nothing more. */
  private stop(): void {
    this.token += 1;
    this.running = null;
  }

  private async check(doc: LosslessDocument, target: EncodingId): Promise<void> {
    this.stop();
    const token = this.token;
    const revision = doc.revisionCounter;
    const scan = new CharCheckScan(doc, target);
    if (!isLarge(doc)) {
      for (let row = 0; row < doc.rowCount; row++) {
        scan.scanRow(row);
      }
      this.shown = { doc, revision, result: scan.result() };
      this.showResult(this.shown.result, false);
      return;
    }
    this.running = { token, doc, target };
    this.showMessage(t('panel.checkChars.checking', { pct: 0 }));
    const done = await forEachIndexSliced(doc.rowCount, (row) => scan.scanRow(row), {
      onProgress: (n, total) => {
        if (token === this.token) {
          this.message.textContent = t('panel.checkChars.checking', { pct: pct(n, total) });
        }
      },
      // A change while checking makes the rows read so far describe no one state of the file.
      shouldStop: () => token !== this.token || doc.revisionCounter !== revision,
    });
    if (token !== this.token) {
      return;
    }
    this.running = null;
    if (done) {
      this.shown = { doc, revision, result: scan.result() };
    }
    this.render();
  }

  private setControlsEnabled(enabled: boolean): void {
    this.encodingSelect.disabled = !enabled;
    for (const { input } of this.kindChecks.values()) {
      input.disabled = !enabled;
    }
  }

  /** A message with no list: the panel cannot check this tab, or a check is running. */
  private showMessage(text: string): void {
    this.message.textContent = text;
    clearChildren(this.list);
    this.truncatedNote.hidden = true;
    this.staleBox.hidden = true;
    this.labelKinds(null);
  }

  private showResult(result: CharCheckResult, stale: boolean): void {
    this.labelKinds(result);
    const kinds = this.chosenKinds;
    const { cells, count, truncated } = result.select(kinds);
    this.message.textContent =
      kinds.length === 0
        ? t('panel.checkChars.noKinds')
        : count === 0
          ? t('panel.checkChars.none')
          : t('panel.checkChars.count', { n: count });
    clearChildren(this.list);
    for (const cell of cells) {
      this.list.append(this.entry(cell));
    }
    this.truncatedNote.hidden = !truncated;
    this.truncatedNote.textContent = truncated
      ? t('panel.checkChars.truncated', { n: MAX_CHAR_ISSUE_CELLS })
      : '';
    this.staleBox.hidden = !stale;
  }

  /** Each kind's checkbox label, with its number of cells once a check has finished. */
  private labelKinds(result: CharCheckResult | null): void {
    for (const [kind, { label }] of this.kindChecks) {
      const name = t(`panel.checkChars.kind.${kind}`);
      label.textContent = result
        ? t('panel.checkChars.kindCount', { kind: name, n: result.count(kind) })
        : name;
    }
  }

  /** One entry: the cell reference over a line per kind, listing its characters. */
  private entry(cell: CharIssueCell): HTMLElement {
    const ref = cellLabel(cell.row, cell.col);
    const lines = cell.groups.map((group) =>
      t('panel.checkChars.group', {
        kind: t(`panel.checkChars.kind.${group.kind}`),
        chars: shownChars(group),
      }),
    );
    const kinds = cell.groups
      .map((group) => t(`panel.checkChars.kind.${group.kind}`))
      .join(t('panel.checkChars.listSeparator'));
    const item = el(
      'li',
      {
        className: 'comment-item',
        attrs: {
          role: 'button',
          tabindex: '0',
          'aria-label': t('panel.checkChars.jumpTo', { cell: ref, kinds }),
        },
      },
      [
        el('div', { className: 'comment-item-header' }, [
          el('span', { className: 'comment-item-ref', text: ref }),
        ]),
        el('div', { className: 'comment-item-text', text: lines.join('\n') }),
      ],
    );
    const activate = () => this.reveal(cell);
    item.addEventListener('click', activate);
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        activate();
      }
    });
    return item;
  }

  /** Select and show the cell: a view change only, never pushed onto the undo history. */
  private reveal(cell: CharIssueCell): void {
    const tab = this.state.activeTab;
    if (!tab || tab.doc !== this.shown?.doc) {
      return;
    }
    this.grid.reveal(cell.row, cell.col);
  }
}

/** More cells than a check runs through at once without yielding to the browser. */
function isLarge(doc: LosslessDocument): boolean {
  return doc.rowCount * doc.columnCount > LARGE_OP_CELLS;
}

/** A kind's characters as an entry shows them: invisible ones as U+XXXX, the rest as themselves. */
function shownChars(group: CharIssueGroup): string {
  const shown = group.chars.slice(0, MAX_SHOWN_CHARS).map((ch) => {
    if (group.kind !== 'invisible' && !SHOWN_AS_CODE.test(ch)) {
      return ch;
    }
    return `U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
  });
  return group.chars.length > MAX_SHOWN_CHARS ? `${shown.join(' ')} …` : shown.join(' ');
}
