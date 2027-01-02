// SPDX-License-Identifier: MIT
import type { AppState, FormulaRefTarget } from '../app/state';
import { isOneCell } from '../app/state/merged-cells';
import type { Commands } from '../app/commands';
import { textToEdit, yearChoices } from '../app/state/entered';
import { nameChoices } from '../app/state/names';
import { t } from '../app/i18n';
import { joinList } from '../app/list-text';
import { getEditHints } from '../app/settings';
import { extractFormulaRefs, type FormulaRefRange } from '../core/formula';
import { selectionRefLabel } from '../core/selection-label';
import { dateStampKeyOf, localDateStamp } from '../app/shortcuts';
import { Check, X, type IconNode } from 'lucide';
import { el, focusOnTapWithoutRevealScroll } from './dom';
import { createIcon } from './icon';
import { FormulaAutocomplete, FormulaFieldRef, isRefToggleKey } from './formula-autocomplete';
import { isComposingKey } from './ime';
import { CellHintButton } from './cell/hint';
import type { CellPlace } from '../core/workbook/cell/hints';
import { partButton } from './components/button';
import { setTooltip } from './tooltip';

/** The raw text currently being typed for a cell, before it is committed. */
export interface FormulaLivePreview {
  row: number;
  col: number;
  value: string;
}

/** The grid's cell editor, as the input bar's Apply and Discard need it. */
export interface CellEditorControl {
  /**
   * End the cell editor's edit, keeping the text or putting back the cell's
   * value. `false` while a protected file holds the text for the protection
   * banner's answer (design system D-57), so the keyboard stays up for it.
   */
  finishEditing(keep: boolean): boolean;
  /** Close the on-screen keyboard and leave the grid focused. */
  dismissKeyboard(): void;
}

/**
 * Formula bar for the selected cell. Shows and edits the raw cell input —
 * for formula cells this is the underlying formula expression, while the
 * grid shows the calculated value. Values containing newlines are edited
 * here (the inline grid editor is single-line). Enter applies the value and
 * moves down; Alt+Enter inserts a newline; Escape drops what was typed,
 * shows the cell's value again and goes back to the grid.
 *
 * The accessible function autocomplete and pointer-driven cell references are
 * provided by the shared {@link FormulaAutocomplete} / {@link FormulaFieldRef}
 * helpers, so the formula bar and the inline cell editor behave identically.
 */
export class FormulaBar implements FormulaRefTarget {
  readonly element: HTMLElement;
  private readonly refEl: HTMLElement;
  private readonly textarea: HTMLTextAreaElement;
  private readonly hintEl: HTMLElement;
  /** Visually hidden description of the currently referenced ranges (for AT). */
  private readonly refsDescEl: HTMLElement;
  private readonly autocomplete: FormulaAutocomplete;
  private readonly ref: FormulaFieldRef;
  /** What is easy to miss about the selected cell, at the end of the field. */
  private readonly cellHint: CellHintButton;
  private readonly applyButton: HTMLButtonElement;
  private readonly cancelButton: HTMLButtonElement;
  /** True between compositionstart and compositionend (IME is composing). */
  private composing = false;
  /** The edit being written, while it waits for an answer (a CSV file's conversion question). */
  private writing: { row: number; col: number; value: string } | null = null;
  /** The grid's cell editor, for Apply and Discard (set by the shell). */
  cellEditor: CellEditorControl | null = null;

