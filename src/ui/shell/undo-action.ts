// SPDX-License-Identifier: MIT
/** The button of a toast that reports a change (design system D-66): Undo, or a step that goes on from it. */
import { t } from '../../app/i18n';
import type { NoticeStep } from '../../app/commands/cell-hints';
import type { AppState, Tab } from '../../app/state';
import { shortcutLabel } from '../menu-bar/menus';
import type { ToastAction } from '../toasts';

/**
 * A button that undoes `tab`'s latest change, the one the toast is about, or does what `instead` says. It
 * applies until something else is done: another edit, an undo by other means,
 * or another file in front. A save leaves it, as Undo reaches past one.
 */
export function undoAction(
  state: AppState,
  tab: Tab,
  afterwards: () => void,
  instead?: NoticeStep,
): ToastAction {
  const change = tab.history.latest;
  return {
    label: instead?.label ?? t('menu.edit.undo'),
    title: instead ? undefined : shortcutLabel('Ctrl+Z'),
    applies: () => change !== null && state.activeTab === tab && tab.history.latest === change,
    run: () => {
      if (instead) {
        instead.run();
      } else {
        state.undo(tab);
      }
      afterwards();
    },
  };
}
