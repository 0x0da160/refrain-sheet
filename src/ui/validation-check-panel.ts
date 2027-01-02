// SPDX-License-Identifier: MIT
import { ListChecks } from 'lucide';
import type { AppState } from '../app/state';
import { t } from '../app/i18n';
import { checkValidations, MAX_VALIDATION_ISSUES } from '../core/workbook/validation/scan';
import type { RsfDocument } from '../core/rsf/document';
import { CellListPanel, type CellListScope } from './cell/list-panel';
import { el } from './dom';
import { tFormatted } from './formatted-text';
import type { Grid } from './grid';
import { listInParts } from './list-in-parts';

/** The longest cell value an entry shows before cutting it off with "…". */
const MAX_SHOWN_VALUE = 80;

/**
 * Data > Check Values > Check Cells…: every cell whose formula ends in an
 * error or whose value breaks its data-validation rule (`checkValidations`,
 * `src/core/workbook/validation/scan.ts`), on the active worksheet or across
 * the file. A `CellListPanel` like the Comments
 * panel: a dockable side panel created once and opened/closed, closed only
 * from its header ×, and re-checked whenever the document changes, so a
 * fixed cell drops off the list as soon as it is fixed.
 *
 * Clicking an entry selects and reveals its cell (switching worksheets
 * first); that is a view change only, never an undoable edit.
 */
export class ValidationCheckPanel {
  private readonly panel: CellListPanel;
  private readonly note: HTMLElement;

  constructor(state: AppState, grid: Grid) {
    this.note = el('p', { className: 'dialog-note' });
    this.panel = new CellListPanel(state, grid, {
      className: 'comments-panel validation-check-panel',
      icon: ListChecks,
      titleKey: 'panel.checkData.title',
      closeKey: 'panel.checkData.close',
      messageAttrs: { role: 'status' },
      notes: [this.note],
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

  /** Re-translate labels (locale change) and re-check (document change). */
  refresh(): void {
    this.panel.refresh();
  }

  render(): void {
    this.panel.render();
  }

  private fill(doc: RsfDocument | null, scope: CellListScope): void {
    const { message, list } = this.panel;
    this.note.textContent = '';
    if (doc === null) {
      message.textContent = t('panel.checkData.csvOnly');
      return;
    }
    const sheets = scope === 'workbook' ? doc.sheets : [doc.activeSheet];
    if (sheets.every((sheet) => sheet.validations.length === 0 && sheet.countFormulaCells() === 0)) {
      message.replaceChildren(tFormatted('panel.checkData.noRules'));
      return;
    }
    const { issues, truncated } = checkValidations(doc, sheets);
    message.textContent =
      issues.length === 0 ? t('panel.checkData.allValid') : t('panel.checkData.count', { n: issues.length });
    listInParts(list, issues, (issue) => {
      const reason = t(`validation.problem.${issue.problem}`);
      const shown =
        issue.value.length > MAX_SHOWN_VALUE ? `${issue.value.slice(0, MAX_SHOWN_VALUE)}…` : issue.value;
      const text = issue.value === '' ? reason : t('panel.checkData.entry', { value: shown, reason });
      return this.panel.entry(issue, scope, text, {
        sheet: 'panel.checkData.jumpTo',
        workbook: 'panel.checkData.jumpToSheet',
        params: { reason },
      });
    });
    if (truncated) {
      this.note.textContent = t('panel.checkData.truncated', { n: MAX_VALIDATION_ISSUES });
    }
  }
}
