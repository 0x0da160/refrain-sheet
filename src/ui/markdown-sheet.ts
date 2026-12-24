// SPDX-License-Identifier: MIT
import type { AppState } from '../app/state';
import type { Commands } from '../app/commands';
import { t } from '../app/i18n';
import { isPhonePortrait } from '../app/phone-layout';
import { getMarkdownTheme } from '../app/markdown-theme';
import type { MarkdownThemeSettings } from '../core/markdown-theme';
import type { MarkdownEditorPort, MarkdownMark } from '../app/commands/markdown-port';
import type { MarkdownBlockKind } from '../core/markdown-block-kinds';
import { openMarkdownThemeEditor } from './dialogs/markdown-theme-editor';
import { setDockedPanelShown } from './dialogs/side-panel';
import { el } from './dom';
import { SourceEditor } from './source-editor';
import { syncScroll } from './editor-preview-perf';
import { renderMarkdownDocument } from './markdown-render';
import { applyMarkdownThemeStyle } from './markdown-theme-style';
import { MarkdownVisualEditor } from './markdown-visual';
import { buildPreviewPanel, SourceSheetSync } from './source-sheet';

/** Source shows the Markdown text; visual shows it formatted and edits it in place. */
type MarkdownMode = 'source' | 'visual';

/**
 * The docked source surface for a Markdown worksheet (see `Worksheet.kind`),
 * hosted in the spreadsheet area in place of the grid while such a worksheet
 * is active. Renders its preview via the safe AST renderer in
 * `markdown-render.ts` (#433/#502).
 *
 * The rendered preview (`panelElement`) is a separate, persistent dockable
 * `.side-panel` (`buildPreviewPanel` in `source-sheet.ts`) — the same
 * `buildSidePanelChrome`/`showDockedPanel` machinery the Filter/Sort/Format/
 * SQL Query panels and the comments panel use (`src/ui/dialogs/side-panel.ts`,
 * `ui/cell-list-panel.ts`) — opened by View > Preview, rather
 * than a fixed inline split, per the Issue's request to dock the preview
 * like the Filter panel. The caller must append `panelElement` into the app
 * shell alongside `element` (see `src/ui/shell/layout.ts`), not
 * inside it.
 *
 * The sheet has no tool row of its own: its tools are commands (Format >
 * Markdown, Insert > Link… and Table, Bold and Italic), on the app toolbar
 * like any other (design system D-52), and they reach this view through
 * `MarkdownEditorPort`, which it implements. `onToolsChange` tells the
 * toolbar when what they show (pressed, or available) may have changed.
 *
 * The document's Markdown source lives in cell (0, 0) of the worksheet (see
 * `Worksheet.markdown`), so editing it is an ordinary `commitCellEdit` — the
 * same atomic, undoable `HistoryEntry` a grid cell edit produces — debounced
 * so a burst of keystrokes becomes one history entry rather than one per
 * keystroke, and always flushed immediately on blur or before this view
 * hands off to a different worksheet/tab (`SourceSheetSync`).
 *
 * Visual mode (`MarkdownVisualEditor`) swaps the textarea for the formatted
 * document, edited in place; each edit writes the Markdown text back into
 * the textarea and commits through the same debounce, so what is saved is
 * always the Markdown text. The preview panel is hidden while it is on.
 * A sheet opens in visual mode (見たまま). The user's own choice of mode holds
 * until the page reloads; Find alone shows the text while it is open
 * (`showTextForFind`), since its matches are found and marked there.
 *
 * The source textarea and the preview pane keep their scroll positions in
 * sync proportionally in both directions (`syncScroll`, see
 * `editor-preview-perf.ts`) — unlike the JSON/YAML source views, the preview
 * render itself is not coalesced/size-gated here, since re-parsing Markdown
 * on every keystroke has not shown the same cost.
 */
export class MarkdownSheetView implements MarkdownEditorPort {
  readonly element: HTMLElement;
  readonly panelElement: HTMLElement;
  /** The editing surface (see `SourceEditor`); `textarea` is its element. */
  readonly editor: SourceEditor;
  private readonly textarea: HTMLTextAreaElement;
  private readonly preview: HTMLElement;
  private readonly sourcePane: HTMLElement;
  private readonly visual = new MarkdownVisualEditor();
  private readonly sync: SourceSheetSync;
  /** Called when what the Markdown tools show may have changed: the caret's block, the marks, the view. */
  onToolsChange: (() => void) | null = null;
  /** Formatted (見たまま) at first; the user's own choice of mode then holds until the page reloads. */
  private mode: MarkdownMode = 'visual';
  /** Set while Find has the text up in place of a formatted sheet; `releaseTextForFind` gives the formatted view back. */
  private textForFind = false;
  /** Whether the preview panel should be open while this view is active (View > Preview, or its header ×), not persisted across reloads. A phone starts with it closed, as JSON and YAML do: its panel is a whole-screen sheet that would cover the text. */
  private previewVisible = !isPhonePortrait();

