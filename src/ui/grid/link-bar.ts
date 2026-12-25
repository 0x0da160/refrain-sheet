// SPDX-License-Identifier: MIT
/**
 * The small bar beside the active cell when it has a link (Insert > Cell or Object Link) or
 * its formula makes one (`HYPERLINK`): what `../link-tools.ts` has for it. The
 * one of a formula has no buttons: it is changed in the formula.
 *
 * Not while a cell is typed into (`.cell-editor ~ .cell-link-bar` in
 * grid.css), while cells are being selected with the pointer, or while the
 * selection is more than the one cell. A press on it leaves the keyboard on
 * the grid; from the keyboard the same commands are in the menus.
 */
import { getLocale, t } from '../../app/i18n';
import type { Tab } from '../../app/state';
import { goalAt, linkAt } from '../../app/state/links';
import { type LinkGoal, sameGoal } from '../../core/workbook/sheet/links';
import { clearChildren, el } from '../dom';
import { linkTools } from '../link-tools';
import { oneSelectedCell, placeBesideCell } from './beside-cell';
import type { GridCore } from './core';

export class LinkBar {
  readonly element: HTMLElement;
  /** What the bar was filled for; the same again only places it. */
  private filled: { link: LinkGoal; doc: unknown; editable: boolean; locale: string } | null = null;

  constructor(private readonly core: GridCore) {
    this.element = el('div', { className: 'floating-bar cell-link-bar', attrs: { role: 'toolbar' } });
    this.element.hidden = true;
    // A press or key here is the bar's: it selects no cell and starts no edit.
    for (const type of ['pointerdown', 'mousedown', 'dblclick', 'contextmenu', 'keydown']) {
      this.element.addEventListener(type, (event) => event.stopPropagation());
    }
    this.element.addEventListener('mousedown', (event) => event.preventDefault());
  }

  /** Show the bar for the selected cell, put it where that cell now is, or hide it. */
  refresh(tab: Tab | null): void {
    const cell = tab && oneSelectedCell(this.core, tab);
    const link = cell && goalAt(tab, tab.selection!.row, tab.selection!.col);
    this.element.hidden = !link;
    if (!link) {
      return;
    }
    const { doc, readOnly, selection } = tab;
    const editable = !readOnly && linkAt(tab, selection!.row, selection!.col) !== null;
    const [locale, was] = [getLocale(), this.filled];
    const isSame = was !== null && sameGoal(was.link, link) && was.doc === doc;
    if (!isSame || was.editable !== editable || was.locale !== locale) {
      this.filled = { link, doc, editable, locale };
      this.fill(link, editable);
    }
    placeBesideCell(this.core, this.element, cell);
  }

  private fill(link: LinkGoal, editable: boolean): void {
    clearChildren(this.element);
    this.element.setAttribute('aria-label', t('linkBar.label'));
    const tools = linkTools(link, editable, (command) => void this.core.commands.run(command));
    this.element.append(...tools);
  }
}
