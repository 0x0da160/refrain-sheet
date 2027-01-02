// SPDX-License-Identifier: MIT
/**
 * The phone's bottom action bar (design system D-56), where the thumb
 * reaches when the phone is held in one hand: Check (the status bar's own
 * button makes way at this width, D-111), Type (start typing in the selected
 * cell, or in the text of a text sheet), Format and Insert (All Actions
 * opened on that menu), and All Actions. Undo and Redo are in the toolbar.
 * Desktop-width CSS hides the bar; the menu bar is there instead. With no
 * file open (the home screen), only All Actions can be pressed: Format and
 * Insert have nothing to act on. All Actions has a bar like it under its list,
 * where the icon it was opened from closes it (D-121).
 */
import { LayoutGrid, Paintbrush, PencilLine, ShieldCheck, SquarePlus, Undo2, type IconNode } from 'lucide';
import type { Commands } from '../../app/commands';
import { isCommandAvailable } from '../../app/edition';
import { t } from '../../app/i18n';
import { el } from '../dom';
import { createIcon } from '../icon';
import type { AllActions } from './all-actions';
import { partButton } from '../components/button';

/** What the bar asks of the rest of the app. */
export interface ActionBarHost {
  /** Start typing in the active sheet: the selected cell, or the text. */
  startTyping: () => void;
  /** Whether there is a sheet to type in. */
  canStartTyping: () => boolean;
  /** Whether a file is open, so Format and Insert have something to act on. */
  hasDocument: () => boolean;
  /** The list the last three icons open. */
  allActions: Pick<AllActions, 'open' | 'close' | 'openedOn'>;
}

interface BarAction {
  id: string;
  labelKey: string;
  icon: IconNode;
  run: () => void;
  /** What All Actions is opened on, for an icon that opens it. */
  opens?: string;
  enabled?: () => boolean;
}

/** What the bar starts with: Check, or Undo in an edition without it. */
function firstAction(commands: Commands): BarAction {
  const command = isCommandAvailable('file.check') ? 'file.check' : 'edit.undo';
  return {
    ...(command === 'file.check'
      ? { id: 'check', labelKey: 'actionBar.check', icon: ShieldCheck }
      : { id: 'undo', labelKey: 'actionBar.undo', icon: Undo2 }),
    run: () => void commands.run(command),
    enabled: () => commands.isEnabled(command),
  };
}

export class ActionBar {
  readonly element: HTMLElement;
  private readonly actions: BarAction[];
  private readonly buttons: HTMLButtonElement[];
  private readonly allActions: ActionBarHost['allActions'];

  constructor(commands: Commands, host: ActionBarHost) {
    const { allActions } = host;
    this.allActions = allActions;
    /** Opens the list, turns it to another menu, or closes it when it is open on this one. */
    const opening = (menu?: string): Pick<BarAction, 'opens' | 'run'> => ({
      opens: menu ?? 'all',
      run: () => (allActions.openedOn === (menu ?? 'all') ? allActions.close() : allActions.open({ menu })),
    });
    this.actions = [
      firstAction(commands),
      {
        id: 'type',
        labelKey: 'actionBar.type',
        icon: PencilLine,
        run: host.startTyping,
        enabled: host.canStartTyping,
      },
      {
        id: 'format',
        labelKey: 'actionBar.format',
        icon: Paintbrush,
        ...opening('menu.format'),
        enabled: host.hasDocument,
      },
      {
        id: 'insert',
        labelKey: 'actionBar.insert',
        icon: SquarePlus,
        ...opening('menu.insert'),
        enabled: host.hasDocument,
      },
      { id: 'all', labelKey: 'actionBar.all', icon: LayoutGrid, ...opening() },
    ];
    this.buttons = this.actions.map((action) => {
      const button = partButton('action-bar-button', { attrs: { 'data-action': action.id } }, [
        createIcon(action.icon, 'action-bar-icon', 22),
        el('span', { className: 'action-bar-label' }),
      ]);
      // Typing keeps the keyboard where the bar sends it; a press must not take it first.
      button.addEventListener('mousedown', (event) => event.preventDefault());
      button.addEventListener('click', () => {
        // Check and Type are for the sheet the list covers.
        if (!action.opens) allActions.close();
        action.run();
      });
      return button;
    });
    this.element = el('nav', { className: 'action-bar' }, this.buttons);
    this.render();
  }

  /** Labels in the current language, and which actions can be used now. */
  render(): void {
    this.element.setAttribute('aria-label', t('actionBar.label'));
    this.actions.forEach((action, i) => {
      const button = this.buttons[i];
      const label = button.querySelector('.action-bar-label');
      if (label) label.textContent = t(action.labelKey);
      button.disabled = action.enabled ? !action.enabled() : false;
      if (action.opens) {
        button.setAttribute('aria-expanded', String(this.allActions.openedOn === action.opens));
      }
    });
  }
}
