// SPDX-License-Identifier: MIT
import { FileWarning } from 'lucide';
import { LARGE_OP_CELLS, headingsOf, pct } from '../app/commands/shared';
import { t } from '../app/i18n';
import type { AppState } from '../app/state';
import type { LosslessDocument } from '../core/csv/lossless-document';
import {
  findValueChanges,
  MAX_VALUE_CHANGE_CELLS,
  VALUE_CHANGE_KINDS,
  type ValueChangeCell,
  type ValueChangeKind,
  type ValueChanges,
} from '../core/csv/value-changes';
import { isDelimitedFile } from '../core/editor-document';
import { cellLabel, columnLabel } from '../core/formula';
import { runInSlices, stoppable } from '../core/paced-work';
import { columnName } from './column-name';
import { textButton } from './components/button';
import { resultRow } from './components/result-row';
import { checkBox, formCheck, formField, formSection } from './dialogs/form-layout';
import { helpDetails } from './dialogs/shared';
import {
  buildSidePanelChrome,
  hideDockedPanel,
  showDockedPanel,
  uncoverSheet,
  type SidePanelChrome,
} from './dialogs/side-panel';
import { clearChildren, el } from './dom';
import type { Grid } from './grid';
import { listInParts } from './list-in-parts';

/** The choice of every column. */
const ALL = '';

/** A finished check of one state of one document. */
interface ShownCheck {
  doc: LosslessDocument;
  revision: number;
  changes: ValueChanges;
}

const number = (n: number): string => n.toLocaleString('en-US');

/** More cells than a check runs through at once without yielding to the browser. */
const isLarge = (doc: LosslessDocument): boolean => doc.rowCount * doc.columnCount > LARGE_OP_CELLS;

/**
 * Data > Check Values > Check Values Other Software Changes…: the values of a
 * CSV file that a spreadsheet would read as something else than the text they
 * are (`src/core/csv/value-changes.ts`), such as 0123 and 1-2. A side panel
 * like Check Characters: created once, opened and closed, closed only from
 * its header ×. It only reads the file, so it works on a protected one too.
 *
 * The kinds and the column only choose what is listed of a finished check. A
 * file of up to `LARGE_OP_CELLS` cells is checked again whenever it changes;
 * a larger one keeps its last list after a change, marked as out of date,
 * until Check Again is pressed. Choosing an entry goes to its cell.
 */
export class ValueChangePanel {
  readonly element: HTMLElement;
  readonly columnSelect = el('select');
  readonly message = el('p', { className: 'empty-state', attrs: { role: 'status' } });
  readonly list = el('ul', { className: 'result-list' });
  readonly recheckButton = textButton({ label: '' });
  private readonly chrome: SidePanelChrome;
  private readonly controls = el('div', { className: 'form-layout' });
  private readonly kindChecks = new Map<ValueChangeKind, { input: HTMLInputElement; label: HTMLElement }>();
  private readonly truncatedNote = el('p', { className: 'dialog-note' });
  private readonly staleBox = el('div', { className: 'form-section' });
  private shown: ShownCheck | null = null;
  private running: LosslessDocument | null = null;
  private token = 0;

  constructor(
    private readonly state: AppState,
    private readonly grid: Grid,
  ) {
    this.element = el('div', {
      className: 'side-panel comments-panel value-change-panel',
      attrs: { role: 'complementary' },
    });
    this.chrome = buildSidePanelChrome(this.element, {
      icon: FileWarning,
      title: t('panel.valueChanges.title'),
      closeLabel: t('panel.valueChanges.close'),
      onClose: () => this.close(),
    });
    for (const kind of VALUE_CHANGE_KINDS) {
      const input = checkBox(`value-change-${kind}`);
      input.checked = true;
      input.addEventListener('change', () => this.render());
      this.kindChecks.set(kind, { input, label: el('span') });
    }
    this.columnSelect.addEventListener('change', () => this.render());
    this.recheckButton.addEventListener('click', () => {
      this.shown = null;
      this.render();
    });
    this.buildControls();
    const body = el('div', { className: 'dialog-body dialog-body-flush' }, [this.controls, this.list]);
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
    this.chrome.relabel(t('panel.valueChanges.title'), t('panel.valueChanges.close'));
    this.buildControls();
    this.render();
  }

  /** Everything above the list, in the language of now. */
  private buildControls(): void {
    this.element.setAttribute('aria-label', t('panel.valueChanges.title'));
    this.recheckButton.textContent = t('panel.checkChars.recheck');
    this.staleBox.replaceChildren(
      el('p', { className: 'dialog-note', text: t('panel.checkChars.stale') }),
      this.recheckButton,
    );
    const checks = [...this.kindChecks.values()].map(({ input, label }) => {
      const check = formCheck(input, '');
      check.querySelector('span')!.replaceWith(label);
      return check;
    });
    this.controls.replaceChildren(
      el('p', { text: t('panel.valueChanges.intro') }),
      formSection(t('panel.valueChanges.kinds'), [...checks, helpDetails(t('panel.valueChanges.help'))]),
      formField(t('panel.valueChanges.column'), this.columnSelect),
      this.message,
      this.truncatedNote,
      this.staleBox,
    );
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
    const doc = tab && isDelimitedFile(tab.doc) ? tab.doc : null;
    this.columnSelect.disabled = !doc;
    for (const { input } of this.kindChecks.values()) {
      input.disabled = !doc;
    }
    if (!doc) {
      this.stop();
      this.shown = null;
      this.showMessage(t('panel.valueChanges.csvOnly'));
      return;
    }
    if (this.shown?.doc !== doc) {
      this.shown = null;
    }
    const isCurrent = this.shown?.revision === doc.revisionCounter;
    if (this.shown && (isCurrent || isLarge(doc))) {
      this.showResult(this.shown, !isCurrent);
    } else if (this.running !== doc) {
      void this.check(doc);
    }
  }

