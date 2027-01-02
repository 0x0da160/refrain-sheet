// SPDX-License-Identifier: MIT
import type { Worksheet } from '../../core/workbook/worksheet';
import type { AppState } from '../../app/state';
import type { Commands } from '../../app/commands';
import { t } from '../../app/i18n';
import { isPhonePortrait } from '../../app/phone-layout';
import {
  getMarkdownLineSpacing,
  getMarkdownTableView,
  getMarkdownTextWidth,
  getMarkdownTheme,
} from '../../app/markdown-theme';
import { showMarkdownTextWidth } from '../../app/commands/markdown-view';
import { markdownMeasure, type MarkdownThemeSettings } from '../../core/markdown/theme';
import type { MarkdownEditorPort, MarkdownMark, MarkdownPickedBlock } from '../../app/ports/markdown-port';
import type { MarkdownBlockKind } from '../../core/markdown/block-kinds';
import type { MarkdownTableEdit, MarkdownTablePlace } from '../../core/markdown/table-edit';
import { MARKDOWN_COMMENTS } from '../../core/source/comments';
import { noteInvoker } from '../anchored-popover';
import { openMarkdownThemeEditor } from '../dialogs/markdown-theme-editor';
import { setDockedPanelShown } from '../dialogs/side-panel';
import { el } from '../dom';
import type { FindSurface, SourceFindView } from '../find/occurrences';
import { CodeEditor } from '../source/code-editor';
import { syncScroll } from '../editor-preview-perf';
import { renderMarkdownDocument } from './render';
import { TableLayout } from './table-layout';
import { openTableWindow } from './table-window';
import { applyMarkdownThemeStyle, setMarkdownMeasure } from './theme-style';
import { holdUntouched } from './untouched';
import { MarkdownVisualEditor } from './visual';
import { WidthHandles } from './width-handles';
import { buildPreviewPanel, SourceSheetSync } from '../source/sheet';

/** Source shows the Markdown text; visual shows it formatted and edits it in place. */
type MarkdownMode = 'source' | 'visual';

/**
 * The docked source surface for a Markdown worksheet (see `Worksheet.kind`),
 * hosted in the spreadsheet area in place of the grid while such a worksheet
 * is active. Renders its preview via the safe AST renderer in
 * `render.ts` (#433/#502).
 *
 * The rendered preview (`panelElement`) is a separate, persistent dockable
 * `.side-panel` (`buildPreviewPanel` in `src/ui/source/sheet.ts`) — the same
 * `buildSidePanelChrome`/`showDockedPanel` machinery the Filter/Sort/Format/
 * SQL Query panels and the comments panel use (`src/ui/dialogs/side-panel.ts`,
 * `ui/cell/list-panel.ts`) — opened by View > Preview, rather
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
 * Visual mode (`MarkdownVisualEditor`) swaps the text's editor for the formatted
 * document, edited in place; each edit writes the Markdown text back into
 * that editor and commits through the same debounce, so what is saved is
 * always the Markdown text. The preview panel is hidden while it is on.
 * A sheet opens in visual mode (見たまま), and the user's own choice of mode
 * holds until the page reloads. Find works in whichever is shown
 * (`findSurface`): in visual mode it searches the text as it reads there.
 *
 * Only the formatted view is as wide as View > Markdown > Text Width… says and
 * lays its tables out (`TableLayout`, `WidthHandles`): the preview is a panel
 * with an edge of its own to drag.
 *
 * The text's editor and the preview pane keep their scroll positions in
 * sync proportionally in both directions (`syncScroll`, see
 * `editor-preview-perf.ts`) — unlike the JSON/YAML source views, the preview
 * render itself is not coalesced/size-gated here, since re-parsing Markdown
 * on every keystroke has not shown the same cost.
 */