  constructor(
    private readonly state: AppState,
    private readonly commands: Commands,
    private readonly moveDown: () => void,
    /** Receives the referenced ranges to highlight in the grid ([] clears). */
    private readonly onRefsChange: (refs: FormulaRefRange[]) => void = () => undefined,
    /** Receives the in-progress raw text for the grid to render live while
     * typing, ahead of the commit on blur/Enter/Escape (null clears it). */
    private readonly onLiveValueChange: (preview: FormulaLivePreview | null) => void = () => undefined,
    /** Selects the cell a hint tells of. */
    goTo: (place: CellPlace) => void = () => undefined,
    /** Gives the keyboard back to the grid. */
    private readonly leave: () => void = () => undefined,
  ) {
    this.cellHint = new CellHintButton(state, goTo);
    this.refEl = el('div', { className: 'cell-ref', attrs: { 'aria-hidden': 'true' } });
    this.textarea = el('textarea', {
      attrs: { rows: '1', spellcheck: 'false', 'aria-describedby': 'formula-hint formula-refs-desc' },
    });
    this.refsDescEl = el('span', {
      className: 'visually-hidden',
      attrs: { id: 'formula-refs-desc' },
    });
    // Editing guidance is no longer persistent visible chrome: it lives in a
    // native tooltip (mouse/touch long-press) plus this visually hidden,
    // ARIA-linked description (keyboard / screen readers), both controlled by
    // the editing-help preference (File > Settings, Show tips while editing).
    this.hintEl = el('span', { className: 'visually-hidden', attrs: { id: 'formula-hint' } });
    const field = el('div', { className: 'formula-field' }, [
      this.textarea,
      this.cellHint.element,
      this.refsDescEl,
    ]);
    this.applyButton = this.actionButton('apply', Check, true);
    this.cancelButton = this.actionButton('cancel', X, false);
    const actions = el('div', { className: 'formula-bar-actions' }, [this.cancelButton, this.applyButton]);
    this.element = el('div', { className: 'formula-bar' }, [this.refEl, field, actions, this.hintEl]);

    this.autocomplete = new FormulaAutocomplete(
      this.textarea,
      field,
      false,
      {
        days: (text) => {
          const { doc, selection } = this.state.activeTab ?? {};
          return doc && selection
            ? yearChoices(doc, selection.row, selection.col, text)
            : { days: [], taken: null };
        },
        apply: () => this.finish(true),
      },
      (word) => {
        const { doc, selection } = this.state.activeTab ?? {};
        return doc && selection
          ? nameChoices(doc, word, selection.row, selection.col)
          : { isName: false, names: [] };
      },
    );
    this.ref = new FormulaFieldRef(
      this.textarea,
      () => this.autocomplete.hide(),
      () => this.updateRefs(),
    );

    this.textarea.addEventListener('keydown', (event) => this.onKeyDown(event));
    this.textarea.addEventListener('compositionstart', () => {
      this.composing = true;
    });
    this.textarea.addEventListener('compositionend', () => {
      this.composing = false;
      // Composition committed text; refresh completions/highlights from it.
      this.autocomplete.update();
      this.updateRefs();
    });
    this.textarea.addEventListener('input', () => {
      // Typing invalidates any pending pointer-entered reference.
      this.ref.clear();
      // Don't recompute/overwrite completions mid-composition.
      if (!this.composing) {
        this.autocomplete.update();
      }
      this.updateRefs();
      this.updateLivePreview();
    });
    this.textarea.addEventListener('click', () => this.autocomplete.update());
    this.textarea.addEventListener('blur', () => {
      this.autocomplete.hide();
      this.commit();
      this.autocomplete.reset();
      this.clearRefs();
    });
    this.textarea.addEventListener('focus', () => this.updateRefs());
    // On a phone the bar sits below the grid, under where the keyboard opens:
    // focus it on tap without Safari scrolling the whole page up (#592).
    focusOnTapWithoutRevealScroll(this.textarea);

    this.state.formulaRefTarget = this;
  }

