// SPDX-License-Identifier: MIT
import { t } from '../app/i18n';
import type { nameChoices } from '../app/state/names';
import { callAtCaret, functionCompletions, signatureParameter } from '../core/formula';
import { toggleReferenceAt } from '../core/formula/ref-toggle';
import { el } from './dom';
import { functionDescription } from './function-description';
import { onViewportResize, positionPopup } from './popup';
import { YearChoice, type YearField } from './year-choice';

/** A text field that can hold a formula: the formula bar or an inline cell editor. */
export type FormulaField = HTMLInputElement | HTMLTextAreaElement;

/** F4 with no modifiers: the reference toggle key while typing a formula. */
export function isRefToggleKey(event: KeyboardEvent): boolean {
  return event.key === 'F4' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
}

/** What a field's open suggestion list does with the keys it takes (see {@link handleListboxKey}). */
interface ListboxKeyActions {
  /** Move the highlight by `delta` (1 down, -1 up). */
  move: (delta: number) => void;
  /** Take the highlighted entry. */
  accept: () => void;
  /** Close the list without cancelling the edit. */
  dismiss: () => void;
}

/**
 * The keys an open suggestion list (`FormulaAutocomplete`, `ValidationPicker`)
 * takes from its field: Up/Down move the highlight, Enter or Tab accept,
 * Escape dismisses without cancelling the edit. Returns true when the key was
 * consumed and the host must not act on it.
 */
export function handleListboxKey(event: KeyboardEvent, actions: ListboxKeyActions): boolean {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    actions.move(1);
    return true;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    actions.move(-1);
    return true;
  }
  if (event.key === 'Tab' || (event.key === 'Enter' && !event.altKey && !event.shiftKey)) {
    event.preventDefault();
    event.stopPropagation();
    actions.accept();
    return true;
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    actions.dismiss();
    return true;
  }
  return false;
}

/** One line of the suggestions. */
interface Completion {
  title: string;
  /** What it does, or what it stands for. */
  note: string;
  /** What takes the place of the word. */
  text: string;
}

let popupSeq = 0;

/**
 * Reusable formula autocomplete popup for any formula text field (the formula
 * bar's textarea and the inline cell <input> both use it, so the two editing
 * surfaces behave identically). It owns only the accessible listbox popup and
 * the ARIA wiring on the field; the host keeps ownership of commit/cancel and
 * calls {@link onKeyDown} first so the popup can consume navigation keys.
 *
 * While the caret is in a call's arguments and no name is being completed,
 * the same place shows the call's signature with the argument being typed in
 * bold, and its description (`callAtCaret`, `signatureParameter`).
 *
 * Parsing is entirely string-based (`functionCompletions`) — no `eval`,
 * `new Function`, or dynamic code execution is ever used.
 */
export class FormulaAutocomplete {
  readonly popup: HTMLElement;
  /** The signature of the call being typed, with the current argument in bold. */
  readonly hint: HTMLElement;
  /** `NAME:argIndex` of the hint on show, so a keystroke in the same argument does not rebuild (or re-announce) it. */
  private hintKey = '';
  private matches: Completion[] = [];
  private active = 0;
  /** The [start, end) range of the identifier word being completed. */
  private wordSpan: [number, number] | null = null;
  private readonly years: YearChoice | null;
  private readonly idBase: string;
  private readonly offListeners: Array<() => void> = [];

  /**
   * @param field    The formula text field to complete.
   * @param parent   Element the popup is appended to.
   * @param floating When true the popup is positioned `fixed` at the field's
   *                 on-screen rect (used for the inline cell editor, whose
   *                 cell would otherwise clip an in-flow popup). When false the
   *                 popup uses its stylesheet's in-flow absolute placement.
   */
  constructor(
    private readonly field: FormulaField,
    parent: HTMLElement,
    private readonly floating = false,
    /** What the field knows of dates without a year, where cells take them. */
    dates?: YearField,
    /** The defined names that complete a word, where the workbook has any. */
    private readonly names?: (word: string) => ReturnType<typeof nameChoices>,
  ) {
    this.years = dates ? new YearChoice(field, dates) : null;
    this.idBase = `ac-${popupSeq++}`;
    this.popup = el('ul', {
      className: 'floating-list formula-autocomplete',
      attrs: { role: 'listbox', id: this.idBase, hidden: 'hidden' },
    });
    // A polite live region: a screen reader hears the argument when it changes.
    this.hint = el('div', {
      className: 'floating-list formula-arg-hint',
      attrs: { role: 'status', hidden: 'hidden' },
    });
    if (floating) {
      this.popup.classList.add('floating');
      this.hint.classList.add('floating');
      // The popup is `position: fixed`, so it must be re-clamped into the
      // viewport whenever the field it floats over could have moved.
      const reposition = (): void => this.reposition();
      window.addEventListener('resize', reposition);
      // Coalesced across every subscriber onto one shared rAF tick — see
      // `onViewportResize` — rather than this popup doing its own
      // independent measure/write on every `visualViewport` resize event.
      const offViewportResize = onViewportResize(reposition);
      // One scroll event fires per scrolling element, so a single frame can
      // carry several. Re-clamp once per frame, before the frame is painted.
      let frame = 0;
      const repositionOnScroll = (): void => {
        if (frame === 0) {
          frame = requestAnimationFrame(() => {
            frame = 0;
            reposition();
          });
        }
      };
      document.addEventListener('scroll', repositionOnScroll, true);
      this.offListeners.push(() => {
        window.removeEventListener('resize', reposition);
        offViewportResize();
        document.removeEventListener('scroll', repositionOnScroll, true);
        if (frame !== 0) {
          cancelAnimationFrame(frame);
          frame = 0;
        }
      });
    }
    parent.append(this.popup, this.hint);
    // The caret moving along the text changes the argument it is in.
    const caretKeys = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End']);
    const onKeyUp = (event: Event): void => {
      if (caretKeys.has((event as KeyboardEvent).key) && !this.isOpen) {
        this.updateHint();
      }
    };
    field.addEventListener('keyup', onKeyUp);
    this.offListeners.push(() => field.removeEventListener('keyup', onKeyUp));
    field.setAttribute('role', 'combobox');
    field.setAttribute('aria-autocomplete', 'list');
    field.setAttribute('aria-expanded', 'false');
    field.setAttribute('aria-controls', this.idBase);
  }

