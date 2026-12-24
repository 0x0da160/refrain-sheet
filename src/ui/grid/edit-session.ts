// SPDX-License-Identifier: MIT
/**
 * The IME-safe editing session: the hidden keyboard sink, its promotion into
 * the in-cell editor, commit/cancel, and the editor's autocomplete,
 * reference highlighting, validation picker and rich-text companions.
 * See knowledge/ui/editing-and-ime.md.
 *
 * A collaborator of the grid (see `./core.ts`): it owns no state of its own
 * beyond what is declared here, and reaches shared grid state through
 * `this.core`.
 */
import { isWorkbook } from '../../core/editor-document';
import type { Selection, Tab } from '../../app/state';
import { isOneRowTall, mergesOf } from '../../app/state/merged-cells';
import { t } from '../../app/i18n';
import { getAutoGrowCells, getEditHints } from '../../app/settings';
import { dateStampKeyOf, localDateStamp } from '../../app/shortcuts';
import { runsForText } from '../../core/workbook/rich-text';
import { countExplicitLines, countVisualLines } from '../../core/text-wrap';
import { extractFormulaRefs } from '../../core/formula';
import { FormulaAutocomplete, FormulaFieldRef, isRefToggleKey } from '../formula-autocomplete';
import { isComposingKey } from '../ime';
import { MAX_WRAP_LINES } from './geometry';
import { createSink, richFormatKeyOf } from './dom-support';
import { ValidationPicker } from '../validation-picker';
import { RichCellEditor } from '../rich-cell-editor';
import type { GridCore } from './core';

/** Pixels kept free after the longest line of a widened editor, so the caret never sits on its border. */
const EDITOR_CARET_ROOM = 8;

export class EditSession {
  /** The pending {@link positionSink} frame, if one is requested. */
  private sinkFrame: number | null = null;
  /** Receives the editor's text on each change, and null when it closes (the formula bar). */
  private textListener: ((text: string | null) => void) | null = null;

  constructor(private readonly core: GridCore) {}

  /** See `Grid.onEditorTextChange`. */
  setTextListener(listener: ((text: string | null) => void) | null): void {
    this.textListener = listener;
  }

  /**
   * After any change to the open editor's text: widen the editor if a line no
   * longer fits (see {@link editorWidth}), and tell the listener what it holds
   * now. Reading the value never disturbs an IME composition, so the listener
   * hears about composing text too (the formula bar shows it), while the
   * layout waits for the composition to end like the row growth does.
   */
  private editorTextChanged(): void {
    const editor = this.core.editor;
    if (!editor) {
      return;
    }
    if (!this.core.composing) {
      const cell = this.core.pointer.cellAt(editor.row, editor.col);
      if (cell) {
        this.placeSinkOverCell(cell);
      }
    }
    this.textListener?.(editor.input.value);
  }

  /** Attach the sink's IME and editing listeners (see `createSink`, `replaceSink`). */
  wireSink(sink: HTMLTextAreaElement): void {
    sink.addEventListener('compositionstart', () => {
      this.core.composing = true;
      // A composition that starts while navigating promotes the sink into the
      // cell editor in place (no focus change, no value reset) so the composed
      // text lands in the cell — including engines that fire no keydown first.
      if (!this.core.editor) {
        this.beginTypedEdit();
      }
    });
    sink.addEventListener('compositionend', () => {
      this.core.composing = false;
      if (this.core.editor) {
        // Composition committed text; refresh completions/highlights from it.
        this.core.editor.autocomplete.update();
        this.core.editor.updateRefs();
        this.updateEditGrowth();
        this.editorTextChanged();
      } else {
        // A composition that never had a target cell leaves no stray text.
        this.core.sink.value = '';
      }
    });
    sink.addEventListener('beforeinput', (event) => {
      // Text about to be inserted while no editor is open (an engine that
      // fires neither keydown 229 nor compositionstart first) still promotes
      // the sink before the value changes. Never synthesized from keydown.
      if (!this.core.editor && event.inputType.startsWith('insert')) {
        this.beginTypedEdit();
      }
    });
    sink.addEventListener('keydown', (event) => this.sinkKeyDown(event));
    sink.addEventListener('input', () => this.sinkInput());
    sink.addEventListener('click', () => this.core.editor?.autocomplete.update());
    sink.addEventListener('blur', (event) => {
      // Moving to the formatted field or its toolbar keeps the edit open.
      if (!this.core.editor?.rich?.owns(event.relatedTarget)) {
        this.commitEditor();
      }
    });
  }

