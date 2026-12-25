// SPDX-License-Identifier: MIT
/**
 * What the data-validation rule of the selected cell shows beside it: a
 * button for the values it lists, and the message the rule has for whoever
 * fills in the cell. The button is for the pointer; Alt+Down opens the list
 * from the keyboard (`Navigator`), and typing narrows it.
 */
import { ChevronDown } from 'lucide';
import { t } from '../../app/i18n';
import type { Tab } from '../../app/state';
import { hasChoices, type Message } from '../../core/workbook/validation/rule';
import { oneSelectedCell, placeBesideCell, putAt, viewOf } from './beside-cell';
import { partButton } from '../components/button';
import { el } from '../dom';
import { createIcon } from '../icon';
import type { GridCore } from './core';

export class RuleMarks {
  readonly button: HTMLButtonElement;
  readonly note: HTMLElement;
  private shown: Message | null = null;

  constructor(private readonly core: GridCore) {
    this.button = partButton('cell-list-button', {
      attrs: { tabindex: '-1', 'aria-haspopup': 'listbox', hidden: '' },
    });
    this.button.append(createIcon(ChevronDown, 'header-filter-icon', 12));
    // A press here is the button's: it selects no cell and starts no edit.
    for (const type of ['pointerdown', 'mousedown', 'dblclick', 'contextmenu']) {
      this.button.addEventListener(type, (event) => event.stopPropagation());
    }
    this.button.addEventListener('mousedown', (event) => event.preventDefault());
    this.button.addEventListener('click', () => {
      const tab = core.state.activeTab;
      if (tab) this.openList(tab);
    });
    this.note = el('div', { className: 'cell-rule-note', attrs: { role: 'status', hidden: '' } });
  }

  /** Show them for the selected cell, put them where that cell now is, or hide them. */
  refresh(tab: Tab | null): void {
    const cell = tab && oneSelectedCell(this.core, tab);
    const { row, col } = tab?.selection ?? { row: -1, col: -1 };
    const own = cell && this.core.commands.validationAt(tab, row, col);
    this.button.hidden = !own || own.hidesList === true || !hasChoices(own.rule);
    this.note.hidden = !own?.prompt;
    if (!own) {
      return;
    }
    if (!this.button.hidden) {
      const label = t('dialog.dataValidation.pickerLabel');
      this.button.setAttribute('aria-label', label);
      this.button.dataset.tooltip = label;
      this.placeButton(cell);
    }
    if (own.prompt) {
      this.fill(own.prompt);
      placeBesideCell(this.core, this.note, cell, [this.core.linkBar.element]);
    }
  }

  /** Open the list of the selected cell; false when it has none. */
  openList(tab: Tab): boolean {
    const { row, col } = tab.selection ?? { row: -1, col: -1 };
    if (!this.core.commands.validationChoices(tab, row, col)) {
      return false;
    }
    this.core.editing.openList(tab, row, col);
    return true;
  }

  private fill(message: Message): void {
    if (this.shown === message) {
      return;
    }
    this.shown = message;
    const { title, text } = message;
    this.note.replaceChildren(
      ...(title ? [el('strong', { text: title })] : []),
      ...(text ? [el('p', { text })] : []),
    );
  }

  /** Beside the right edge of `cell`, or inside it at the end of the worksheet or the view. */
  private placeButton(cell: HTMLElement): void {
    const at = cell.getBoundingClientRect();
    const view = viewOf(this.core);
    const { offsetWidth: width, offsetHeight: height } = this.button;
    const isInside = at.right + width > Math.min(view.right, this.core.canvas.getBoundingClientRect().right);
    putAt(
      this.core,
      this.button,
      isInside ? Math.min(at.right, view.right) - width : at.right + 1,
      at.top + (at.height - height) / 2,
    );
  }
}
