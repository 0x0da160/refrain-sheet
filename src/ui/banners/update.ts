// SPDX-License-Identifier: MIT
/**
 * The hosted build's "a new version is ready" notice. Unlike a toast it does
 * not time out: it stays until the person acts on it or dismisses it. The shell
 * decides what the action does (see shell/update-flow.ts); this only shows it.
 */
import { RefreshCw, X } from 'lucide';
import { t } from '../../app/i18n';
import { iconButton, nameIconButton, setButtonLabel, textButton } from '../components/button';
import { el } from '../dom';
import { createIcon } from '../icon';

export class UpdateBanner {
  readonly element: HTMLElement;
  private readonly message: HTMLElement;
  private readonly action: HTMLButtonElement;
  private readonly dismiss: HTMLButtonElement;

  constructor(onAction: () => void) {
    this.message = el('span', { className: 'toast-message' });
    this.action = textButton({ label: '', small: true, onClick: onAction });
    this.dismiss = iconButton({ label: '', icon: X, small: true, onClick: () => this.hide() });
    this.element = el('div', { className: 'toast update-banner', attrs: { role: 'status' } }, [
      createIcon(RefreshCw, 'toast-icon', 16),
      this.message,
      this.action,
      this.dismiss,
    ]);
    this.element.hidden = true;
  }

  /** Shows `text` with the reload action. Calling it again replaces the text. */
  show(text: string): void {
    this.message.textContent = text;
    setButtonLabel(this.action, t('update.reload'));
    nameIconButton(this.dismiss, t('toast.close'));
    this.element.hidden = false;
  }

  hide(): void {
    this.element.hidden = true;
  }
}