  /**
   * Swap in a fresh sink element, focused by the caller. iOS Safari only
   * brings up the on-screen keyboard for a focus that moves to a *different*
   * element: blurring and refocusing the sink that a tap-to-select already
   * focused read-only (#469) never shows it, while focusing another field
   * from the same `pointerup` does (on-device keyboard probe, #588/#590).
   */
  private replaceSink(): void {
    const old = this.core.sink;
    const fresh = createSink();
    this.wireSink(fresh);
    this.core.sink = fresh;
    old.replaceWith(fresh);
  }

  /**
   * A touch edit starting on the silently focused sink gets a fresh one to
   * focus: iOS Safari shows no keyboard for refocusing the same element,
   * even after a blur, only for focus moving to another (#588, #590).
   */
  private freshSinkAfterTap(): void {
    if (this.core.lastPointerType !== 'mouse' && document.activeElement === this.core.sink) {
      this.replaceSink();
    }
  }

  /**
   * Focus the grid's keyboard target (the hidden IME-capturing sink). A plain
   * touch/pen tap only selects a cell — it must not pop the on-screen
   * keyboard (#469) — so DOM focus still moves (scroll-into-view, IME
   * readiness, and any attached physical keyboard keep working exactly as
   * before), but the sink is focused through `focusSinkSilently`, which
   * keeps the on-screen keyboard down. `openEditor` lets it up again when
   * editing actually starts (double-tap, F2, the Type button, …),
   * so the keyboard appears exactly then.
   */
  focusGrid(): void {
    if (this.core.lastPointerType === 'mouse') {
      this.core.sink.focus({ preventScroll: true });
      return;
    }
    this.focusSinkSilently();
  }

  /**
   * Focus the sink without popping the mobile on-screen keyboard, for focus
   * claims that are never an explicit edit-entry gesture (a touch
   * tap-to-select, a document becoming active with nothing else focused).
   * On touch, the sink also keeps `inputmode="none"` (no on-screen keyboard;
   * still editable for a physical keyboard and its IME) until `openEditor`
   * lifts it: Safari reads the field's state only after the read-only mark
   * is gone (see knowledge/ui/mobile-and-touch.md). A keyboard already up
   * for the sink (typing down a column) stays up.
   */
  focusSinkSilently(): void {
    const sink = this.core.sink;
    const doc = sink.ownerDocument;
    const typingWithKeyboard =
      doc.activeElement === sink && doc.documentElement.dataset.keyboardOpen !== undefined;
    if (this.touchFirst() && !typingWithKeyboard) {
      sink.setAttribute('inputmode', 'none');
    }
    sink.readOnly = true;
    sink.focus({ preventScroll: true });
    sink.readOnly = false;
  }

  /** A finger or pen pressed the grid last, or the main pointer is coarse (a phone, before any touch). */
  private touchFirst(): boolean {
    if (this.core.lastPointerType !== 'mouse') {
      return true;
    }
    const view = this.core.element.ownerDocument.defaultView;
    return typeof view?.matchMedia === 'function' && view.matchMedia('(pointer: coarse)').matches;
  }

  /** Promote the focused sink into an empty cell editor for type-to-edit. */
  private beginTypedEdit(): void {
    const tab = this.core.state.activeTab;
    if (tab?.selection && !this.core.editor) {
      this.openEditor(tab, tab.selection.row, tab.selection.col, '');
    }
  }

  // ----- Editing -----

