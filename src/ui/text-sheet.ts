// SPDX-License-Identifier: MIT
import type { AppState } from '../app/state';
import type { Commands } from '../app/commands';
import { t } from '../app/i18n';
import { codeLanguageOf } from '../core/source/code-language';
import { commentStyleOf } from '../core/source/comments';
import { el } from './dom';
import { CodeEditor } from './source/code-editor';
import { SourceSheetSync } from './source/sheet';

/**
 * The docked source surface for a plain-text worksheet (see
 * `Worksheet.kind`), hosted in the spreadsheet area in place of the grid
 * while such a worksheet is active. A stripped-down `JsonSheetView`/
 * `MarkdownSheetView`: the same debounced, undoable editing of a text that
 * lives in cell (0, 0), but with **no preview panel and no Format action** —
 * unstructured text has nothing to render beyond the source itself, and
 * nothing to pretty-print. The name of a code, settings or log file says
 * which language it is coloured by (`codeLanguageOf`).
 *
 * Unlike `JsonSheetView`/`YamlSheetView`/`MarkdownSheetView`, this view has
 * no `panelElement` — there is no side panel to host.
 */
export class TextSheetView {
  readonly element: HTMLElement;
  readonly editor: CodeEditor;
  private readonly sync: SourceSheetSync;

  constructor(
    private readonly state: AppState,
    commands: Commands,
  ) {
    this.editor = new CodeEditor({
      id: 'text-sheet-source',
      label: t('dialog.textEditor.source'),
      indentation: { tabs: true, width: 4 },
    });
    this.element = el('div', { className: 'text-sheet-view' }, [this.editor.field]);
    this.element.hidden = true;

    this.editor.field.addEventListener('input', () => this.sync.scheduleCommit());
    this.sync = new SourceSheetSync(state, commands, this.editor, {
      kind: 'text',
      load: (text, fresh, sheet) =>
        fresh
          ? this.editor.open(text, codeLanguageOf(this.fileName()), sheet)
          : this.editor.replaceText(text),
    });
  }

  /** The open file's name, which tells its language; a workbook's tells none. */
  private fileName(): string {
    return this.state.activeTab?.name ?? '';
  }

  /** Find marks its matches in the text (`SourceFindView`). */
  get findSurface(): CodeEditor {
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
      this.editor.readOnly = shown.readOnly;
      // Save As may have given the file another name.
      this.editor.setLanguage(codeLanguageOf(this.fileName()));
      this.editor.comments = commentStyleOf(this.fileName());
    }
    this.element.hidden = shown === null;
  }

  /** Commit any pending debounced edit right now (blur, worksheet switch, tab close, before save). */
  flushCommit(): void {
    this.sync.flushCommit();
  }
}
