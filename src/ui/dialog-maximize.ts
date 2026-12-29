// SPDX-License-Identifier: MIT
/**
 * The button in a dialog's title bar that makes it fill the window, and puts
 * it back where it was (design system D-90). A maximized dialog is
 * `dialog[data-maximized]` in `design-system/app/css/components/dialog.css`.
 */
import { Maximize2, Minimize2 } from 'lucide';
import { t } from '../app/i18n';
import { iconButton, nameIconButton, setButtonIcon } from './components/button';

export function maximizeButton(dialog: HTMLElement): HTMLButtonElement {
  /** Where the user had moved it to and the size they gave it, while it is maximized. */
  let placed = '';
  const button = iconButton({
    label: t('dialog.maximize'),
    icon: Maximize2,
    small: true,
    className: 'dialog-maximize',
    onClick: () => {
      const maximize = dialog.dataset.maximized === undefined;
      if (maximize) {
        placed = dialog.dataset.dragResized === undefined ? '' : dialog.style.cssText;
        dialog.style.cssText = '';
        dialog.dataset.maximized = 'true';
      } else {
        delete dialog.dataset.maximized;
        dialog.style.cssText = placed;
      }
      setButtonIcon(button, maximize ? Minimize2 : Maximize2);
      nameIconButton(button, t(maximize ? 'dialog.restoreSize' : 'dialog.maximize'));
    },
  });
  return button;
}