  /**
   * Open the inline cell editor by promoting the permanent sink textarea in
   * place. `initial === null` edits the current value (the raw formula
   * expression for formula cells); the caret lands at `caretOffset` when
   * given (double-click: the clicked position) or at the end of the text
   * otherwise (F2: a common convention). `initial === ''` opens an **empty**
   * editor for type-to-edit — the sink already has focus and may already be
   * receiving the initiating keystroke or IME composition, so its value,
   * caret, and focus are deliberately left untouched (touching them would
   * abort the composition). Any other `initial` seeds the editor. The editor
   * is a `<textarea>`, so it holds multi-line values (Alt+Enter).
   */
  openEditor(tab: Tab, row: number, col: number, initial: string | null, caretOffset?: number): void {
    this.commitEditor();
    if (
      initial !== '' &&
      this.core.lastPointerType !== 'mouse' &&
      document.documentElement.dataset.keyboardOpen === undefined
    ) {
      // A touch edit-entry gesture (not type-to-edit, where a keyboard is
      // already delivering text) is about to bring up the on-screen keyboard.
      // Remember where the grid was before selecting the cell scrolls it:
      // restored when the keyboard closes (`keyboardOpenChanged`).
      this.core.keyboard.rememberScroll();
    }
    if (row < 0 || row >= tab.doc.rowCount || col >= tab.doc.fieldCount(row)) {
      return;
    }
    if (isWorkbook(tab.doc) && tab.doc.activeSheet.paper !== undefined) {
      // Grid paper keeps its squares empty: text goes in text boxes.
      this.core.sink.value = '';
      this.core.state.announce?.(t('notify.paperCells'));
      return;
    }
    ({ row, col } = this.core.navigation.entryCell(tab, { row, col }));
    // Not for `initial === ''`, the type-to-edit path, where the sink is
    // deliberately already focused and mid-keystroke/IME-composition (#487).
    if (initial !== '') {
      this.freshSinkAfterTap();
    }
    this.core.navigation.select(tab, row, col, true);
    const cell = this.core.pointer.cellAt(row, col);
    if (!cell) {
      this.core.navigation.sayWhenHidden(tab);
      return;
    }
    const input = this.core.sink;
    input.classList.add('cell-editor');
    // Wrap Long Cell Text off: a long line widens the editor instead of
    // wrapping inside the cell box (see `editorWidth`).
    input.classList.toggle('nowrap', !this.core.state.wrapCells);
    input.setAttribute('aria-label', t('formulaBar.label'));
    // Editing-help tooltip (preference-controlled): a tooltip for the
    // mouse plus an ARIA description for keyboard/screen-reader users.
    // Attribute-only changes — the value, caret, and any live IME
    // composition are untouched.
    if (getEditHints()) {
      input.dataset.tooltip = t('formulaBar.hint');
      this.core.editorHint.textContent = t('formulaBar.hint');
      input.setAttribute('aria-describedby', 'grid-editor-hint');
    } else {
      delete input.dataset.tooltip;
      input.removeAttribute('aria-describedby');
    }
    this.placeSinkOverCell(cell);
    if (initial !== null && initial !== '') {
      input.value = initial;
    } else if (initial === null) {
      input.value = tab.doc.getValue(row, col);
    }
    // Autocomplete and pointer references, identical to the formula bar. The
    // popup floats (position: fixed) so the narrow cell never clips it.
    const autocomplete = new FormulaAutocomplete(input, document.body, true);
    // Pointer-entered references rewrite the field without an input event, so
    // the highlight refresh hooks the reference writer directly.
    const updateRefs = () =>
      this.core.cells.setFormulaRefs(input.value.startsWith('=') ? extractFormulaRefs(input.value) : []);
    const ref = new FormulaFieldRef(
      input,
      () => autocomplete.hide(),
      () => {
        updateRefs();
        this.editorTextChanged();
      },
    );
    // While editing a formula inline, the grid routes cell clicks into this
    // field as references; restore whatever target was active (the formula
    // bar) when the editor closes.
    const prevRefTarget = this.core.state.formulaRefTarget;
    this.core.state.formulaRefTarget = ref;
    // The dropdown of allowed values for a `list`-kind data-validation rule
    // covering this cell, or null when none applies (including CSV
    // documents, where `validationAt` always returns null).
    const rule = this.core.commands.validationAt(tab, row, col);
    const pickerValues = rule?.rule.kind === 'list' ? rule.rule.values : null;
    const picker = new ValidationPicker(input, document.body);
    // Rich text applies only to a grid worksheet of an RSF file.
    const doc = tab.doc;
    const rich =
      isWorkbook(doc) && doc.activeSheet.kind === 'grid'
        ? new RichCellEditor(
            {
              input,
              container: this.core.canvas,
              cellStyle: () => (isWorkbook(tab.doc) ? tab.doc.getStyle(row, col) : null),
              navigationKey: (event) => this.editorNavigationKey(event),
              focusLeft: () => this.commitEditor(),
              textChanged: () => {
                this.updateEditGrowth();
                this.editorTextChanged();
              },
            },
            initial === null ? runsForText(doc.getStyle(row, col)?.runs, input.value) : null,
            initial !== null,
          )
        : null;
    this.core.editor = {
      row,
      col,
      input,
      autocomplete,
      ref,
      prevRefTarget,
      updateRefs,
      picker,
      pickerValues,
      rich,
      // Merged cells over several rows have room of their own.
      grow: getAutoGrowCells() && isOneRowTall(tab, row, col),
    };
    if (initial !== '') {
      // Editing starts: let the on-screen keyboard up (see `focusSinkSilently`).
      input.removeAttribute('inputmode');
    }
    input.focus({ preventScroll: true });
    if (initial === null) {
      // Never select-all here: that would silently replace the whole cell on
      // the next keystroke. Land the caret at the click position when known,
      // otherwise at the end of the text.
      const pos =
        caretOffset === undefined
          ? input.value.length
          : Math.max(0, Math.min(caretOffset, input.value.length));
      input.setSelectionRange(pos, pos);
    } else if (!this.core.composing && initial !== '') {
      input.setSelectionRange(input.value.length, input.value.length);
    }
    // Offer completions immediately when a formula is being started/edited.
    autocomplete.update();
    updateRefs();
    this.refreshValidationPicker(this.core.editor);
    // A cell that already has formatted parts is edited showing them.
    rich?.begin(input.selectionStart ?? input.value.length);
    // A value that already spans several lines opens at its own height.
    this.updateEditGrowth();
    this.editorTextChanged();
  }

