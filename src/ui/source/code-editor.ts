// SPDX-License-Identifier: MIT
/**
 * The editor of the Markdown, JSON, YAML and text worksheets, made with CodeMirror 6
 * (why: `knowledge/decisions/code-editor-component.md`). CodeMirror draws only
 * the lines near the view, so a log of many megabytes opens and takes typing
 * as a short note does.
 *
 * It lives in a shadow root: CodeMirror writes its own styles, which the
 * page's Content-Security-Policy allows only there. The page sees one element,
 * the host (`field`), as it saw a textarea: it holds the keyboard, and the
 * events of the text inside come from it. The text's look is in
 * `src/styles/code-editor.css`, the host's in `src/styles/source-code.css`.
 */
import { emacsStyleKeymap, history, insertNewline, redo, standardKeymap, undo } from '@codemirror/commands';
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  type Extension,
  type StateEffect,
} from '@codemirror/state';
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type KeyBinding,
  type ViewUpdate,
} from '@codemirror/view';
import {
  indentLines,
  indentStepBefore,
  insertAtSelection,
  newlineForData,
  newlineKeepingIndent,
  outdentLines,
  selectionSpansLines,
  type CaretPosition,
  type TextEdit,
} from '../../core/text-editing';
import type { CommentStyle } from '../../core/source/comments';
import { detectIndentation, indentUnit, type Indentation } from '../../core/source/indentation';
import { lineEndingsOnSave, type TextFileFormat } from '../../core/interchange/text-file';
import type { LineEdit, LinesEdited, TextParts } from '../../app/ports/source-port';
import styles from '../../styles/code-editor.css?inline';
import { isCoarsePointer } from '../../app/phone-layout';
import { getTabWidth, setTabWidth } from '../../app/settings';
import { el } from '../dom';
import type { TextRange } from '../find/marks';
import { codeColors } from './code-colors';
import { dataMarks, setProblem } from './data-marks';
import { foundMarks, setFound } from './found-marks';
import { invisibleMarks } from './invisible-marks';
import { lineEndingGutter, setLineEndings } from './line-ending-gutter';
import { convertParts, partsToConvert } from './convert-text';
import { editLines, reindentLines, toggleCommentLines } from './line-edits';
import { lineReader, setSourceLanguage, type SourceLanguage } from './line-reader';
import type { SourceSurface } from './surface';

export interface CodeEditorOptions {
  /** The host's id. */
  readonly id: string;
  /** Accessible name — there is no visible form label on an editor surface. */
  readonly label: string;
  /**
   * What Tab types, and one indent step, in a text whose own lines do not
   * tell: a tab character for free text, spaces where the format forbids or
   * discourages tabs (YAML's indentation, JSON's pretty-printed style).
   */
  readonly indentation: Indentation;
}

/** The text came from outside the editor (another worksheet, Undo, Replace All): nobody typed it. */
const fromOutside = Annotation.define<boolean>();

/** The indentation chosen for a worksheet's text, for when it is shown again. */
const chosenIndentation = new WeakMap<object, Indentation>();

/** The editors on the page, by their host. */
const editors = new WeakMap<EventTarget, CodeEditor>();

/** The code editor whose host `target` is: the page's focused element, or an event's target. */
export function codeEditorAt(target: EventTarget | null): CodeEditor | null {
  return (target && editors.get(target)) ?? null;
}

/**
 * CodeMirror's keys for moving, selecting and deleting. On a Mac they come with
 * the system's own Ctrl keys (Ctrl+F for a step forward), which are left to
 * the browser: some of them are the app's.
 */
const MOVING_KEYS: readonly KeyBinding[] = standardKeymap.filter(
  ({ key, mac }) => key !== undefined || !emacsStyleKeymap.some((binding) => binding.key === mac),
);

/** The keys of Edit > Lines, as the menu names them (`src/ui/menu-bar/menus.ts`). */
const LINE_KEYS: ReadonlyArray<readonly [key: string, edit: LineEdit]> = [
  ['Alt-ArrowUp', 'moveUp'],
  ['Alt-ArrowDown', 'moveDown'],
  ['Shift-Alt-ArrowDown', 'duplicate'],
  ['Shift-Mod-k', 'delete'],
];

let sheet: CSSStyleSheet | null = null;

/** Puts the editor's look over CodeMirror's own, in its shadow root. */
function adoptStyles(root: ShadowRoot): void {
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
  }
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
}

