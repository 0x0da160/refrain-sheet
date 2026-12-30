// SPDX-License-Identifier: MIT
import type { DataLanguage } from '../../core/source/data-syntax';
import {
  caretPosition,
  indentLines,
  insertAtSelection,
  newlineForData,
  newlineKeepingIndent,
  outdentLines,
  selectionSpansLines,
  type CaretPosition,
  type TextEdit,
} from '../../core/text-editing';
import { el } from '../dom';
import { markedText, type TextRange } from '../find/marks';
import type { FindSurface } from '../find/occurrences';
import { SourceCodeLayer, type SourceLanguage } from './code-layer';

/**
 * Past this many matches only the current one is painted: an overlay with
 * every mark would cost as much as the text it sits behind.
 */
const MAX_PAINTED_MATCHES = 2000;

/**
 * Past this many characters a code editor drops its drawn layer (colours and
 * line numbers) and shows the textarea's own text, scrolling by itself: a
 * line element each for a text this long would cost more than it helps.
 */
const MAX_CODE_LAYER = 1024 * 1024;

export interface SourceEditorOptions {
  /** The textarea's id (kept stable for tests and `for=` references). */
  readonly id: string;
  /** Extra class names for the textarea, e.g. the owning view's own hook. */
  readonly className: string;
  /** Accessible name — there is no visible form label on an editor surface. */
  readonly label: string;
  /**
   * What Tab inserts and one indent step is: a tab character for free text
   * (plain text, Markdown), spaces where the format forbids or discourages
   * tabs (YAML indentation, JSON's pretty-printed style).
   */
  readonly indentUnit: string;
  /**
   * Set for a code editor: its text is drawn with line numbers and colours by
   * a layer under the textarea (`SourceCodeLayer`). JSON and YAML are given
   * here, and Enter indents by their structure (`newlineForData`); null is a
   * text whose language `setValue` tells. Unset for Markdown.
   */
  readonly language?: DataLanguage | null;
}

/**
 * The editing surface shared by the Markdown, JSON, YAML and plain-text
 * worksheets. It is a document editor, not a cell: Tab types an indent (or
 * indents the selected lines; Shift+Tab outdents), Enter keeps the current
 * line's indentation, and the caret's line and column are reported for the
 * status bar. Escape followed by Tab still moves focus out, so keyboard
 * users are never trapped.
 *
 * Edits are applied through the browser's own text insertion so the
 * textarea's native undo (Ctrl+Z while typing) and `input` events keep
 * working exactly as for typed text; where that is unavailable the text is
 * spliced directly and an `input` event dispatched instead.
 */
export class SourceEditor implements FindSurface {
  readonly textarea: HTMLTextAreaElement;
  /**
   * The find highlights behind the text (see `setMatches`). A sibling of the
   * textarea in a positioned pane, placed under it, and hidden until painted.
   */
  readonly marks: HTMLElement = el('div', {
    className: 'source-editor-marks',
    attrs: { 'aria-hidden': 'true' },
  });
  /**
   * A code editor's scrolling box (see `language`): the textarea, the drawn
   * layer and the find highlights, stacked in one box that scrolls them
   * together. Put it in the view's pane in place of `marks` and `textarea`.
   * Null for an editor without a language.
   */
  readonly element: HTMLElement | null = null;
  /** A code editor's drawn layer (see `language`). */
  readonly code: SourceCodeLayer | null = null;
  /** What `element` holds: the box the layer, highlights and textarea share. */
  private readonly stack: HTMLElement | null = null;
  /** Called whenever the caret or the text may have changed. */
  onCaretChange: ((position: CaretPosition) => void) | null = null;
  /** Also called then, with the caret's offset in the text (the JSON and YAML views follow it). */
  onCaretOffset: ((offset: number) => void) | null = null;
  /** Set by Escape: the next Tab leaves the editor instead of indenting. */
  private tabLeaves = false;