  /**
   * Show or hide the value-picker dropdown for the open editor: shown only
   * when the cell carries a `list`-kind validation rule and the field is not
   * currently a formula (the autocomplete popup owns that case instead) —
   * the two floating popups are mutually exclusive.
   */
  private refreshValidationPicker(editor: NonNullable<GridCore['editor']>): void {
    if (editor.pickerValues && !editor.autocomplete.isOpen) {
      editor.picker.update(editor.pickerValues);
    } else {
      editor.picker.hide();
    }
  }

  /** Handle a keydown on the sink while it is promoted to the cell editor. */
  private sinkKeyDown(event: KeyboardEvent): void {
    const editor = this.core.editor;
    if (!editor) {
      return; // navigating: the container-level onKeyDown handles it
    }
    // While the IME is composing, let it own every key (Enter confirms a
    // candidate, Escape cancels one, arrows move candidates). Never commit,
    // navigate, or run autocomplete on a composition keystroke.
    if (isComposingKey(event, this.core.composing)) {
      return;
    }
    const input = editor.input;
    // Ctrl+B / Ctrl+I / Ctrl+U format the selected part of the text.
    const richKey = richFormatKeyOf(event);
    if (richKey && editor.rich) {
      event.preventDefault();
      event.stopPropagation();
      editor.rich.toggle(richKey);
      return;
    }
    if (isRefToggleKey(event) && editor.ref.toggleReference()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // Alt+Enter inserts a literal newline, Ctrl+; / Ctrl+Shift+; today's
    // date / the current time, at the caret (replacing any selection); none
    // of them commits, navigates, or opens a menu.
    const stamp = dateStampKeyOf(event);
    if ((event.key === 'Enter' && event.altKey) || stamp) {
      event.preventDefault();
      event.stopPropagation();
      const start = input.selectionStart ?? input.value.length;
      const end = input.selectionEnd ?? input.value.length;
      input.setRangeText(stamp ? localDateStamp(stamp) : '\n', start, end, 'end');
      editor.autocomplete.update();
      editor.updateRefs();
      editor.rich?.plainChanged();
      this.editorTextChanged();
      return;
    }
    if (editor.autocomplete.onKeyDown(event)) {
      return;
    }
    if (editor.picker.onKeyDown(event)) {
      return;
    }
    this.editorNavigationKey(event);
  }

  /** Enter / Tab commit (and move), Escape cancels — for either cell editor field. */
  private editorNavigationKey(event: KeyboardEvent): void {
    const tab = this.core.state.activeTab;
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      const enter = event.key === 'Enter';
      // Ctrl+Enter (Cmd+Enter) commits and stays on the cell.
      const stay = enter && (event.ctrlKey || event.metaKey);
      const step = event.shiftKey ? -1 : 1;
      const move = (): void => {
        if (tab && !stay) {
          this.core.navigation.moveSelection(
            tab,
            enter ? step : 0,
            enter ? 0 : step,
            false,
            enter ? 'enter' : 'tab',
          );
        }
      };
      if (tab?.readOnly && this.core.state.warnBlocked) {
        this.askToStartEditing(tab, move);
        return;
      }
      this.commitEditor();
      move();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      // Restore the value the cell had when editing began.
      this.closeEditor(false);
      this.focusGrid();
    }
  }