export class CodeEditor implements SourceSurface {
  readonly field: HTMLElement;
  /** CodeMirror's own view, inside the host. */
  readonly view: EditorView;
  onCaretChange: ((position: CaretPosition) => void) | null = null;
  /** Also called then, with the caret's offset in the text (the JSON and YAML views follow it). */
  onCaretOffset: ((offset: number) => void) | null = null;
  private readonly editing = new Compartment();
  private readonly wrapping = new Compartment();
  private readonly blanks = new Compartment();
  private readonly endings = new Compartment();
  private readonly undoing = new Compartment();
  private readonly tabs = new Compartment();
  private locked = false;
  private wrap = true;
  private invisibles = false;
  /** What the line endings on show were worked out from. */
  private endingsFrom: { readonly doc: EditorState['doc']; readonly file: TextFileFormat } | null = null;
  private language: SourceLanguage | null = null;
  /** The worksheet on show, as the key of what was chosen for it. */
  private worksheet: object | null = null;
  private indented: Indentation;
  /** How a comment is written in this text; null when it has none. Its worksheet's view says. */
  comments: CommentStyle | null = null;
  /** The text as one string, made when it is asked for: joining a long one takes a while. */
  private joined: { readonly doc: EditorState['doc']; readonly text: string } | null = null;
  /** Set by Escape: the next Tab leaves the editor instead of indenting. */
  private tabLeaves = false;
  private height = 0;

