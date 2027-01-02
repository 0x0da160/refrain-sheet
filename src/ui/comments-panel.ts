// SPDX-License-Identifier: MIT
import { MessageSquare } from 'lucide';
import type { AppState } from '../app/state';
import { t } from '../app/i18n';
import { collectSheetComments, collectWorkbookComments } from '../core/workbook/cell/comment';
import type { RsfDocument } from '../core/rsf/document';
import { CellListPanel, type CellListScope } from './cell/list-panel';
import type { Grid } from './grid';
import { setTooltip } from './tooltip';
import { listInParts } from './list-in-parts';

/**
 * Cell comments list, with a scope toggle between the active worksheet and
 * the whole workbook (see #375, the UI half of #364 — persistence itself
 * shipped in #371). A dockable, resizable side panel — the same
 * `.side-panel` chrome/positioning as the Filter/Sort/Format/SQL Query
 * panels (`openSidePanel`, `src/ui/dialogs/side-panel.ts`) — rather than a
 * separate always-right-hand-side surface, so every dockable panel in the
 * app behaves and remembers its dock side/size identically (#399). Unlike
 * those transient panels it is created once and opened/closed rather than
 * resolved and torn down; only its header × closes it. The list itself,
 * and revealing an entry's cell, is `CellListPanel`'s.
 *
 * Comments only exist on RSF workbooks (see `src/core/workbook/cell/comment.ts`): a plain CSV
 * tab shows an explanation instead of a list, mirroring `FindBar`'s
 * `find.scope.csvOnly` treatment.
 */
export class CommentsPanel {
  private readonly panel: CellListPanel;

  constructor(state: AppState, grid: Grid) {
    this.panel = new CellListPanel(state, grid, {
      className: 'comments-panel',
      icon: MessageSquare,
      titleKey: 'panel.comments.title',
      closeKey: 'panel.comments.close',
      render: (doc, scope) => this.fill(doc, scope),
    });
  }

  get element(): HTMLElement {
    return this.panel.element;
  }

  get isOpen(): boolean {
    return this.panel.isOpen;
  }

  open(scope?: CellListScope): void {
    this.panel.open(scope);
  }

  close(): void {
    this.panel.close();
  }

  /** Re-translate labels (locale change) and recompute the list (document change). */
  refresh(): void {
    this.panel.refresh();
  }

  render(): void {
    this.panel.render();
  }

  private fill(doc: RsfDocument | null, scope: CellListScope): void {
    const { scopeSelect, message, list } = this.panel;
    setTooltip(scopeSelect, doc === null ? t('find.scope.csvOnly') : '');
    if (doc === null) {
      message.textContent = t('panel.comments.csvOnly');
      message.hidden = false;
      return;
    }
    const entries =
      scope === 'workbook' ? collectWorkbookComments(doc.sheets) : collectSheetComments(doc.activeSheet);
    if (entries.length === 0) {
      message.textContent = t('panel.comments.empty');
      message.hidden = false;
      return;
    }
    message.hidden = true;
    listInParts(list, entries, (entry) =>
      this.panel.entry(entry, scope, entry.text, {
        sheet: 'panel.comments.jumpTo',
        workbook: 'panel.comments.jumpToSheet',
      }),
    );
  }
}