  /**
   * Enter or Tab in a cell of a protected file (design system D-57): the
   * typed text stays in the editor and the protection banner asks to start
   * editing. Starting (Enter again, or the banner's button) turns
   * protection off and commits what was typed, then moves as the first key
   * would have; Esc discards it and the file stays protected. The text is
   * taken now because turning protection off closes the editor; any other
   * key or press drops the request first (`ProtectionBanner`), so it is
   * still the text the person sees when they start.
   */
  private askToStartEditing(tab: Tab, move: () => void): void {
    const editor = this.core.editor;
    if (!editor) {
      return;
    }
    const runs = editor.rich?.runs();
    const { row, col } = editor;
    const value = editor.input.value;
    const doc = tab.doc;
    this.core.state.warnBlocked?.(tab, 'book', () => {
      if (this.core.state.activeTab !== tab || tab.doc !== doc) {
        return;
      }
      if (this.core.editor) {
        this.closeEditor(false);
      }
      void this.core.commands.commitCellEdit(tab, row, col, value, runs);
      move();
    });
  }

  /** Handle an input event on the sink (both navigating and editing modes). */
  private sinkInput(): void {
    const editor = this.core.editor;
    if (!editor) {
      // Text reached the sink with no cell to edit (no tab/selection). Never
      // keep it — but never clear mid-composition, which would abort the IME.
      if (!this.core.composing) {
        this.core.sink.value = '';
      }
      return;
    }
    editor.ref.clear();
    // Don't recompute/overwrite completions mid-composition (compositionend
    // refreshes them from the committed text).
    if (!this.core.composing) {
      editor.autocomplete.update();
      this.refreshValidationPicker(editor);
      this.updateEditGrowth();
    }
    editor.updateRefs();
    editor.rich?.plainChanged();
    this.editorTextChanged();
  }

  /**
   * Live auto-height. The row being edited grows to the lines its text takes:
   * a typed or pasted line break, or wrapped text while wrapping is on. The
   * count stops at `MAX_WRAP_LINES`, so a row never grows past the cap a
   * wrapped row has, and it shrinks back as lines are removed. Only the row's
   * height changes while editing; the document and its history are written on
   * commit as usual. Nothing is laid out during an IME composition: the next
   * `compositionend` catches up.
   */
  private updateEditGrowth(): void {
    const editor = this.core.editor;
    const tab = this.core.state.activeTab;
    if (!editor || !tab || this.core.composing) {
      return;
    }
    const lines = editor.grow ? this.liveEditLines(tab, editor, editor.input.value) : 1;
    const current = this.core.editGrowth;
    if (lines <= 1 && current === null) {
      return; // single-line, as it has always been
    }
    if (
      current !== null &&
      current.doc === tab.doc &&
      current.row === editor.row &&
      current.lines === lines
    ) {
      return; // the same height as on the last keystroke
    }
    this.core.editGrowth = lines > 1 ? { doc: tab.doc, row: editor.row, lines } : null;
    editor.input.classList.toggle('grown', lines > 1);
    this.core.metrics.heightsVersion += 1;
    this.core.renderer.render(tab);
    if (lines > 1) {
      // Keep the growing cell's bottom edge on screen as it gets taller.
      this.core.navigation.scrollCellIntoView(tab, editor.row, editor.col, false);
    }
  }

  /**
   * Visual lines the editor's text takes, capped at `MAX_WRAP_LINES`. With
   * wrapping on, the text wraps at the cell's width exactly as the committed
   * value would. A formula cell counts its source, which is what the editor
   * shows. With wrapping off, only the text's own line breaks count: a long
   * line is shown clipped, as a non-wrapping cell shows it.
   */
  private liveEditLines(tab: Tab, { row, col }: Selection, value: string): number {
    const measurer = this.core.state.wrapCells ? this.core.wrap.buildWrapMeasurer() : null;
    if (measurer === null) {
      return countExplicitLines(value, MAX_WRAP_LINES);
    }
    const contentWidth = this.core.metrics.cellWidth(tab, row, col) - measurer.chrome;
    return countVisualLines(value, measurer.measure, contentWidth, MAX_WRAP_LINES);
  }