  constructor(private readonly options: SourceEditorOptions) {
    this.textarea = el('textarea', {
      className: `source-editor markdown-editor-source ${options.className}`,
      attrs: {
        id: options.id,
        spellcheck: 'false',
        autocomplete: 'off',
        autocapitalize: 'off',
        'aria-label': options.label,
      },
    }) as HTMLTextAreaElement;
    this.marks.hidden = true;
    if (options.language !== undefined) {
      this.code = new SourceCodeLayer(options.language);
      this.textarea.classList.add('source-code-input');
      this.stack = el('div', { className: 'source-code-stack' }, [
        this.marks,
        this.code.element,
        this.textarea,
      ]);
      this.element = el('div', { className: 'source-code-scroller' }, [this.stack]);
      // Drawn before the browser paints the typed character, so the text never blinks out.
      this.textarea.addEventListener('input', () => this.drawCode());
      // While the IME composes, the textarea shows its own text, so the
      // composition and its underline stay visible; the colours come back after.
      this.textarea.addEventListener('compositionstart', () => this.stack?.classList.add('is-composing'));
      this.textarea.addEventListener('compositionend', () => this.stack?.classList.remove('is-composing'));
      this.drawCode();
    }
    this.textarea.addEventListener('keydown', (event) => this.onKeyDown(event));
    this.textarea.addEventListener('blur', () => {
      this.tabLeaves = false;
    });
    this.textarea.addEventListener('focus', () => this.stack?.classList.remove('is-pointed'));
    this.textarea.addEventListener('scroll', () => this.followScroll());
    // Typing moves the text under the marks, so they go until the find paints them again.
    this.textarea.addEventListener('input', () => this.clearMarks());
    const report = (): void => this.reportCaret();
    for (const type of ['input', 'select', 'keyup', 'pointerup', 'focus', 'selectionchange']) {
      this.textarea.addEventListener(type, report);
    }
    // A resized textarea (its handle, a window or pane resize) moves its box.
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => this.syncMarks()).observe(this.textarea);
    }
  }

  /** The caret's current line/column and the text's size. */
  caret(): CaretPosition {
    return caretPosition(this.textarea.value, this.textarea.selectionStart);
  }

  /** Colour the text shown by `language` (its file got another name). */
  setLanguage(language: SourceLanguage): void {
    if (this.code?.setLanguage(language)) {
      this.drawCode();
    }
  }

  /**
   * Replace the whole text (loading another worksheet), resetting the caret to
   * the start. `language` colours it, when it may be another than before.
   */
  setValue(value: string, language?: SourceLanguage): void {
    this.clearMarks();
    if (language !== undefined) {
      this.code?.setLanguage(language);
    }
    this.textarea.value = value;
    this.textarea.setSelectionRange(0, 0);
    this.drawCode();
    this.reportCaret();
  }

  /** The text was replaced without an `input` event (Format): draw it again. */
  textReplaced(): void {
    this.drawCode();
    this.reportCaret();
  }

  /** Whether the drawn layer is showing (a code editor, and the text is not too long for it). */
  private get layered(): boolean {
    return this.code !== null && this.stack !== null && !this.stack.classList.contains('is-plain');
  }

  /** Draw a code editor's layer for the textarea's text (only the changed lines). */
  private drawCode(): void {
    if (!this.code || !this.stack) {
      return;
    }
    const text = this.textarea.value;
    const plain = text.length > MAX_CODE_LAYER;
    this.stack.classList.toggle('is-plain', plain);
    this.code.update(plain ? '' : text);
    this.element?.style.setProperty('--code-digits', String(Math.max(2, String(this.code.lineCount).length)));
    this.code.setCaret(this.textarea.selectionStart);
    if (plain) {
      return;
    }
    // The textarea is as tall as its text, so it never scrolls itself; the box around it does.
    this.textarea.scrollTop = 0;
    this.textarea.scrollLeft = 0;
  }

  /** Mark the syntax error at `offset` in the drawn text, or none (null). */
  setProblem(offset: number | null): void {
    this.code?.setProblem(offset);
  }

  /** The box that scrolls the text: the code editor's own, or the textarea. */
  private get scroller(): HTMLElement {
    return this.layered && this.element ? this.element : this.textarea;
  }

  /**
   * Show the line holding `offset` as the current one, without the keyboard
   * focus and so without the on-screen keyboard; the mark goes when the text
   * is next focused.
   */
  pointTo(offset: number): void {
    this.code?.setCaret(offset);
    this.stack?.classList.add('is-pointed');
    this.revealOffset(offset);
  }

  /**
   * Scroll so the line holding `offset` shows, a third of the way down when
   * it was out of view. The keyboard focus is not moved.
   */
  revealOffset(offset: number): void {
    const box = this.scroller;
    const { top, height } = this.lineBox(offset);
    if (top < box.scrollTop || top + height > box.scrollTop + box.clientHeight) {
      box.scrollTop = Math.max(0, top - box.clientHeight / 3);
    }
  }

  /** Keep the line being typed on in sight after the box got shorter from below. */
  keepCaretInView(): void {
    const box = this.scroller;
    const { top, height } = this.lineBox(this.textarea.selectionStart);
    if (top < box.scrollTop + box.clientHeight) {
      box.scrollTop = Math.max(box.scrollTop, top + height - box.clientHeight);
    }
  }

  /** Where the line holding `offset` is in the scrolled text. */
  private lineBox(offset: number): { top: number; height: number } {
    const line = this.layered && this.code ? this.code.lineElement(this.code.lineOf(offset)) : undefined;
    if (line) {
      return { top: this.code!.lineTop(this.code!.lineOf(offset)), height: line.offsetHeight };
    }
    // The textarea scrolls by itself: estimate from the line number.
    const height = Number.parseFloat(getComputedStyle(this.textarea).lineHeight) || 20;
    return { top: (caretPosition(this.textarea.value, offset).line - 1) * height, height };
  }

  /**
   * Paint find matches behind the text: `ranges` are offsets into the text, and
   * `current` is the index of the match being shown (-1 for none). An empty list
   * hides the overlay. While matches show, the textarea's background is left to
   * the overlay, which copies it, so the text reads as it does without them.
   */
  setMatches(ranges: readonly TextRange[], current: number): void {
    const capped = ranges.length > MAX_PAINTED_MATCHES;
    const shown = capped ? (current >= 0 ? [ranges[current]] : []) : ranges;
    const emphasized = capped ? 0 : current;
    if (shown.length === 0) {
      this.clearMarks();
      return;
    }
    const ta = this.textarea;
    // Read the background before the class that gives it up is applied.
    ta.classList.remove('find-matches');
    const background = getComputedStyle(ta).backgroundColor;
    ta.classList.add('find-matches');
    this.marks.hidden = false;
    this.marks.style.backgroundColor = background;
    this.marks.replaceChildren(...markedText(ta.value, shown, (index) => index === emphasized));
    this.syncMarks();
  }

  /** Drop the overlay and give the textarea its own background back. */
  private clearMarks(): void {
    this.textarea.classList.remove('find-matches');
    this.marks.hidden = true;
    this.marks.replaceChildren();
  }

  /** The selection, which a search goes on from. */
  get findSelection(): TextRange {
    return { start: this.textarea.selectionStart, end: this.textarea.selectionEnd };
  }

  /**
   * Select a match and scroll it into view. The keyboard focus stays where it
   * is: a Next from the find panel never moves it into the text.
   */
  revealMatch(start: number, end: number): void {
    const ta = this.textarea;
    ta.setSelectionRange(start, end);
    const current = this.marks.querySelector<HTMLElement>('.find-hit-current');
    if (current && !this.marks.hidden) {
      // The overlay lays out the text exactly as the textarea does, so the
      // current mark's offset is its line's place in the scrollable text.
      const box = this.scroller;
      box.scrollTop = Math.max(0, current.offsetTop - box.clientHeight / 2);
    } else if (this.layered) {
      this.revealOffset(start);
    }
    this.followScroll();
  }

  /** Keep the overlay's box, type and scroll position over the textarea's. */
  private syncMarks(): void {
    if (this.marks.hidden) {
      return;
    }
    const ta = this.textarea;
    const style = getComputedStyle(ta);
    const borderX = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    // A vertical scrollbar takes width from the textarea's text but not from
    // the overlay's, so the overlay reserves it to wrap each line alike.
    const scrollbar = Math.max(0, ta.offsetWidth - ta.clientWidth - borderX);
    const box = this.marks.style;
    box.boxSizing = 'border-box';
    box.left = `${ta.offsetLeft}px`;
    box.top = `${ta.offsetTop}px`;
    box.width = `${ta.offsetWidth}px`;
    box.height = `${ta.offsetHeight}px`;
    box.borderStyle = 'solid';
    box.borderColor = 'transparent';
    box.borderWidth = `${style.borderTopWidth} ${style.borderRightWidth} ${style.borderBottomWidth} ${style.borderLeftWidth}`;
    box.paddingTop = style.paddingTop;
    box.paddingBottom = style.paddingBottom;
    box.paddingLeft = style.paddingLeft;
    box.paddingRight = `calc(${style.paddingRight} + ${scrollbar}px)`;
    box.fontFamily = style.fontFamily;
    box.fontSize = style.fontSize;
    box.fontWeight = style.fontWeight;
    box.fontStyle = style.fontStyle;
    box.lineHeight = style.lineHeight;
    box.letterSpacing = style.letterSpacing;
    box.wordSpacing = style.wordSpacing;
    box.tabSize = style.tabSize;
    box.textIndent = style.textIndent;
    box.whiteSpace = style.whiteSpace;
    box.overflowWrap = style.overflowWrap;
    box.wordBreak = style.wordBreak;
    this.followScroll();
  }

  private followScroll(): void {
    if (this.layered && (this.textarea.scrollTop !== 0 || this.textarea.scrollLeft !== 0)) {
      // A code editor's textarea is as tall and wide as its text; whatever
      // scrolled it (a caret reveal before the layer grew) is undone.
      this.textarea.scrollTop = 0;
      this.textarea.scrollLeft = 0;
    }
    this.marks.scrollTop = this.textarea.scrollTop;
    this.marks.scrollLeft = this.textarea.scrollLeft;
  }

  private reportCaret(): void {
    if (this.code) {
      if (this.layered && this.code.shownText !== this.textarea.value) {
        this.drawCode(); // changed by a path that sent no input event
      }
      this.code.setCaret(this.textarea.selectionStart);
    }
    this.onCaretChange?.(this.caret());
    this.onCaretOffset?.(this.textarea.selectionStart);
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229) {
      return; // IME conversion owns the key
    }
    if (event.key === 'Escape') {
      this.tabLeaves = true;
      return;
    }
    const leave = this.tabLeaves;
    this.tabLeaves = false;
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if ((event.key === 'PageDown' || event.key === 'PageUp') && this.layered) {
      event.preventDefault();
      this.page(event.key === 'PageDown' ? 1 : -1, event.shiftKey);
      return;
    }
    if (this.textarea.readOnly) {
      return;
    }
    const ta = this.textarea;
    const { value, selectionStart: start, selectionEnd: end } = ta;
    let edit: TextEdit | null = null;
    if (event.key === 'Tab') {
      if (leave) {
        return; // Escape, then Tab: let focus move on
      }
      event.preventDefault();
      const unit = this.options.indentUnit;
      if (event.shiftKey) {
        edit = outdentLines(value, start, end, unit);
      } else {
        edit = selectionSpansLines(value, start, end)
          ? indentLines(value, start, end, unit)
          : insertAtSelection(start, end, unit);
      }
    } else if (event.key === 'Enter' && !event.shiftKey) {
      const { language } = this.options;
      edit = language
        ? newlineForData(language, value, start, end, this.options.indentUnit)
        : newlineKeepingIndent(value, start, end);
      if (edit) {
        event.preventDefault();
      }
    }
    if (edit) {
      this.apply(edit);
    }
  }

  /**
   * Page Up / Page Down in a code editor. The textarea is as tall as its
   * text, so the browser's own paging would jump to the text's start or end;
   * this moves the caret and the view by the box's height instead, keeping
   * the caret's column (and extending the selection with Shift).
   */
  private page(direction: 1 | -1, extend: boolean): void {
    const code = this.code;
    const box = this.element;
    if (!code || !box) {
      return;
    }
    const ta = this.textarea;
    const focus = ta.selectionDirection === 'backward' ? ta.selectionStart : ta.selectionEnd;
    const anchor = ta.selectionDirection === 'backward' ? ta.selectionEnd : ta.selectionStart;
    const line = code.lineOf(focus);
    const column = focus - code.lineStart(line);
    const step = Math.max(1, box.clientHeight - 2 * (code.lineElement(line)?.offsetHeight ?? 20));
    const y = code.lineTop(line) + direction * step;
    const target = code.lineAtY(Math.max(0, y));
    const lineEnd = target + 1 < code.lineCount ? code.lineStart(target + 1) - 1 : ta.value.length;
    const caret = Math.min(code.lineStart(target) + column, lineEnd);
    if (extend) {
      ta.setSelectionRange(
        Math.min(anchor, caret),
        Math.max(anchor, caret),
        caret < anchor ? 'backward' : 'forward',
      );
    } else {
      ta.setSelectionRange(caret, caret);
    }
    box.scrollTop += direction * step;
    this.reportCaret();
  }

  private apply(edit: TextEdit): void {
    const ta = this.textarea;
    ta.setSelectionRange(edit.from, edit.to);
    // `insertText` keeps the edit on the textarea's native undo stack and
    // fires `input`; it is deprecated but has no replacement for that, so
    // a direct splice (no native undo) is the fallback.
    const inserted =
      typeof document.execCommand === 'function' && document.execCommand('insertText', false, edit.insert);
    if (!inserted) {
      ta.setRangeText(edit.insert, edit.from, edit.to, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    ta.setSelectionRange(edit.selectionStart, edit.selectionEnd);
    this.reportCaret();
  }
}