  /** The year chosen for the date in the field, also right after the edit has ended. */
  get year(): number | undefined {
    return this.years?.chosen;
  }

  get isOpen(): boolean {
    return this.matches.length > 0 && !this.popup.hidden;
  }

  /** Recompute completions from the current value and caret. Call on input/click. */
  update(): void {
    const value = this.field.value;
    const caret = this.field.selectionStart ?? value.length;
    const { word, matches } = this.completions(value, caret);
    if (matches.length === 0) {
      this.hideList();
      this.updateHint();
      this.years?.update();
      return;
    }
    this.years?.hide();
    this.hideHint();
    this.wordSpan = [caret - word.length, caret];
    this.matches = matches;
    this.active = 0;
    this.render();
  }

  /** The names of the workbook, then the functions; a function that is typed in full is first. */
  private completions(text: string, caret: number): { word: string; matches: Completion[] } {
    const { word, matches } = functionCompletions(text, caret);
    const functions = matches.map((info) => ({
      title: info.signature,
      note: functionDescription(info),
      text: `${info.name}(`,
    }));
    const isFunction = matches[0]?.name === word.toUpperCase();
    const { isName, names } = this.names?.(word) ?? { isName: false, names: [] };
    if (isName && !isFunction) {
      return { word, matches: [] }; // Enter ends the edit
    }
    const own = names.map(({ name, meaning }) => ({ title: name, note: meaning, text: name }));
    return {
      word,
      matches: isFunction ? [functions[0], ...own, ...functions.slice(1)] : [...own, ...functions],
    };
  }

  /** Show the signature of the call the caret is in, or hide it outside any call. */
  private updateHint(): void {
    const value = this.field.value;
    const call = callAtCaret(value, this.field.selectionStart ?? value.length);
    if (!call) {
      this.hideHint();
      return;
    }
    const key = `${call.info.name}:${call.argIndex}`;
    if (key !== this.hintKey || this.hint.hidden) {
      this.hintKey = key;
      const { signature } = call.info;
      const at = signatureParameter(signature, call.argIndex);
      const parts = at
        ? [
            signature.slice(0, at.start),
            el('b', { className: 'ac-arg', text: signature.slice(at.start, at.end) }),
            signature.slice(at.end),
          ]
        : [signature];
      this.hint.replaceChildren(
        el('span', { className: 'ac-sig' }, parts),
        el('span', { className: 'ac-desc', text: functionDescription(call.info) }),
      );
      this.hint.hidden = false;
    }
    this.reposition();
  }

  private hideHint(): void {
    this.hint.hidden = true;
    this.hint.replaceChildren();
    this.hintKey = '';
  }

  /**
   * Handle a keydown while the popup is open. Returns true when the key was
   * consumed and the host must not act on it. Up/Down move the highlight,
   * Enter or Tab accept, Escape dismisses without cancelling the edit.
   */
  onKeyDown(event: KeyboardEvent): boolean {
    return (
      this.years?.onKeyDown(event) ||
      (this.isOpen &&
        handleListboxKey(event, {
          move: (delta) => this.move(delta),
          accept: () => this.accept(this.active),
          dismiss: () => this.hide(),
        }))
    );
  }

  /** Hide everything, and forget the year that was chosen: the next edit starts with this one. */
  reset(): void {
    this.hide();
    this.years?.forget();
  }

  /** Hide the completions, the signature and the years. */
  hide(): void {
    this.hideList();
    this.hideHint();
    this.years?.hide();
  }