  constructor(private readonly options: CodeEditorOptions) {
    this.indented = options.indentation;
    this.field = el('div', { className: 'code-editor', attrs: { id: options.id } });
    editors.set(this.field, this);
    const root = this.field.attachShadow({ mode: 'open' });
    this.view = new EditorView({ state: this.newState(''), root });
    root.append(this.view.dom);
    adoptStyles(root);
    // Whoever takes the keyboard from the element that has it, or gives it back, finds the host.
    this.field.focus = () => this.focus();
    this.field.blur = () => this.view.contentDOM.blur();
    // The on-screen keyboard, a window or a panel takes room from below.
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(([{ contentRect }]) => this.resized(contentRect.height)).observe(this.field);
    }
  }

  private newState(doc: string): EditorState {
    return EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        this.endings.of([]),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        dropCursor(),
        this.tabs.of(EditorState.tabSize.of(getTabWidth())),
        lineReader,
        codeColors,
        dataMarks,
        foundMarks,
        this.undoing.of(history()),
        this.editing.of(this.editable()),
        this.wrapping.of(this.wrapped()),
        this.blanks.of(this.marked()),
        EditorView.contentAttributes.of({
          'aria-label': this.options.label,
          autocapitalize: 'off',
          autocorrect: 'off',
          spellcheck: 'false',
          // A protected text takes the keyboard too: its caret moves, and it is copied.
          tabindex: '0',
        }),
        this.events(),
        keymap.of([
          { key: 'Tab', run: () => this.indent(), shift: () => this.outdent() },
          { key: 'Enter', run: () => this.breakLine(), shift: insertNewline },
          { key: 'Backspace', run: () => this.deleteStep() },
          { key: 'Mod-z', run: undo, shift: redo, preventDefault: true },
          { key: 'Mod-y', run: redo, preventDefault: true },
          // The app's own Ctrl+/ (Keyboard Shortcuts) is left alone where nothing can be a comment.
          { key: 'Mod-/', run: () => this.runCommentKey(), stopPropagation: true },
          ...LINE_KEYS.map(([key, edit]) => ({
            key,
            run: () => this.runLineKey(edit),
            preventDefault: true,
          })),
          ...MOVING_KEYS,
        ]),
        EditorView.updateListener.of((update) => this.updated(update)),
      ],
    });
  }

  private events(): Extension {
    return EditorView.domEventHandlers({
      keydown: ({ key }) => {
        if (key !== 'Tab' && key !== 'Shift') {
          this.tabLeaves = key === 'Escape';
        }
      },
      blur: () => {
        this.tabLeaves = false;
      },
      // The page hears of a change once the text has it (`updated`).
      input: (event) => event.stopPropagation(),
      // The page opens a file dropped here; CodeMirror would put its text in.
      drop: (event) => (event.dataTransfer?.files.length ?? 0) > 0,
      // With nothing selected CodeMirror takes the whole line.
      copy: (_, view) => view.state.selection.main.empty,
      cut: (_, view) => view.state.selection.main.empty,
    });
  }

  /** `readOnly` keeps commands from changing a protected text, `editable` typing and the on-screen keyboard. */
  private editable(): Extension {
    return [EditorState.readOnly.of(this.locked), EditorView.editable.of(!this.locked)];
  }

  private wrapped(): Extension {
    return this.wrap ? EditorView.lineWrapping : [];
  }

  private marked(): Extension {
    return this.invisibles ? invisibleMarks : [];
  }

  /** Tells the page of a change, as a textarea does. */
  private updated(update: ViewUpdate): void {
    if (update.docChanged && !update.transactions.some((step) => step.annotation(fromOutside))) {
      this.field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    if (update.focusChanged && this.view.hasFocus) {
      this.field.classList.remove('is-pointed');
    }
    if (update.docChanged || update.selectionSet || update.focusChanged) {
      this.reportCaret();
    }
  }

  private reportCaret(): void {
    this.onCaretChange?.(this.caret());
    this.onCaretOffset?.(this.caretOffset);
  }

  /** Keeps the line being typed on in sight when the editor gets shorter from below. */
  private resized(height: number): void {
    const before = this.height;
    this.height = height;
    if (height < before && this.view.hasFocus) {
      const { top } = this.view.lineBlockAt(this.caretOffset);
      const from = this.view.scrollDOM.scrollTop;
      if (top >= from && top < from + before) {
        this.view.dispatch({ effects: EditorView.scrollIntoView(this.caretOffset) });
      }
    }
  }

  // ----- Typing -----

  /** Tab types an indent, or indents the lines selected. After Escape it leaves the editor. */
  private indent(): boolean {
    const unit = indentUnit(this.indented);
    return this.tab((lines, start, end) =>
      selectionSpansLines(lines, start, end)
        ? indentLines(lines, start, end, unit)
        : insertAtSelection(start, end, unit),
    );
  }

  private outdent(): boolean {
    const { width } = this.indentation;
    return this.tab((lines, start, end) => outdentLines(lines, start, end, width));
  }

  /** Whether Tab was used here: a protected text, or Escape before it, leaves the key to the browser. */
  private tab(make: (lines: string, start: number, end: number) => TextEdit | null): boolean {
    if (this.locked || this.tabLeaves) {
      this.tabLeaves = false;
      return false;
    }
    this.edit(make);
    return true;
  }

  /** Enter indents a JSON or YAML text by its structure, and keeps the line's indentation in any other. */
  private breakLine(): boolean {
    if (this.locked) {
      return false;
    }
    const { language } = this;
    const newline =
      language === 'json' || language === 'yaml'
        ? this.edit((lines, start, end) =>
            newlineForData(language, lines, start, end, indentUnit(this.indented)),
          )
        : this.edit(newlineKeepingIndent);
    return newline || insertNewline(this.view);
  }

  /** Backspace takes back one indent step; anywhere but behind a line's indentation it is CodeMirror's. */
  private deleteStep(): boolean {
    const { doc, selection } = this.view.state;
    const { from, empty } = selection.main;
    const line = doc.lineAt(from);
    const step = empty ? indentStepBefore(line.text.slice(0, from - line.from), this.indentation.width) : 0;
    if (this.locked || step === 0) {
      return false;
    }
    this.view.dispatch({
      changes: { from: from - step, to: from },
      userEvent: 'delete.backward',
      scrollIntoView: true,
    });
    return true;
  }

  /** Makes a change worked out from the selected lines alone, the text's length aside; false when there is none. */
  private edit(make: (lines: string, start: number, end: number) => TextEdit | null): boolean {
    const { doc, selection } = this.view.state;
    const { from, to } = selection.main;
    const base = doc.lineAt(from).from;
    const edit = make(doc.sliceString(base, doc.lineAt(to).to), from - base, to - base);
    if (edit) {
      this.view.dispatch({
        changes: { from: base + edit.from, to: base + edit.to, insert: edit.insert },
        selection: EditorSelection.range(base + edit.selectionStart, base + edit.selectionEnd),
        userEvent: 'input',
        scrollIntoView: true,
      });
    }
    return edit !== null;
  }

  // ----- Edit > Lines, and Data > Clean Up Values -----

  editLines(edit: LineEdit, markdown: boolean): LinesEdited {
    if (this.locked) {
      return { lines: 0, kept: 0 };
    }
    this.focusUnlessTouch();
    if (edit !== 'toggleComment') {
      return editLines(this.view, edit, markdown);
    }
    if (this.comments) {
      toggleCommentLines(this.view, this.comments);
    }
    return { lines: 0, kept: 0 };
  }

  get indentation(): Indentation {
    return this.indented.tabs ? { tabs: true, width: getTabWidth() } : this.indented;
  }

  changeIndentation(to: Indentation, convert: boolean): number {
    const from = this.indentation;
    const tabWidth = getTabWidth();
    if (this.worksheet) {
      chosenIndentation.set(this.worksheet, to);
    }
    if (to.tabs) {
      setTabWidth(to.width);
    }
    this.indentAs(to);
    if (!convert || this.locked) {
      return 0;
    }
    this.focusUnlessTouch();
    return reindentLines(this.view, from, to, tabWidth);
  }

  private indentAs(indentation: Indentation): void {
    this.indented = indentation;
    this.view.dispatch({ effects: this.tabs.reconfigure(EditorState.tabSize.of(getTabWidth())) });
  }

  partsToConvert(): TextParts {
    return partsToConvert(this.view.state);
  }

  convertParts(convert: (part: string) => string): number {
    if (this.locked) {
      return 0;
    }
    this.focusUnlessTouch();
    return convertParts(this.view, convert);
  }

  /** Gives the text the keyboard; on a touch screen that would bring up the on-screen one. */
  private focusUnlessTouch(): void {
    if (!isCoarsePointer()) {
      this.focus();
    }
  }

  get hasComments(): boolean {
    return this.comments !== null;
  }

  private runCommentKey(): boolean {
    return !this.locked && this.hasComments && this.runLineKey('toggleComment');
  }

  private runLineKey(edit: LineEdit): boolean {
    this.editLines(edit, false);
    return true;
  }

  // ----- The text, for its worksheet -----

  get text(): string {
    const { doc } = this.view.state;
    if (this.joined?.doc !== doc) {
      this.joined = { doc, text: doc.toString() };
    }
    return this.joined.text;
  }

  /** Show the text of `worksheet`, coloured by `language`, from its start. */
  open(text: string, language: SourceLanguage | null, worksheet: object | null = null): void {
    this.language = null;
    this.endingsFrom = null;
    this.worksheet = worksheet;
    this.view.setState(this.newState(text));
    const detected = detectIndentation(this.view.state.doc.iterLines(), getTabWidth());
    // YAML allows no tab here, though a text inside it can have many.
    const usable = language === 'yaml' && detected?.tabs ? null : detected;
    this.indentAs((worksheet && chosenIndentation.get(worksheet)) ?? usable ?? this.options.indentation);
    this.view.scrollDOM.scrollTo?.(0, 0);
    this.setLanguage(language);
    this.reportCaret();
  }

  /**
   * The same worksheet's text changed elsewhere (Undo, Replace All): show it,
   * with the caret and the view where they were. What was typed before can no
   * longer be undone from here, as in a textarea given another text.
   */
  replaceText(text: string): void {
    const { from, to, insert } = difference(this.text, text);
    this.view.dispatch({
      changes: { from, to, insert },
      effects: this.undoing.reconfigure([]),
      annotations: fromOutside.of(true),
    });
    this.view.dispatch({ effects: this.undoing.reconfigure(history()) });
  }

  /** Colour the text by `language` (its file may have got another name). */
  setLanguage(language: SourceLanguage | null): void {
    if (language !== this.language) {
      this.language = language;
      this.view.dispatch({ effects: setSourceLanguage.of(language) });
    }
  }

  get readOnly(): boolean {
    return this.locked;
  }

  set readOnly(locked: boolean) {
    if (locked !== this.locked) {
      this.locked = locked;
      this.view.dispatch({ effects: this.editing.reconfigure(this.editable()) });
    }
  }

  caret(): CaretPosition {
    const { doc, selection } = this.view.state;
    const { head } = selection.main;
    const line = doc.lineAt(head);
    return { line: line.number, col: head - line.from + 1, lines: doc.lines, chars: doc.length };
  }

  /** Where the caret is in the text. */
  get caretOffset(): number {
    return this.view.state.selection.main.head;
  }

  focus(): void {
    this.view.focus();
  }

  /** Give the text the keyboard, with `from` to `to` selected and in view. */
  goTo(from: number, to = from): void {
    this.focus();
    this.view.dispatch({ selection: EditorSelection.range(from, to), effects: this.reveal(from) });
  }

  /** On a touch screen the line is marked instead, so the on-screen keyboard does not cover the text. */
  goToLine(line: number): void {
    const { doc } = this.view.state;
    const { from } = doc.line(Math.max(1, Math.min(line, doc.lines)));
    if (isCoarsePointer() && !this.view.hasFocus) {
      this.pointTo(from);
    } else {
      this.goTo(from);
    }
  }

  /**
   * Show the line holding `offset` as the current one, without the keyboard
   * and so without the on-screen one. Its band goes when the text is next focused.
   */
  pointTo(offset: number): void {
    this.field.classList.add('is-pointed');
    this.view.dispatch({ selection: { anchor: offset }, effects: this.reveal(offset) });
  }

  /** Scrolls so that `offset` shows: a third of the way down when it was out of view. */
  private reveal(offset: number): StateEffect<unknown> | [] {
    const { top, bottom, height } = this.view.scrollDOM.getBoundingClientRect();
    const at = this.view.coordsAtPos(offset);
    return at && at.top >= top && at.bottom <= bottom
      ? []
      : EditorView.scrollIntoView(offset, { y: 'start', yMargin: height / 3 });
  }

  /** Mark the syntax error at `offset`, or none (null). */
  setProblem(offset: number | null): void {
    this.view.dispatch({ effects: setProblem.of(offset) });
  }

  setWrap(wrap: boolean): void {
    if (wrap !== this.wrap) {
      this.wrap = wrap;
      this.view.dispatch({ effects: this.wrapping.reconfigure(this.wrapped()) });
    }
    // The font or the zoom may have changed with it, and so how tall the lines are.
    this.view.requestMeasure();
  }

  /** Mark the characters that cannot be seen (`invisible-marks.ts`), or not. */
  setInvisibles(shown: boolean): void {
    if (shown !== this.invisibles) {
      this.invisibles = shown;
      this.view.dispatch({ effects: this.blanks.reconfigure(this.marked()) });
    }
  }

  /** Show how each line ends in `file`, as a save would write it, or no longer (null). */
  setLineEndings(file: TextFileFormat | null): void {
    const { doc } = this.view.state;
    const before = this.endingsFrom;
    if (!file) {
      if (before) {
        this.endingsFrom = null;
        this.view.dispatch({ effects: this.endings.reconfigure([]) });
      }
      return;
    }
    if (before?.doc === doc && before.file === file) {
      return;
    }
    if (!before) {
      this.view.dispatch({ effects: this.endings.reconfigure(lineEndingGutter) });
    }
    this.endingsFrom = { doc, file };
    const each = lineEndingsOnSave(this.text, file);
    this.view.dispatch({ effects: setLineEndings.of({ each, usual: file.lineEnding }) });
  }

  // ----- Cut, Copy and Paste from the toolbar and the menus -----

  get selectedText(): string {
    const { from, to } = this.view.state.selection.main;
    return this.view.state.sliceDoc(from, to);
  }

  /** Put `text` in place of the selection, as typing does. */
  replaceSelection(text: string): void {
    this.view.dispatch(this.view.state.replaceSelection(this.view.state.toText(text)), {
      userEvent: 'input.paste',
      scrollIntoView: true,
    });
  }

  // ----- Find -----

  get findSelection(): TextRange {
    const { from, to } = this.view.state.selection.main;
    return { start: from, end: to };
  }

  setMatches(ranges: readonly TextRange[], current: number): void {
    this.view.dispatch({ effects: setFound.of({ ranges, current }) });
  }

  revealMatch(start: number, end: number): void {
    const match = EditorSelection.range(start, end);
    this.view.dispatch({ selection: match, effects: EditorView.scrollIntoView(match, { y: 'center' }) });
  }
}

/** The one stretch of `before` to replace, and what with, that makes it `after`. */
function difference(before: string, after: string): { from: number; to: number; insert: string } {
  const shorter = Math.min(before.length, after.length);
  let from = 0;
  while (from < shorter && before.charCodeAt(from) === after.charCodeAt(from)) {
    from += 1;
  }
  let same = 0;
  while (
    same < shorter - from &&
    before.charCodeAt(before.length - 1 - same) === after.charCodeAt(after.length - 1 - same)
  ) {
    same += 1;
  }
  return { from, to: before.length - same, insert: after.slice(from, after.length - same) };
}
