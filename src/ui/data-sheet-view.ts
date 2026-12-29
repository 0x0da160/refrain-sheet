// SPDX-License-Identifier: MIT
import type { AppState } from '../app/state';
import type { Commands } from '../app/commands';
import type { SourceSheetPort } from '../app/ports/source-port';
import { t } from '../app/i18n';
import { isCoarsePointer, isPhonePortrait } from '../app/phone-layout';
import { pathAt } from '../core/source/data-tree';
import type { SourceProblem } from '../core/source/validation';
import { setDockedPanelShown } from './dialogs/side-panel';
import { el } from './dom';
import { DataPathBar } from './data-path-bar';
import { SourceEditor } from './source/editor';
import { SourceProblemBar } from './source/problem-bar';
import { CoalescedRenderer, isLargePreviewSource } from './editor-preview-perf';
import { DataTreeView, type DataTreeRoot, type DataTreeTarget } from './data-tree-view';
import { buildPreviewPanel, SourceSheetSync } from './source/sheet';

/** What a data format's sheet reads, checks and prints its text with (see `JsonSheetView`, `YamlSheetView`). */
export interface DataSheetFormat {
  kind: 'json' | 'yaml';
  /** The editor's id and class (`<kind>-sheet-source`), and the view's class (`<kind>-sheet-view`). */
  name: string;
  /** Message keys: the editor's label, the preview's title and × label, the too-large note, and the invalid-text error (given `error`). */
  keys: { source: string; preview: string; hidePreview: string; previewTooLarge: string; invalid: string };
  /** The syntax check under the editor, and its message key for valid text. */
  validate: (text: string) => SourceProblem | null;
  validKey: string;
  /** The preview's trees for `text`; null when it does not parse. */
  tree: (text: string) => DataTreeRoot[] | null;
  /**
   * The pretty-printed text (unchanged when there is nothing to print), or
   * the parse error to report. Never guesses at invalid input (issue #529).
   */
  format: (text: string) => { ok: true; text: string } | { ok: false; error: string };
}

/**
 * The docked source surface for a JSON or YAML worksheet (see
 * `Worksheet.kind`), hosted in the spreadsheet area in place of the grid
 * while such a worksheet is active. Like `MarkdownSheetView` (#481/#502) —
 * a docked, dockable preview panel plus a debounced, undoable source
 * textarea whose text lives in cell (0, 0) (`SourceSheetSync`) — but the
 * preview is the text's structure as a tree (`DataTreeView`, read by
 * `src/core/source/data-tree.ts`) rather than a rendered document. Its tools are
 * commands (`SourceSheetPort`, Format > JSON and YAML and the data toolbar,
 * design system D-52): Format Document pretty-prints valid text in place
 * (never on save by itself — see issue #529) and leaves invalid text
 * untouched, reporting the parse error via `Commands.notify` instead. A
 * per-file "format on leaving the editor" setting
 * (`RsfDocument.autoFormatSource`, default off) applies the same
 * pretty-print automatically each time an edit commits — still never
 * mid-keystroke, and still never guessing at invalid input.
 *
 * The preview's re-render is debounced and rAF-coalesced (a
 * `CoalescedRenderer`, see `editor-preview-perf.ts`) rather than run
 * synchronously on every `input` event, and above a size threshold
 * (`isLargePreviewSource`) it says the text is too large instead of reading
 * it into a tree (#557).
 *
 * The caller must append `panelElement` into the app shell alongside
 * `element` (see `src/ui/shell/layout.ts`), not inside it.
 */
export class DataSheetView implements SourceSheetPort {
  readonly element: HTMLElement;
  readonly panelElement: HTMLElement;
  /** The editing surface (see `SourceEditor`); `textarea` is its element. */
  readonly editor: SourceEditor;
  /** The syntax-check line under the editor (see `SourceProblemBar`). */
  readonly problemBar: SourceProblemBar;
  private readonly textarea: HTMLTextAreaElement;
  /** The preview's content: the text's structure as a tree (see `DataTreeView`). */
  private readonly tree = new DataTreeView();
  /** Where the caret is in the structure, for the status bar to show (see `DataPathBar`). */
  readonly path = new DataPathBar();
  /** The trees of the text last read (null when it had an error or was too large), and that text. */
  private roots: readonly DataTreeRoot[] | null = null;
  private rootsText = '';
  /** Said instead of the tree when the text is too large to read into one. */
  private readonly tooLarge: HTMLElement;
  /** Called when the preview opens or closes from the view itself (its header ×), so the toolbar can follow. */
  onToolsChange: (() => void) | null = null;
  /** Coalesces the preview re-render triggered by every `input` event (see `editor-preview-perf.ts`). */
  private readonly previewRenderer = new CoalescedRenderer(() => this.renderPreview());
  private readonly sync: SourceSheetSync;
  /** Typed since the last load or auto-format: the next non-typing commit formats (when on). */
  private formatPending = false;
  /** Whether the preview panel should be open while this view is active; opened and closed by Preview (Format > JSON and YAML, or the toolbar), and closed by its header × too, not persisted across reloads. A phone starts with it closed, so the source has the screen. */
  private previewVisible = !isPhonePortrait();