  /** Position the sink exactly over a rendered cell (canvas coordinates). */
  placeSinkOverCell(cell: HTMLElement): void {
    const rect = cell.getBoundingClientRect();
    const origin = this.core.canvas.getBoundingClientRect();
    const s = this.core.sink.style;
    s.left = `${rect.left - origin.left}px`;
    s.top = `${rect.top - origin.top}px`;
    s.width = `${this.editorWidth(rect)}px`;
    s.height = `${rect.height}px`;
    this.core.editor?.rich?.place();
  }

  /**
   * The open editor's width over the cell at `rect`. With Wrap Long Cell Text
   * off, a line too long for the cell widens the editor to the right, a whole
   * column at a time, so the text being typed stays readable instead of
   * wrapping inside a one-line box. It stops at the right edge of the visible
   * grid: past it the line scrolls inside the editor. With wrapping on, the
   * row grows instead (see {@link updateEditGrowth}), and the editor keeps the
   * cell's width. Only the editor widens: the cells under it keep their
   * widths and contents.
   */
  private editorWidth(rect: DOMRect): number {
    const editor = this.core.editor;
    const tab = this.core.state.activeTab;
    if (!editor || !tab || !editor.input.classList.contains('nowrap')) {
      return rect.width;
    }
    const measurer = this.core.wrap.buildWrapMeasurer();
    if (!measurer) {
      return rect.width;
    }
    let longest = 0;
    for (const line of editor.input.value.split('\n')) {
      longest = Math.max(longest, measurer.measure(line));
    }
    // The editor's 2px border on each side, and room for the caret after the last character.
    const needed = longest + measurer.chrome + EDITOR_CARET_ROOM;
    let width = rect.width;
    const last = mergesOf(tab).at(editor.row, editor.col)?.right ?? editor.col;
    for (let col = last + 1; width < needed && col < tab.doc.columnCount; col++) {
      width += this.core.metrics.colWidth(tab, col);
    }
    // Past the last column there is no boundary to stop at.
    width = Math.max(width, needed);
    const grid = this.core.element;
    const visibleRight = grid.getBoundingClientRect().left + grid.clientLeft + grid.clientWidth;
    return Math.max(rect.width, Math.min(width, visibleRight - rect.left));
  }

  /**
   * While navigating, keep the hidden sink parked at the selected cell so the
   * IME candidate window opens next to the cell the composition will edit.
   *
   * Placing it measures the cell, which forces a synchronous layout; done in
   * the middle of a repaint (a sheet switch rebuilds the grid, the formula
   * bar, the status bar…) that layout is thrown away by the writes that
   * follow and done again for the frame. So the measuring waits for the next
   * animation frame, after every write of this repaint, and several requests
   * in one task share it. Starting an edit places the sink itself, so a
   * keystroke before that frame still edits the right cell.
   */
  positionSink(): void {
    if (this.core.editor) {
      return;
    }
    const view = this.core.element.ownerDocument.defaultView;
    if (!view || typeof view.requestAnimationFrame !== 'function') {
      this.placeSinkAtSelection();
      return;
    }
    if (this.sinkFrame !== null) {
      return;
    }
    this.sinkFrame = view.requestAnimationFrame(() => {
      this.sinkFrame = null;
      if (!this.core.editor) {
        this.placeSinkAtSelection();
      }
    });
  }

  private placeSinkAtSelection(): void {
    const tab = this.core.state.activeTab;
    const cell = tab?.selection ? this.core.pointer.cellAt(tab.selection.row, tab.selection.col) : null;
    if (cell) {
      this.placeSinkOverCell(cell);
    } else {
      const s = this.core.sink.style;
      s.left = '0px';
      s.top = '0px';
      s.width = '1px';
      s.height = '1px';
    }
  }

