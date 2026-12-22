// SPDX-License-Identifier: MIT
/** The Undo button of a toast that reports a large change (design system D-66). */
import { t } from '../../app/i18n';
import type { AppState, Tab } from '../../app/state';
import { shortcutLabel } from '../menu-bar/menus';
import type { ToastAction } from '../toasts';

/**
 * A button that undoes `tab`'s latest change, the one the toast is about. It
 * applies until something else is done: another edit, an undo by other means,
 * a save (which clears the history), or another file in front.
 */
export function undoAction(state: AppState, tab: Tab, afterwards: () => void): ToastAction {
  const change = tab.history.latest;
  return {
    label: t('menu.edit.undo'),
    title: shortcutLabel('Ctrl+Z'),
    applies: () => change !== null && state.activeTab === tab && tab.history.latest === change,
    run: () => {
      state.undo(tab);
      afterwards();
    },
  };
}
