// SPDX-License-Identifier: MIT
/**
 * A banner above the sheet: what is true of the whole file, and one thing to
 * do about it (design system D-57, D-79). It stays until it no longer
 * applies or, with `onClose`, until the person closes it. Styles: `.banner`
 * in `design-system/v2/app/css/components/banner.css`.
 */
import { X, type IconNode } from 'lucide';
import { el } from '../dom';
import { createIcon } from '../icon';
import { iconButton, nameIconButton, setButtonLabel, textButton } from './button';

export interface BannerOptions {
  className: string;
  icon: IconNode;
  /** `warning`: something to look at before going on. */
  kind?: 'info' | 'warning';
  actionIcon: IconNode;
  onAction: () => void;
  /** Gives the banner its ×. */
  onClose?: () => void;
}

export interface BannerText {
  title: string;
  hint: string;
  action: string;
  /** What the action does, in its tooltip. */
  actionTitle: string;
  /** The name of the ×. */
  close?: string;
}

export interface Banner {
  element: HTMLElement;
  /** Holds {@link BannerText.hint}; a caller may put formatted text in it. */
  hint: HTMLElement;
  action: HTMLButtonElement;
  /** Shows the banner with `text`, or hides it with null. */
  show(text: BannerText | null): void;
}

export function buildBanner(options: BannerOptions): Banner {
  const title = el('span', { className: 'banner-title' });
  const hint = el('span', { className: 'banner-hint' });
  const action = textButton({
    label: '',
    icon: options.actionIcon,
    small: true,
    className: 'banner-action',
    onClick: options.onAction,
  });
  const close = options.onClose
    ? iconButton({ label: '', icon: X, small: true, className: 'banner-close', onClick: options.onClose })
    : null;
  const kind = options.kind === 'warning' ? ' banner-warning' : '';
  const element = el(
    'div',
    { className: `banner${kind} ${options.className}`, attrs: { hidden: '', role: 'region' } },
    [
      createIcon(options.icon, 'banner-icon', 16),
      el('span', { className: 'banner-text' }, [title, hint]),
      action,
      ...(close ? [close] : []),
    ],
  );
  return {
    element,
    hint,
    action,
    show(text) {
      element.hidden = text === null;
      if (text === null) {
        return;
      }
      title.textContent = text.title;
      hint.textContent = text.hint;
      element.setAttribute('aria-label', text.title);
      setButtonLabel(action, text.action);
      action.dataset.tooltip = text.actionTitle;
      if (close) {
        nameIconButton(close, text.close ?? '');
      }
    },
  };
}