export class MarkdownSheetView implements MarkdownEditorPort, SourceFindView {
  readonly element: HTMLElement;
  readonly panelElement: HTMLElement;
  /** The editor of the Markdown text. */
  readonly editor: CodeEditor;
  private readonly preview: HTMLElement;
  private readonly sourcePane: HTMLElement;
  private readonly visual = new MarkdownVisualEditor();
  private readonly tables = new TableLayout(this.visual.element, getMarkdownTableView);
  private readonly sync: SourceSheetSync;
  /** Called when what the Markdown tools show may have changed: the caret's block, the marks, the view. */
  onToolsChange: (() => void) | null = null;
  /** Formatted (見たまま) at first; the user's own choice of mode then holds until the page reloads. */
  private mode: MarkdownMode = 'visual';
  /** Called when Find has another surface to work in: the text or the formatted view took the other's place. */
  onFindSurfaceChange: (() => void) | null = null;
  /** Whether the preview panel should be open while this view is active (View > Preview, or its header ×), not persisted across reloads. A phone starts with it closed, as JSON and YAML do: its panel is a whole-screen sheet that would cover the text. */
  private previewVisible = !isPhonePortrait();

  constructor(
    private readonly state: AppState,
    private readonly commands: Commands,
  ) {
    this.editor = new CodeEditor({
      id: 'markdown-sheet-source',
      label: t('dialog.markdownEditor.source'),
      indentation: { tabs: true, width: 4 },
    });
    this.editor.comments = MARKDOWN_COMMENTS;
    this.sourcePane = el('div', { className: 'markdown-editor-pane' }, [this.editor.field]);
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
    const widthHandles = new WidthHandles({
      pane: visualPane,
      view: this.visual.element,
      preview: (width) => setMarkdownMeasure(this.visual.element, markdownMeasure(getMarkdownTheme(), width)),
      choose: (width) => showMarkdownTextWidth(this, width),
    });
    // The sheet's zoom, font and wrap are set on this element (`applyTextSheetDisplay` in `shell/surfaces.ts`).
    new MutationObserver(() => {
      this.tables.refresh();
      widthHandles.place();
    }).observe(this.element, { attributeFilter: ['style', 'class'] });

    this.visual.onChange = (source) => {
      this.editor.replaceText(source);
      this.renderPreview();
      this.sync.scheduleCommit();
    };
    // Rows and columns come and go as one step for Undo, apart from what was typed just before and after.
    this.visual.onStep = () => this.sync.flushCommit();
    this.visual.onTool = (command, button) => {
      noteInvoker({ kind: 'below', rect: button.getBoundingClientRect() });
      void this.commands.run(command);
    };
    // Paragraph Type… and Bulleted List follow the block the caret is in.
    this.visual.onFocusBlock = () => this.onToolsChange?.();
    this.visual.element.addEventListener('focusout', (event) => {
      if (!(event.relatedTarget instanceof Node) || !this.visual.element.contains(event.relatedTarget)) {
        this.sync.flushCommit();
      }
    });
    // Same early flush as the text editor's (`SourceSheetSync`), for shortcuts pressed while editing visually.
    this.visual.element.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey) {
        this.sync.flushCommit();
      }
    });
    this.applyMode();
    syncScroll(this.editor.view.scrollDOM, this.preview);

    this.editor.field.addEventListener('input', () => {
      this.renderPreview();
      this.sync.scheduleCommit();
    });
    this.sync = new SourceSheetSync(state, commands, this.editor, {
      kind: 'markdown',
      load: (text, fresh, sheet) => this.load(text, fresh, sheet),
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

  insertTable(columns: number, rows: number): void {
    this.visual.insertTable(columns, rows);
  }

  tablePlace(): MarkdownTablePlace | null {
    return this.mode === 'visual' ? this.visual.tablePlace() : null;
  }

  editTable(edit: MarkdownTableEdit): void {
    this.visual.editTable(edit);
  }

  pickedBlock(): MarkdownPickedBlock | null {
    return this.mode === 'visual' ? this.visual.pickedBlock() : null;
  }

  source(): string {
    return this.editor.text;
  }

  refreshTables(): void {
    this.tables.refresh(false);
  }

  enlargeTable(): void {
    const table = this.pickedBlock()?.block;
    if (table?.type !== 'table') {
      return;
    }
    void openTableWindow(table, (surface) => {
      const theme = getMarkdownTheme();
      applyMarkdownThemeStyle(surface, theme.id, theme, getMarkdownLineSpacing(), 'full');
      // At the sheet's zoom and in its font, which the window is outside of.
      for (const name of ['--sheet-zoom', '--text-sheet-font']) {
        surface.style.setProperty(name, this.element.style.getPropertyValue(name));
      }
    });
  }

  /** Whether the preview panel is open: beside the Markdown text only. */
  previewShown(): boolean {
    return this.previewVisible && this.mode === 'source';
  }

  setPreviewShown(shown: boolean): void {
    this.previewVisible = shown;
    this.updatePanelVisibility();
  }

  /** Show the preview and the formatted view in theme `id`, at the chosen line spacing and width (see `theme-style.ts`). */
  applyTheme(id: string, theme: MarkdownThemeSettings): void {
    const spacing = getMarkdownLineSpacing();
    applyMarkdownThemeStyle(this.preview, id, theme, spacing, 'standard');
    applyMarkdownThemeStyle(this.visual.element, id, theme, spacing, getMarkdownTextWidth());
    this.tables.refresh();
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
    if (mode === this.mode) {
      return;
    }
    this.findSurface.setMatches([], -1, '');
    this.mode = mode;
    if (mode === 'visual') {
      this.visual.load(this.editor.text);
      this.visual.setReadOnly(this.editor.readOnly);
    }
    this.applyMode();
    this.updatePanelVisibility();
    (mode === 'visual' ? this.visual.element : this.editor).focus();
    this.onFindSurfaceChange?.();
  }

  /** Find works in the view that is shown (`SourceFindView`). */
  get findSurface(): FindSurface {
    return this.mode === 'visual' ? this.visual.find : this.editor;
  }

  private applyMode(): void {
    const visual = this.mode === 'visual';
    this.sourcePane.hidden = visual;
    (this.visual.element.parentElement as HTMLElement).hidden = !visual;
    this.onToolsChange?.();
  }

  /** Reconciles the panel's actual open/closed state with `previewShown() && active`. */
  private updatePanelVisibility(): void {
    setDockedPanelShown(this.panelElement, this.previewShown() && this.active);
  }

  /** True when the active worksheet is a Markdown sheet — the caller hides the grid exactly when this is true. */
  get active(): boolean {
    return this.sync.active;
  }

  /**
   * Put the keyboard in the editor when the sheet appears, not because someone
   * is to type: a formatted document with text is there to be read first.
   */
  offerKeyboard(): void {
    if (this.mode !== 'visual' || this.editor.text.trim() === '') {
      this.focusEditor();
    }
  }

  /** Put the keyboard in the editor shown now (the text, or the formatted document). */
  focusEditor(): void {
    if (this.mode === 'visual') {
      this.visual.focusStart();
    } else {
      this.editor.focus();
    }
  }

  /** Show/hide and (re)populate from the active tab/worksheet. Call on every `tabs`/`active`/`sheets`/`doc` event. */
  refresh(): void {
    const shown = this.sync.refresh();
    if (shown === null) {
      this.element.hidden = true;
      this.updatePanelVisibility();
      return;
    }
    if (this.editor.readOnly !== shown.readOnly) {
      this.visual.setReadOnly(shown.readOnly);
    }
    this.editor.readOnly = shown.readOnly;
    this.element.hidden = false;
    this.updatePanelVisibility();
  }

  /** Commit any pending debounced edit right now (blur, worksheet switch, tab close, before save). */
  flushCommit(): void {
    this.sync.flushCommit();
  }

  /** Show `text`; `fresh` when it is another document's, not this one's changed elsewhere (Undo, Replace). */
  private load(text: string, fresh: boolean, sheet: Worksheet): void {
    if (fresh) {
      this.editor.open(text, null, sheet);
    } else {
      this.editor.replaceText(text);
    }
    this.renderPreview();
    if (this.mode === 'visual') {
      this.visual.load(text);
      this.visual.setReadOnly(this.editor.readOnly);
    }
    if (fresh) {
      this.visual.find.forgetPlace();
      holdUntouched(this.visual.element);
    }
  }

  /** Re-renders on every edit, so the frontmatter keeps the open or closed state the reader left it in. */
  private renderPreview(): void {
    const frontmatterOpen =
      this.preview.querySelector<HTMLDetailsElement>(':scope > .md-frontmatter')?.open ?? false;
    this.preview.replaceChildren(...renderMarkdownDocument(this.editor.text, frontmatterOpen));
  }
}