  constructor(
    state: AppState,
    private readonly commands: Commands,
    private readonly dataFormat: DataSheetFormat,
  ) {
    const { name, keys } = dataFormat;
    this.editor = new SourceEditor({
      id: `${name}-sheet-source`,
      className: `${name}-sheet-source`,
      label: t(keys.source),
      indentUnit: '  ',
      language: dataFormat.kind,
    });
    this.textarea = this.editor.textarea;
    this.problemBar = new SourceProblemBar(this.textarea, dataFormat.validate, dataFormat.validKey, {
      // The error is marked in the text too: its line number and a wavy line under it.
      onCheck: (problem) => {
        this.editor.setProblem(problem?.offset ?? null);
        // The line about it has just taken room from the text, maybe where it is being typed.
        if (problem && document.activeElement === this.textarea) {
          this.editor.keepCaretInView();
        }
      },
      reveal: (offset) => this.editor.revealOffset(offset),
    });
    this.path.onCopied = (copied) =>
      commands.notify(
        copied === null ? t('dataPath.copyFailed') : t('dataPath.copied', { path: copied }),
        copied === null ? 'error' : 'info',
      );
    this.editor.onCaretOffset = (offset) => this.followCaret(offset);
    this.tree.onReveal = (target) => this.reveal(target);
    const sourcePane = el('div', { className: 'markdown-editor-pane source-editor-pane' }, [
      this.editor.element ?? this.textarea,
    ]);

    const panes = el('div', { className: 'markdown-editor-panes' }, [sourcePane]);

    this.element = el('div', { className: `${name}-sheet-view` }, [panes, this.problemBar.element]);
    this.element.hidden = true;

    this.tooLarge = el('p', { className: 'dialog-note', text: t(keys.previewTooLarge) });
    this.panelElement = buildPreviewPanel({
      className: 'json-preview-panel',
      title: t(keys.preview),
      closeLabel: t(keys.hidePreview),
      tools: this.tree.tools,
      content: el('div', { className: 'markdown-editor-preview' }, [this.tooLarge, this.tree.element]),
      onClose: () => {
        this.setPreviewShown(false);
        this.onToolsChange?.();
      },
    });

    this.textarea.addEventListener('input', () => {
      this.previewRenderer.schedule();
      this.formatPending = true;
      this.sync.scheduleCommit();
    });
    this.sync = new SourceSheetSync(state, commands, this.textarea, {
      kind: dataFormat.kind,
      load: (text, fresh) => {
        if (fresh) {
          this.tree.reset();
        }
        this.editor.setValue(text);
        if (fresh) {
          this.formatPending = false;
        }
        this.renderPreview();
      },
      // Any preview render still coalescing from the last few keystrokes is
      // moot the instant we commit — cancel it rather than let it redundantly
      // repaint moments later.
      beforeFlush: () => this.previewRenderer.cancel(),
      // Auto-format waits until the user leaves the editor (blur, worksheet
      // switch, save): a pause in typing only commits the text as typed, so
      // the text never changes under the caret mid-edit. Best-effort: invalid
      // text is left exactly as typed and its parse error reported, but the
      // edit itself is never blocked on that, so the raw text still commits.
      beforeCommit: (doc, typing) => {
        if (doc.autoFormatSource && !typing && this.formatPending && !this.textarea.readOnly) {
          this.formatPending = false;
          this.tryFormat();
        }
      },
    });
  }

  /** Whether the preview panel is open beside the text (Format > JSON and YAML > Preview). */
  previewShown(): boolean {
    return this.previewVisible;
  }

  /** Open or close the preview panel: the toolbar's Preview, or the panel's header ×. */
  setPreviewShown(shown: boolean): void {
    this.previewVisible = shown;
    this.updatePanelVisibility();
  }

  /** Reconciles the panel's actual open/closed state with `previewVisible && active`. */
  private updatePanelVisibility(): void {
    setDockedPanelShown(this.panelElement, this.previewVisible && this.active);
  }

  /** Find marks its matches in the text (`SourceFindView`). */
  get findSurface(): SourceEditor {
    return this.editor;
  }

  /** True when the active worksheet is this format's — the caller hides the grid exactly when this is true. */
  get active(): boolean {
    return this.sync.active;
  }