  private hideList(): void {
    this.popup.hidden = true;
    this.popup.replaceChildren();
    this.matches = [];
    this.wordSpan = null;
    this.active = 0;
    this.field.setAttribute('aria-expanded', 'false');
    this.field.removeAttribute('aria-activedescendant');
  }

  /** Remove the popup and the field's combobox wiring (for a transient host
   *  such as the cell editor, whose field is reused between edits). */
  dispose(): void {
    this.hide();
    this.years?.dispose();
    this.popup.remove();
    this.hint.remove();
    this.field.removeAttribute('role');
    this.field.removeAttribute('aria-autocomplete');
    this.field.removeAttribute('aria-expanded');
    this.field.removeAttribute('aria-controls');
    for (const off of this.offListeners) {
      off();
    }
    this.offListeners.length = 0;
  }

  private render(): void {
    this.popup.replaceChildren();
    this.matches.forEach(({ title, note }, i) => {
      const item = el('li', {
        className: i === this.active ? 'item ac-item is-active' : 'item ac-item',
        attrs: {
          role: 'option',
          id: `${this.idBase}-opt-${i}`,
          'aria-selected': i === this.active ? 'true' : 'false',
        },
      });
      item.append(
        el('span', { className: 'ac-sig', text: title }),
        el('span', { className: 'ac-desc', text: note }),
      );
      // mousedown (not click) so the field does not blur before insertion.
      item.addEventListener('mousedown', (event) => {
        event.preventDefault();
        this.accept(i);
      });
      this.popup.append(item);
    });
    this.popup.hidden = false;
    // Measuring must happen after the popup is unhidden and mounted.
    this.reposition();
    this.popup.setAttribute('aria-label', t('formulaBar.autocompleteLabel'));
    this.field.setAttribute('aria-expanded', 'true');
    this.field.setAttribute('aria-activedescendant', `${this.idBase}-opt-${this.active}`);
  }

  /**
   * Re-clamp the floating popup into the viewport, anchored below the field's
   * current rect. Shared with `render()` and the resize/scroll listeners
   * above, so the popup never drifts off-screen. A no-op for the in-flow
   * (non-floating) popup, whose stylesheet placement needs no JS clamping.
   */
  private reposition(): void {
    this.years?.place();
    if (!this.floating) {
      return;
    }
    for (const node of [this.popup, this.hint]) {
      if (!node.hidden) {
        positionPopup(node, { kind: 'below', rect: this.field.getBoundingClientRect() });
      }
    }
  }

  private move(delta: number): void {
    const n = this.matches.length;
    this.active = (this.active + delta + n) % n;
    this.render();
  }

  private accept(index: number): void {
    const match = this.matches[index];
    if (!match || !this.wordSpan) {
      return;
    }
    const [start, end] = this.wordSpan;
    this.field.setRangeText(match.text, start, end, 'end');
    this.hide();
    this.field.focus();
    // The caret is now in the first argument.
    this.updateHint();
  }
}

/**
 * Pointer-entered cell/range references for a formula text field. While a
 * formula is being edited, clicking or dragging cells in the grid inserts a
 * reference at the caret (rewriting one span during a drag) instead of moving
 * the selection. Shared by the formula bar and the inline cell editor so both
 * accept mouse-driven references identically.
 */
export class FormulaFieldRef {
  private span: [number, number] | null = null;

  constructor(
    private readonly field: FormulaField,
    private readonly onBegin?: () => void,
    /**
     * Called after a pointer-entered reference rewrites the field —
     * `setRangeText` fires no input event, so hosts that track the value
     * (e.g. live reference highlighting) hook this instead.
     */
    private readonly onChange?: () => void,
  ) {}

  isCapturing(): boolean {
    return document.activeElement === this.field && this.field.value.startsWith('=');
  }

  beginRef(): void {
    const caret = this.field.selectionStart ?? this.field.value.length;
    this.span = [caret, caret];
    this.onBegin?.();
  }

  setRef(text: string): void {
    if (!this.span) {
      this.beginRef();
    }
    const [start, end] = this.span as [number, number];
    this.field.setRangeText(text, start, end, 'end');
    this.span = [start, start + text.length];
    this.onChange?.();
  }

  endRef(): void {
    this.span = null;
  }

  /**
   * F4 while typing a formula: cycle the `$` markers of the reference at the
   * caret (`A1` → `$A$1` → `A$1` → `$A1`). Returns false when the field is
   * not a formula or no reference touches the caret, so the key is left alone.
   */
  toggleReference(): boolean {
    const caret = this.field.selectionEnd ?? this.field.value.length;
    const result = toggleReferenceAt(this.field.value, caret);
    if (!result) {
      return false;
    }
    this.field.value = result.text;
    this.field.setSelectionRange(result.end, result.end);
    // Hosts refresh highlights, completions, and the live preview from their
    // input listener, exactly as for typed text.
    this.field.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  /** Typing invalidates any pending pointer-entered reference. */
  clear(): void {
    this.span = null;
  }
}