  /**
   * Apply or Discard. CSS shows them only on a phone typing into a cell with
   * the on-screen keyboard up, where this bar sits right above the keyboard
   * (design system D-56) and the keyboard has no Esc. Each is an icon over
   * its name, as on the action bar: a touch screen shows no tooltip, and a
   * bare × reads as close, clear the field or undo. Pressing one keeps the
   * focus where it is, so the text being typed is still there to act on.
   */
  private actionButton(kind: 'apply' | 'cancel', icon: IconNode, keep: boolean): HTMLButtonElement {
    const button = partButton('formula-bar-action', { className: `formula-bar-${kind}` }, [
      createIcon(icon, 'formula-bar-action-icon', 20),
      el('span', { className: 'formula-bar-action-label' }),
    ]);
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => this.finish(keep));
    return button;
  }

  /**
   * End the edit, in this bar or in the cell, and close the keyboard: Apply
   * keeps the text and stays on the cell, Discard puts back the cell's value.
   * Leaving this bar's field commits it (its `blur`), so Discard first puts
   * the value back, as Esc does.
   */
  private finish(keep: boolean): void {
    const cell = this.cellEditor;
    if (document.activeElement === this.textarea) {
      if (!keep) {
        this.textarea.value = this.cellValue();
      }
      if (cell) {
        cell.dismissKeyboard();
      } else {
        this.textarea.blur();
      }
      return;
    }
    if (cell?.finishEditing(keep)) {
      cell.dismissKeyboard();
    }
  }

  /**
   * Recompute the referenced ranges of the formula being edited and push
   * them to the grid highlight + the accessible description. Invalid or
   * incomplete reference syntax simply yields fewer (or no) ranges.
   */
  private updateRefs(): void {
    const value = this.textarea.value;
    const refs = value.startsWith('=') ? extractFormulaRefs(value) : [];
    this.refsDescEl.textContent =
      refs.length > 0 ? t('formulaBar.refsLabel', { list: joinList(refs.map((r) => r.text)) }) : '';
    this.onRefsChange(refs);
  }

  private clearRefs(): void {
    this.refsDescEl.textContent = '';
    this.onRefsChange([]);
  }

  /** Push the in-progress raw text for the selected cell to the grid. */
  private updateLivePreview(): void {
    const tab = this.state.activeTab;
    if (!tab || !tab.selection) return;
    const { row, col } = tab.selection;
    this.onLiveValueChange({ row, col, value: this.textarea.value });
  }

  // ----- FormulaRefTarget: pointer-entered references from the grid -----

  isCapturing(): boolean {
    return this.ref.isCapturing();
  }

  beginRef(): void {
    this.ref.beginRef();
  }

  setRef(text: string): void {
    this.ref.setRef(text);
  }

  endRef(): void {
    this.ref.endRef();
  }

  private onKeyDown(event: KeyboardEvent): void {
    // While the IME is composing, let it own every key (Enter confirms a
    // candidate, Escape cancels one). Never commit or run autocomplete then.
    if (isComposingKey(event, this.composing)) {
      return;
    }
    if (this.autocomplete.onKeyDown(event)) {
      return;
    }
    if (isRefToggleKey(event) && this.ref.toggleReference()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // Alt+Enter inserts a newline, Ctrl+; / Ctrl+Shift+; today's date / the
    // current time, at the caret.
    const stamp = dateStampKeyOf(event);
    if ((event.key === 'Enter' && event.altKey) || stamp) {
      event.preventDefault();
      event.stopPropagation();
      const { selectionStart, selectionEnd } = this.textarea;
      this.textarea.setRangeText(stamp ? localDateStamp(stamp) : '\n', selectionStart, selectionEnd, 'end');
      this.autocomplete.update();
    } else if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      this.commit();
      // Ctrl+Enter (Cmd+Enter) commits and stays on the cell.
      if (!event.ctrlKey && !event.metaKey) {
        this.moveDown();
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.textarea.value = this.cellValue();
      this.commit();
      this.leave();
    }
  }

  /**
   * The selected cell's value in the document: what Esc and Discard put
   * back. The bar writes to the document only when an edit ends (Enter,
   * Apply, leaving the field), so this is the value from before the text
   * now being typed, never older: an edit applied earlier on the same cell
   * stays applied.
   */
  private cellValue(): string {
    const tab = this.state.activeTab;
    return tab?.selection ? textToEdit(tab.doc, tab.selection.row, tab.selection.col) : '';
  }

  private commit(): void {
    // The value is about to be written to the document (or already matches
    // it), so the live preview override is no longer needed either way.
    this.onLiveValueChange(null);
    const tab = this.state.activeTab;
    if (!tab || !tab.selection) return;
    const { row, col } = tab.selection;
    const { year } = this.autocomplete;
    const { value } = this.textarea;
    // The question takes the focus, so the field's `blur` asks for the same edit again.
    const { writing } = this;
    if (writing && writing.row === row && writing.col === col && writing.value === value) {
      return;
    }
    if (year !== undefined || value !== textToEdit(tab.doc, row, col)) {
      const edit = { row, col, value };
      this.writing = edit;
      void this.commands.commitCellEdit(tab, row, col, value, undefined, year).finally(() => {
        if (this.writing === edit) {
          this.writing = null;
        }
      });
    }
  }

  /**
   * Commit what is being typed in this bar's own field, if anything. The grid
   * calls this before it selects another cell (`Grid.onCommitOutside`):
   * `refresh` then shows that cell's value in the field, so by the time the
   * field's `blur` comes, the typed text is gone.
   */
  commitTyped(): void {
    if (document.activeElement === this.textarea) {
      this.commit();
    }
  }

  /** Whether this bar's own field is being typed in and holds something else than its cell. */
  hasTyped(): boolean {
    return document.activeElement === this.textarea && this.textarea.value !== this.cellValue();
  }

  /**
   * Commit what is being typed in this bar's own field, before a command that
   * reads the file. False when that has to wait: a rule refuses the value,
   * which stays in the field to be put right, or the file is protected.
   */
  finishTyped(): boolean {
    if (!this.hasTyped()) {
      return true;
    }
    if (this.state.activeTab?.readOnly) {
      // Leaving the field asks in the protection banner, which enters the text once editing starts.
      this.cellEditor?.dismissKeyboard();
      return false;
    }
    const { value } = this.textarea;
    let isTaken = true;
    this.state.valueRefused = () => {
      isTaken = false;
    };
    this.commit();
    this.state.valueRefused = null;
    if (!isTaken) {
      this.textarea.value = value;
    }
    return isTaken;
  }

  /**
   * Mirror the text being typed in the cell's own editor, so the bar never
   * shows the old value while the cell shows new text. `null` means the
   * editor closed: show the cell's value again (the committed text, or the
   * old one after a cancel). Writing `value` fires no input event, so this
   * never commits, completes or highlights anything from the bar itself.
   */
  showEditorText(text: string | null): void {
    if (this.element.hidden || document.activeElement === this.textarea) {
      return;
    }
    if (text !== null || this.state.activeTab?.selection) {
      this.textarea.value = text ?? this.cellValue();
    }
  }

  refresh(selectionChanged: boolean): void {
    // Hidden on a Markdown/JSON worksheet (see `refreshSourceSheetViews`,
    // `src/ui/shell/surfaces.ts`) — never pull that worksheet's whole-document text into
    // the textarea just because some other event triggered a refresh.
    if (this.element.hidden) {
      return;
    }
    this.textarea.setAttribute('aria-label', t('formulaBar.label'));
    // The visible name is the accessible name; the title says what happens.
    for (const [button, label, title] of [
      [this.applyButton, 'formulaBar.apply', 'formulaBar.applyTitle'],
      [this.cancelButton, 'formulaBar.cancel', 'formulaBar.cancelTitle'],
    ] as const) {
      button.querySelector('.formula-bar-action-label')!.textContent = t(label);
      setTooltip(button, t(title));
    }
    // Tooltip + accessible description follow the editing-help preference.
    if (getEditHints()) {
      this.hintEl.textContent = t('formulaBar.hint');
      this.textarea.dataset.tooltip = t('formulaBar.hint');
    } else {
      this.hintEl.textContent = '';
      delete this.textarea.dataset.tooltip;
    }
    const tab = this.state.activeTab;
    this.cellHint.refresh(tab);
    if (!tab || !tab.selection) {
      this.refEl.textContent = '';
      this.textarea.value = '';
      this.textarea.disabled = true;
      this.autocomplete.hide();
      return;
    }
    this.textarea.disabled = false;
    const { row, col } = tab.selection;
    // The reference box shows the whole selection (A1, A1:B2, 1:3, A:C, or the
    // used range for Select All) — never only the active cell. Selection
    // semantics are unchanged; this is display only.
    // One merged cell goes by the address of the cell it shows.
    const selected = this.state.selectedRange(tab);
    const range =
      selected && isOneCell(tab, selected) ? { top: row, left: col, bottom: row, right: col } : selected;
    this.refEl.textContent = range
      ? selectionRefLabel({
          range,
          kind: tab.selectionKind,
          rowCount: tab.doc.rowCount,
          columnCount: tab.doc.columnCount,
        })
      : '';
    // The formula bar shows what an editor starts with (the formula
    // expression for formula cells); the grid shows the calculated value.
    const value = textToEdit(tab.doc, row, col);
    if (selectionChanged) {
      this.autocomplete.reset();
    }
    if (document.activeElement !== this.textarea || selectionChanged) {
      this.textarea.value = value;
    }
  }
}