  /** Show/hide and (re)populate from the active tab/worksheet. Call on every `tabs`/`active`/`sheets`/`doc` event. */
  refresh(): void {
    const shown = this.sync.refresh();
    if (shown !== null) {
      this.textarea.readOnly = shown.readOnly;
    }
    this.element.hidden = shown === null;
    this.updatePanelVisibility();
  }

  /**
   * Commit any pending debounced edit right now (blur, worksheet switch, tab
   * close, before save), formatting it first when auto-format-on-commit is
   * on for this file and `typing` is false.
   */
  flushCommit(typing = false): void {
    this.sync.flushCommit(typing);
  }

  /**
   * Paint the preview immediately. This always runs synchronously;
   * per-keystroke calls go through `previewRenderer.schedule()` instead (see
   * the constructor's `input` listener), which coalesces bursts down to this
   * one.
   */
  private renderPreview(): void {
    // Keeps the syntax check in step with loads and Format, which replace
    // the text without an `input` event (typing is checked by the bar itself).
    this.problemBar.check();
    const text = this.textarea.value;
    const large = isLargePreviewSource(text);
    this.tooLarge.hidden = !large;
    this.tree.element.hidden = large;
    this.rootsText = text;
    if (large) {
      this.roots = null;
      this.tree.reset();
      this.path.show(null);
      return;
    }
    this.roots = this.dataFormat.tree(text);
    this.tree.update(this.roots);
    this.followCaret(this.textarea.selectionStart);
  }

  /**
   * Show where the caret is: its path in the status bar, and its row in the
   * tree. While the text has changed since it was last read (typing, before
   * the preview catches up) the last place stays; while it has an error,
   * nothing is shown.
   */
  private followCaret(offset: number): void {
    if (this.rootsText !== this.textarea.value) {
      return;
    }
    const roots = this.roots;
    if (roots === null || roots.length === 0) {
      this.path.show(null);
      this.tree.showPath(0, null);
      return;
    }
    const single = roots.length === 1 && roots[0].label === null;
    let index = 0;
    roots.forEach((root, i) => {
      if (root.node.from <= offset) {
        index = i;
      }
    });
    const steps = pathAt(roots[index].node, offset);
    this.path.show(steps, single ? null : roots[index].label);
    this.tree.showPath(index, single && steps.length === 0 ? null : steps);
  }

  /**
   * A row of the tree was chosen: select its key (or, for a list item, its
   * value; for an object or list without a key, put the caret at its start)
   * and bring it into view. On a phone the preview covers the text, so it
   * closes first; the on-screen keyboard is not opened for this.
   */
  private reveal(target: DataTreeTarget): void {
    const ta = this.textarea;
    if (this.rootsText !== ta.value || this.roots === null) {
      return; // the tree is from text that has since changed (it shows dimmed)
    }
    const { node, keyFrom, keyTo } = target;
    const leaf = node.kind !== 'object' && node.kind !== 'array';
    const from = keyFrom ?? node.from;
    const to = keyTo ?? (leaf ? node.to : node.from);
    if (isPhonePortrait() && this.previewVisible) {
      this.setPreviewShown(false);
      this.onToolsChange?.();
    }
    if (isCoarsePointer()) {
      this.editor.pointTo(from);
      return;
    }
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(from, to);
    this.editor.revealOffset(from);
  }

  /**
   * Try to pretty-print the textarea's current text in place, updating the
   * preview when the text actually changes. Returns whether the text could
   * be formatted (regardless of whether reformatting changed anything) —
   * invalid text is left completely untouched and its parse error reported
   * via `Commands.notify` rather than guessed at. Shared by the explicit
   * Format button and auto-format-on-commit (see `flushCommit`), so both
   * apply the identical "never guess at invalid input" rule (issue #529).
   */
  private tryFormat(): boolean {
    const result = this.dataFormat.format(this.textarea.value);
    if (!result.ok) {
      this.commands.notify(t(this.dataFormat.keys.invalid, { error: result.error }), 'error');
      return false;
    }
    if (result.text !== this.textarea.value) {
      this.textarea.value = result.text;
      this.editor.textReplaced();
      this.renderPreview();
    }
    return true;
  }

  /**
   * Format > JSON and YAML > Format Document (issue #529): never run on
   * save by itself; only actually commits when the reformat changed
   * something (formatting already-formatted text is a no-op, not a
   * spurious dirty mark).
   */
  format(): void {
    if (!this.sync.isBound || this.textarea.readOnly) {
      return;
    }
    const before = this.textarea.value;
    if (this.tryFormat() && this.textarea.value !== before) {
      this.flushCommit();
    }
  }

  /** Format > JSON and YAML > Check Syntax: check now, and put the caret on the first error. */
  checkSyntax(): boolean {
    this.problemBar.check();
    if (this.problemBar.current === null) {
      return true;
    }
    this.problemBar.revealProblem();
    return false;
  }
}
