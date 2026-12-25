// SPDX-License-Identifier: MIT
/**
 * The small bar beside the active cell when it has a link (Insert > Cell
 * Link) or its formula makes one (`HYPERLINK`): where the link leads, which a
 * press follows, and buttons to change it and to take it off, but for the one
 * of a formula, which is changed in the formula. The address is shown as the file has it, so a
 * person sees where a press goes before it does; one that is not followed
 * (`openableAddress`) is text to read only.
 *
 * Not while a cell is typed into (`.cell-editor ~ .cell-link-bar` in
 * grid.css), while cells are being selected with the pointer, or while the
 * selection is more than the one cell. A press on it leaves the keyboard on
 * the grid; from the keyboard the same commands are in the menus.
 */
import { Pencil, Unlink } from 'lucide';
import { getLocale, t } from '../../app/i18n';
import type { Tab } from '../../app/state';
import { goalAt, linkAt } from '../../app/state/links';
import { linkPlace, openableAddress, shownTarget } from '../../core/link-target';
import { type LinkGoal, sameGoal } from '../../core/workbook/sheet/links';
import { noteInvoker } from '../anchored-popover';
import { iconButton, linkButton } from '../components/button';
import { clearChildren, el } from '../dom';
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
    this.element.append(this.goal(link));
    if (editable) {
      this.element.append(
        iconButton({ label: t('linkBar.edit'), icon: Pencil, onClick: (event) => this.edit(event) }),
        iconButton({
          label: t('linkBar.remove'),
          icon: Unlink,
          onClick: () => this.run('insert.removeLink'),
        }),
      );
    }
  }

  /** Edit the link in a popover under the button, where the bar and the cell stay in sight. */
  private edit(event: MouseEvent): void {
    const anchor = event.currentTarget as HTMLElement;
    noteInvoker({ kind: 'below', rect: anchor.getBoundingClientRect(), anchor });
    this.run('insert.link');
  }

  private run(command: 'insert.link' | 'insert.openLink' | 'insert.removeLink'): void {
    void this.core.commands.run(command);
  }

  /** Where the link leads: an address or a place to press, or text when it is not followed. */
  private goal({ target }: LinkGoal): HTMLElement {
    const text = shownTarget(target);
    const attrs = { 'data-tooltip': text };
    if (linkPlace(target)) {
      const className = 'cell-link-goal';
      return linkButton({ label: text, className, attrs, onClick: () => this.run('insert.openLink') });
    }
    const href = openableAddress(target);
    if (href === null) {
      return el('span', { className: 'cell-link-goal dialog-note', text, attrs });
    }
    return el('a', {
      className: 'cell-link-goal dialog-link',
      text,
      attrs: { ...attrs, href, target: '_blank', rel: 'noopener noreferrer' },
    });
  }
}