  /** Return the sink to its hidden navigating state (keeps focus untouched). */
  private demoteSink(): void {
    if (this.core.element.ownerDocument.documentElement.dataset.keyboardOpen === undefined) {
      // The editor closed without a keyboard ever opening (e.g. a hardware
      // keyboard): nothing to restore later.
      this.core.keyboard.forgetScroll();
    }
    this.core.sink.classList.remove('cell-editor');
    this.core.sink.classList.remove('grown');
    this.core.sink.classList.remove('nowrap');
    this.core.sink.value = '';
    this.core.sink.setAttribute('aria-label', t('grid.label'));
    delete this.core.sink.dataset.tooltip;
    this.core.sink.removeAttribute('aria-describedby');
    this.positionSink();
  }

  /** Tear down the editor's autocomplete popup and restore the reference target. */
  private disposeEditor(editor: NonNullable<GridCore['editor']>): void {
    editor.autocomplete.dispose();
    editor.picker.dispose();
    editor.rich?.dispose();
    editor.ref.endRef();
    if (this.core.state.formulaRefTarget === editor.ref) {
      this.core.state.formulaRefTarget = editor.prevRefTarget;
    }
    // The inline editor's formula is no longer being edited.
    this.core.cells.setFormulaRefs([]);
    this.clearEditGrowth();
  }

  /**
   * The editor closed (commit or cancel): drop the live growth, so the row
   * shrinks back to the height its committed value gives. The grid is laid out
   * here because nothing else is guaranteed to, e.g. a cancelled edit.
   */
  private clearEditGrowth(): void {
    if (this.core.editGrowth === null) {
      return;
    }
    this.core.editGrowth = null;
    this.core.metrics.heightsVersion += 1;
    const tab = this.core.state.activeTab;
    if (tab) {
      this.core.renderer.render(tab);
    }
  }

  /** Commit the inline editor if open. */
  commitEditor(): void {
    const editor = this.core.editor;
    if (!editor) {
      return;
    }
    this.core.editor = null;
    const tab = this.core.state.activeTab;
    // Read the formatted field first: it writes its text back to the input.
    const runs = editor.rich?.runs();
    const value = editor.input.value;
    this.disposeEditor(editor);
    this.demoteSink();
    if (tab && tab.doc === this.core.lastDoc) {
      void this.core.commands.commitCellEdit(tab, editor.row, editor.col, value, runs);
    }
    // After the commit, which writes the cell before its first await, so the
    // formula bar reads the new value rather than flashing the old one. (A
    // formula typed into a CSV waits for the conversion question first.)
    this.textListener?.(null);
  }

  closeEditor(commit: boolean): void {
    if (commit) {
      this.commitEditor();
      return;
    }
    const editor = this.core.editor;
    if (!editor) {
      return;
    }
    this.core.editor = null;
    this.disposeEditor(editor);
    this.demoteSink();
    this.textListener?.(null);
  }

  /**
   * The phone input bar's Apply (`keep`) or Cancel (design system D-56): end
   * the edit and stay on the cell. Apply on a protected file asks in the
   * protection banner, exactly as Enter does, and keeps the text in the
   * editor: `false` then, so the keyboard stays up for the answer.
   */
  finishEditing(keep: boolean): boolean {
    const tab = this.core.state.activeTab;
    if (!this.core.editor) {
      return true;
    }
    if (!keep) {
      this.closeEditor(false);
      return true;
    }
    if (tab?.readOnly && this.core.state.warnBlocked) {
      this.askToStartEditing(tab, () => undefined);
      return false;
    }
    this.commitEditor();
    return true;
  }

  /**
   * Close the on-screen keyboard: take focus from the field that has it,
   * which commits that field as leaving it always does, and give it back to
   * the grid without a keyboard (`focusSinkSilently`). The sink is marked
   * first: Safari takes a blur and refocus of the same field as no change.
   */
  dismissKeyboard(): void {
    this.core.sink.setAttribute('inputmode', 'none');
    const active = this.core.element.ownerDocument.activeElement;
    if (active instanceof HTMLElement) {
      active.blur();
    }
    this.focusSinkSilently();
  }

  /**
   * Discard any in-progress inline edit without committing it, tearing down
   * the autocomplete popup, the IME sink promotion, the formula-reference
   * capture, and the reference highlights. Called when the active worksheet or
   * document changes so an editor opened on one worksheet can never commit its
   * text into another.
   */
  cancelEditing(): void {
    this.closeEditor(false);
  }

  /** True when the grid (not an editor input) should own copy/paste events. */
  isNavigating(): boolean {
    return (
      this.core.editor === null &&
      (document.activeElement === this.core.element || document.activeElement === this.core.sink)
    );
  }
}
