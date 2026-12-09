// SPDX-License-Identifier: MIT
import type { IconNode } from 'lucide';
import { isWorkbook } from '../core/editor-document';
import { cellLabel } from '../core/formula';
import type { RsfDocument } from '../core/workbook/rsf-document';
import type { AppState } from '../app/state';
import { t } from '../app/i18n';
import {
  buildSidePanelChrome,
  hideDockedPanel,
  showDockedPanel,
  type SidePanelChrome,
} from './dialogs/side-panel';
import { formField } from './dialogs/form-layout';
import { clearChildren, el } from './dom';
import type { Grid } from './grid';

/** Whether a list covers the active worksheet or every worksheet in the file. */
export type CellListScope = 'sheet' | 'workbook';

/** A listed cell, which choosing its entry reveals. */
export interface CellListTarget {
  sheetId: string;
  sheetName: string;
  row: number;
  col: number;
}

/** How a cell list differs from another: its title, extra lines, and what it lists. */
export interface CellListPanelOptions {
  /** Classes beside `side-panel`. */
  className: string;
  icon: IconNode;
  titleKey: string;
  closeKey: string;
  /** Extra attributes of the message line. */
  messageAttrs?: Record<string, string>;
  /** Lines under the message, such as a note that the list was cut short. */
  notes?: HTMLElement[];
  /**
   * Fill `list` (already emptied) and `message` for `scope`. Gets the active
   * tab's workbook, or null when the tab is a plain CSV file or there is none.
   */
  render: (doc: RsfDocument | null, scope: CellListScope) => void;
}

/**
 * A side panel listing cells, with a scope picker between the active
 * worksheet and the whole file: Comments and Check Data. A dockable panel
 * created once and opened and closed (`showDockedPanel`), closed only from
 * its header ×, and re-rendered whenever the document may have changed.
 *
 * Choosing an entry selects and reveals its cell, switching worksheets first
 * if it is on another one; like `FindBar.next()`'s cross-sheet jump, that is
 * a view change only, never an undoable edit and never a dirty mark.
 *
 * Only workbooks have the cells these panels list: for a plain CSV tab the
 * scope stays on the sheet and `render` gets no workbook, so the panel can
 * say so instead of showing a list.
 */
export class CellListPanel {
  readonly element: HTMLElement;
  readonly scopeSelect: HTMLSelectElement;
  readonly message: HTMLElement;
  readonly list: HTMLElement;
  private readonly chrome: SidePanelChrome;
  private readonly scopeLabel: HTMLElement;

  constructor(
    private readonly state: AppState,
    private readonly grid: Grid,
    private readonly options: CellListPanelOptions,
  ) {
    this.scopeSelect = el('select', { className: 'comments-scope' });
    this.scopeSelect.append(
      el('option', { text: t('find.scope.sheet'), attrs: { value: 'sheet' } }),
      el('option', { text: t('find.scope.workbook'), attrs: { value: 'workbook' } }),
    );
    this.scopeSelect.addEventListener('change', () => this.render());
    const scopeField = formField(t('find.scope'), this.scopeSelect);
    this.scopeLabel = scopeField.querySelector('label')!;

    this.message = el('p', { className: 'comments-empty', attrs: options.messageAttrs });
    this.list = el('ul', { className: 'comments-list' });

    this.element = el('div', {
      className: `side-panel ${options.className}`,
      attrs: { role: 'complementary', 'aria-label': t(options.titleKey) },
    });
    this.chrome = buildSidePanelChrome(this.element, {
      icon: options.icon,
      title: t(options.titleKey),
      closeLabel: t(options.closeKey),
      onClose: () => this.close(),
    });
    // The scope, the message and any notes take the form layout (D-47,
    // D-48); the list below runs edge to edge, each entry keeping the same
    // inset.
    const controls = el('div', { className: 'form-layout comments-controls' }, [
      scopeField,
      this.message,
      ...(options.notes ?? []),
    ]);
    const body = el('div', { className: 'dialog-body' }, [controls, this.list]);
    this.element.append(this.chrome.heading, body, this.chrome.resizeHandle);
    this.element.hidden = true;
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  open(): void {
    if (this.isOpen) {
      this.render();
      return;
    }
    showDockedPanel(this.element);
    this.render();
  }

  close(): void {
    hideDockedPanel(this.element);
  }

  /** The effective scope (never `workbook` for a plain CSV document). */
  private get scope(): CellListScope {
    return this.scopeSelect.value === 'workbook' && isWorkbook(this.state.activeTab?.doc)
      ? 'workbook'
      : 'sheet';
  }

  /** Re-translate labels (locale change) and re-render (document change). */
  refresh(): void {
    this.chrome.relabel(t(this.options.titleKey), t(this.options.closeKey));
    this.element.setAttribute('aria-label', t(this.options.titleKey));
    this.scopeLabel.textContent = t('find.scope');
    this.scopeSelect.options[0].textContent = t('find.scope.sheet');
    this.scopeSelect.options[1].textContent = t('find.scope.workbook');
    this.render();
  }

  render(): void {
    if (!this.isOpen) {
      return;
    }
    const tab = this.state.activeTab;
    const doc = tab && isWorkbook(tab.doc) ? tab.doc : null;
    this.scopeSelect.disabled = doc === null;
    if (doc === null) {
      this.scopeSelect.value = 'sheet';
    }
    clearChildren(this.list);
    this.options.render(doc, this.scope);
  }

  /**
   * One entry: `target`'s cell reference, with its worksheet's name when the
   * list covers the whole file, over `text`. A screen reader names it with
   * `label.sheet` or `label.workbook` (given `cell`, the worksheet's name as
   * `sheet`, and `label.params`).
   */
  entry(
    target: CellListTarget,
    scope: CellListScope,
    text: string,
    label: { sheet: string; workbook: string; params?: Record<string, string> },
  ): HTMLElement {
    const ref = cellLabel(target.row, target.col);
    const header: Array<Node | string> = [el('span', { className: 'comment-item-ref', text: ref })];
    if (scope === 'workbook') {
      header.push(el('span', { className: 'comment-item-sheet', text: target.sheetName }));
    }
    const item = el(
      'li',
      {
        className: 'comment-item',
        attrs: {
          role: 'button',
          tabindex: '0',
          'aria-label':
            scope === 'workbook'
              ? t(label.workbook, { cell: ref, sheet: target.sheetName, ...label.params })
              : t(label.sheet, { cell: ref, ...label.params }),
        },
      },
      [
        el('div', { className: 'comment-item-header' }, header),
        el('div', { className: 'comment-item-text', text }),
      ],
    );
    const activate = () => this.reveal(target);
    item.addEventListener('click', activate);
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        activate();
      }
    });
    return item;
  }

  /** Select and show `target`'s cell: a view change only, never pushed onto the undo history. */
  private reveal(target: CellListTarget): void {
    const tab = this.state.activeTab;
    if (!tab || !isWorkbook(tab.doc)) {
      return;
    }
    if (tab.doc.activeSheetId !== target.sheetId) {
      this.state.setActiveSheet(tab, target.sheetId);
    }
    this.grid.reveal(target.row, target.col);
  }
}