  /** Stop a running check; it shows nothing more. */
  private stop(): void {
    this.token += 1;
    this.running = null;
  }

  private async check(doc: LosslessDocument): Promise<void> {
    this.stop();
    const token = this.token;
    const revision = doc.revisionCounter;
    // A change while checking makes the rows read so far describe no one state of the file.
    const isStopped = (): boolean => token !== this.token || doc.revisionCounter !== revision;
    this.running = doc;
    this.showMessage(t('panel.valueChanges.checking', { pct: 0 }));
    const changes = await runInSlices(stoppable(findValueChanges(doc), isStopped), (done) => {
      if (token === this.token) {
        this.message.textContent = t('panel.valueChanges.checking', { pct: pct(done, 1) });
      }
    });
    if (token !== this.token) {
      return;
    }
    this.running = null;
    if (changes && !isStopped()) {
      this.shown = { doc, revision, changes };
    }
    this.render();
  }

  /** A message with no list: the panel cannot check this tab, or a check is running. */
  private showMessage(text: string): void {
    this.message.textContent = text;
    clearChildren(this.list);
    this.truncatedNote.hidden = true;
    this.staleBox.hidden = true;
    for (const [kind, { label }] of this.kindChecks) {
      label.textContent = t(`panel.valueChanges.kind.${kind}`);
    }
  }

  private showResult({ doc, changes }: ShownCheck, isStale: boolean): void {
    this.listColumns(doc, changes);
    const col = this.columnSelect.value === ALL ? null : Number(this.columnSelect.value);
    for (const [kind, { label }] of this.kindChecks) {
      label.textContent = t('panel.checkChars.kindCount', {
        kind: t(`panel.valueChanges.kind.${kind}`),
        n: number(changes.count([kind], col)),
      });
    }
    const kinds = VALUE_CHANGE_KINDS.filter((kind) => this.kindChecks.get(kind)!.input.checked);
    const count = changes.count(kinds, col);
    this.message.textContent =
      kinds.length === 0
        ? t('panel.valueChanges.noKinds')
        : count === 0
          ? t('panel.valueChanges.none')
          : t('panel.valueChanges.count', { n: number(count) });
    listInParts(this.list, changes.cells(kinds, col), (cell) => this.entry(doc, cell));
    this.truncatedNote.hidden = count <= MAX_VALUE_CHANGE_CELLS;
    this.truncatedNote.textContent = t('panel.checkChars.truncated', { n: number(MAX_VALUE_CHANGE_CELLS) });
    this.staleBox.hidden = !isStale;
  }

  /** The columns with such values and how many each has. The one that was chosen stays chosen while it has some. */
  private listColumns(doc: LosslessDocument, changes: ValueChanges): void {
    const headings = headingsOf(doc, doc.leadingNoteRows);
    const chosen = this.columnSelect.value;
    const option = (value: string, name: string, col: number | null): HTMLOptionElement =>
      el('option', {
        text: t('panel.checkChars.kindCount', {
          kind: name,
          n: number(changes.count(VALUE_CHANGE_KINDS, col)),
        }),
        attrs: { value },
      });
    this.columnSelect.replaceChildren(
      option(ALL, t('panel.valueChanges.allColumns'), null),
      ...changes
        .columns()
        .map((col) =>
          option(String(col), columnName({ letter: columnLabel(col), heading: headings[col] ?? '' }), col),
        ),
    );
    this.columnSelect.value = chosen;
    if (this.columnSelect.selectedIndex < 0) {
      this.columnSelect.value = ALL;
    }
  }

  /** One entry: the cell with its value and what it would be read as. */
  private entry(doc: LosslessDocument, { row, col, kind }: ValueChangeCell): HTMLElement {
    const ref = cellLabel(row, col);
    const kindName = t(`panel.valueChanges.kind.${kind}`);
    const value = doc.getValue(row, col);
    return resultRow({
      ref,
      content: t('panel.checkChars.group', { kind: kindName, chars: value }),
      label: t('panel.checkChars.jumpTo', { cell: ref, kinds: kindName }),
      onOpen: (isPressed) => this.reveal(doc, row, col, isPressed),
    });
  }

  /** Select and show the cell. After a key, the keyboard stays on the list, to go on to the next entry. */
  private reveal(doc: LosslessDocument, row: number, col: number, isPressed: boolean): void {
    if (this.state.activeTab?.doc !== doc) {
      return;
    }
    uncoverSheet();
    this.grid.reveal(row, col);
    if (isPressed) {
      this.grid.focusGridSilently();
    }
  }
}