  constructor(
    private readonly state: AppState,
    private readonly commands: Commands,
  ) {
    this.editor = new SourceEditor({
      id: 'markdown-sheet-source',
      className: 'markdown-sheet-source',
      label: t('dialog.markdownEditor.source'),
      indentUnit: '\t',
    });
    this.textarea = this.editor.textarea;
    this.sourcePane = el('div', { className: 'markdown-editor-pane source-editor-pane' }, [
      this.editor.marks,
      this.textarea,
    ]);
    const visualPane = el('div', { className: 'markdown-editor-pane markdown-visual-pane' }, [
      this.visual.element,
    ]);

    // Bold, Italic and Code show as pressed while the selection is entirely in their mark.
    this.visual.onInlineState = () => this.onToolsChange?.();

    const panes = el('div', { className: 'markdown-editor-panes' }, [this.sourcePane, visualPane]);

    this.element = el('div', { className: 'markdown-sheet-view' }, [panes]);
    this.element.hidden = true;

    this.preview = el('div', {
      className: 'markdown-editor-preview',
      attrs: { 'aria-live': 'polite' },
    });
    this.panelElement = buildPreviewPanel({
      className: 'markdown-preview-panel',
      title: t('dialog.markdownEditor.preview'),
      closeLabel: t('dialog.markdownEditor.hidePreview'),
      content: this.preview,
      onClose: () => {
        this.setPreviewShown(false);
        this.onToolsChange?.();
      },
    });
    const theme = getMarkdownTheme();
    this.applyTheme(theme.id, theme);

    this.visual.onChange = (source) => {
      this.editor.setValue(source);
      this.renderPreview();
      this.sync.scheduleCommit();
    };
    // Paragraph Type… and Bulleted List follow the block the caret is in.
    this.visual.onFocusBlock = () => this.onToolsChange?.();
    this.visual.element.addEventListener('focusout', (event) => {
      if (!(event.relatedTarget instanceof Node) || !this.visual.element.contains(event.relatedTarget)) {
        this.sync.flushCommit();
      }
    });
    // Same early flush as the textarea's (`SourceSheetSync`), for shortcuts pressed while editing visually.
    this.visual.element.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey) {
        this.sync.flushCommit();
      }
    });
    this.applyMode();
    syncScroll(this.textarea, this.preview);

    this.textarea.addEventListener('input', () => {
      this.renderPreview();
      this.sync.scheduleCommit();
    });
    this.sync = new SourceSheetSync(state, commands, this.textarea, {
      kind: 'markdown',
      load: (text) => this.load(text),
    });
  }

  // ----- MarkdownEditorPort: what Format > Markdown and the toolbar ask of the sheet -----

  formatted(): boolean {
    return this.mode === 'visual';
  }

  setFormatted(formatted: boolean): void {
    this.setMode(formatted ? 'visual' : 'source');
  }

  blockKind(): MarkdownBlockKind | null {
    return this.mode === 'visual' ? this.visual.caretKind() : null;
  }

  setBlockKind(kind: MarkdownBlockKind): void {
    this.visual.setBlockKind(kind);
  }

  markActive(mark: MarkdownMark): boolean {
    return this.mode === 'visual' && this.visual.inlineState()[mark];
  }

  toggleMark(mark: MarkdownMark): void {
    this.visual.toggleInline(mark);
  }

  caretInText(): boolean {
    return this.mode === 'visual' && this.visual.caretInText();
  }

  beginLink(): string | null {
    return this.mode === 'visual' ? this.visual.beginLink() : null;
  }

  endLink(href: string | null): void {
    this.visual.endLink(href);
  }

  insertTable(placeholders: readonly string[], rows: number): void {
    this.visual.insertTable(placeholders, rows);
  }

  /** Whether the preview panel is open: beside the Markdown text, chosen by the user (not while Find has it). */
  previewShown(): boolean {
    return this.previewVisible && this.mode === 'source' && !this.textForFind;
  }

  setPreviewShown(shown: boolean): void {
    this.previewVisible = shown;
    this.updatePanelVisibility();
  }

  /** Show the preview and the formatted view in theme `id` (see `markdown-theme-style.ts`). */
  applyTheme(id: string, theme: MarkdownThemeSettings): void {
    for (const surface of [this.preview, this.visual.element]) {
      applyMarkdownThemeStyle(surface, id, theme);
    }
  }

  /** View > Markdown > Edit Display Themes…: each change shows here at once, and a theme chosen from the menu shows in the panel. */
  editThemes(): void {
    openMarkdownThemeEditor({
      run: (id) => this.commands.run(id),
      show: (id, theme) => {
        this.applyTheme(id, theme);
        this.state.emit('view');
      },
      subscribe: (listener) => this.state.subscribe((event) => event === 'view' && listener()),
    });
  }

  /** Switch between the Markdown text and the formatted, editable document. */
  setMode(mode: MarkdownMode): void {
    // The user's own choice ends any switch Find made, even one that changes nothing.
    this.textForFind = false;
    if (mode !== this.mode) {
      this.switchMode(mode);
      (mode === 'visual' ? this.visual.element : this.textarea).focus();
      return;
    }
    // The same mode, now the user's own: a Markdown view Find had up gets its preview back.
    this.applyMode();
    this.updatePanelVisibility();
  }

  /**
   * Show the Markdown text while Find works in it: a formatted sheet switches
   * to its text until Find closes (`releaseTextForFind`). Takes no focus, so
   * the find field keeps it, and opens no preview panel: one more panel in the
   * dock would collapse Find's.
   */
  showTextForFind(): void {
    if (this.mode === 'visual') {
      this.textForFind = true;
      this.switchMode('source');
    }
  }

  /** Bring the formatted view back when Find closes, if Find is what switched it. */
  releaseTextForFind(): void {
    if (this.textForFind) {
      this.textForFind = false;
      this.switchMode('visual');
    }
  }

  /** Show `mode` without moving the focus. */
  private switchMode(mode: MarkdownMode): void {
    this.mode = mode;
    if (mode === 'visual') {
      this.visual.load(this.textarea.value);
      this.visual.setReadOnly(this.textarea.readOnly);
    }
    this.applyMode();
    this.updatePanelVisibility();
  }

  private applyMode(): void {
    const visual = this.mode === 'visual';
    this.sourcePane.hidden = visual;
    (this.visual.element.parentElement as HTMLElement).hidden = !visual;
    this.onToolsChange?.();
  }

  /** Reconciles the panel's actual open/closed state with `previewVisible && active`, in the user's own Markdown view. */
  private updatePanelVisibility(): void {
    setDockedPanelShown(
      this.panelElement,
      this.previewVisible && this.active && this.mode === 'source' && !this.textForFind,
    );
  }

  /** True when the active worksheet is a Markdown sheet — the caller hides the grid exactly when this is true. */
  get active(): boolean {
    return this.sync.active;
  }

  /** Put the keyboard in the editor shown now (the text, or the formatted document). */
  focusEditor(): void {
    if (this.mode === 'visual') {
      this.visual.focusStart();
    } else {
      this.textarea.focus({ preventScroll: true });
    }
  }

  /** Show/hide and (re)populate from the active tab/worksheet. Call on every `tabs`/`active`/`sheets`/`doc` event. */
  refresh(): void {
    const shown = this.sync.refresh();
    if (shown === null) {
      this.element.hidden = true;
      // Find's switch to the text was for this sheet only: the formatted view is back when it is shown again.
      this.releaseTextForFind();
      this.updatePanelVisibility();
      return;
    }
    if (this.textarea.readOnly !== shown.readOnly) {
      this.visual.setReadOnly(shown.readOnly);
    }
    this.textarea.readOnly = shown.readOnly;
    this.element.hidden = false;
    this.updatePanelVisibility();
  }

  /** Commit any pending debounced edit right now (blur, worksheet switch, tab close, before save). */
  flushCommit(): void {
    this.sync.flushCommit();
  }

  private load(text: string): void {
    this.editor.setValue(text);
    this.renderPreview();
    if (this.mode === 'visual') {
      this.visual.load(text);
      this.visual.setReadOnly(this.textarea.readOnly);
    }
  }

  /** Re-renders on every edit, so the frontmatter keeps the open or closed state the reader left it in. */
  private renderPreview(): void {
    const frontmatterOpen =
      this.preview.querySelector<HTMLDetailsElement>(':scope > .md-frontmatter')?.open ?? false;
    this.preview.replaceChildren(...renderMarkdownDocument(this.textarea.value, frontmatterOpen));
  }
}
