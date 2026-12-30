// SPDX-License-Identifier: MIT
import type { AppState } from '../app/state';
import type { Commands } from '../app/commands';
import { t } from '../app/i18n';
import { codeLanguageOf } from '../core/source/code-language';
import type { CodeLanguage } from '../core/source/code-syntax';
import { el } from './dom';
import { SourceEditor } from './source/editor';
import { SourceSheetSync } from './source/sheet';

/**
 * The docked source surface for a plain-text worksheet (see
 * `Worksheet.kind`), hosted in the spreadsheet area in place of the grid
 * while such a worksheet is active. A stripped-down `JsonSheetView`/
 * `MarkdownSheetView`: the same debounced, undoable source textarea whose
 * text lives in cell (0, 0), but with **no preview panel and no Format
 * action** — unstructured text has nothing to render beyond the source
 * itself, and nothing to pretty-print. The name of a code, settings or log
 * file says which language it is coloured by (`codeLanguageOf`).
 *
 * Unlike `JsonSheetView`/`YamlSheetView`/`MarkdownSheetView`, this view has
 * no `panelElement` — there is no side panel to host.
 */
export class TextSheetView {
  readonly element: HTMLElement;
  /** The editing surface (see `SourceEditor`); `textarea` is its element. */
  readonly editor: SourceEditor;
  private readonly textarea: HTMLTextAreaElement;
  private readonly sync: SourceSheetSync;

  constructor(
    private readonly state: AppState,
    commands: Commands,
  ) {
    this.editor = new SourceEditor({
      id: 'text-sheet-source',
      className: 'text-sheet-source',
      label: t('dialog.textEditor.source'),
      indentUnit: '\t',
      language: null,
    });
    this.textarea = this.editor.textarea;
    const sourcePane = el('div', { className: 'markdown-editor-pane source-editor-pane' }, [
      this.editor.element ?? this.textarea,
    ]);
    const panes = el('div', { className: 'markdown-editor-panes' }, [sourcePane]);

    this.element = el('div', { className: 'text-sheet-view' }, [panes]);
    this.element.hidden = true;

    this.textarea.addEventListener('input', () => this.sync.scheduleCommit());
    this.sync = new SourceSheetSync(state, commands, this.textarea, {
      kind: 'text',
      load: (text) => this.editor.setValue(text, this.language()),
    });
  }

  /** The language the open file's name tells; a workbook's name tells none. */
  private language(): CodeLanguage | null {
    return codeLanguageOf(this.state.activeTab?.name ?? '');
  }

  /** Find marks its matches in the text (`SourceFindView`). */
  get findSurface(): SourceEditor {
    return this.editor;
  }

  /** True when the active worksheet is a plain-text sheet — the caller hides the grid exactly when this is true. */
  get active(): boolean {
    return this.sync.active;
  }

  /** Show/hide and (re)populate from the active tab/worksheet. Call on every `tabs`/`active`/`sheets`/`doc` event. */
  refresh(): void {
    const shown = this.sync.refresh();
    if (shown !== null) {
      this.textarea.readOnly = shown.readOnly;
      this.editor.setLanguage(this.language()); // Save As may have given the file another name.
    }
    this.element.hidden = shown === null;
  }

  /** Commit any pending debounced edit right now (blur, worksheet switch, tab close, before save). */
  flushCommit(): void {
    this.sync.flushCommit();
  }
}
