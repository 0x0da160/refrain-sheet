// SPDX-License-Identifier: MIT
import { el } from '../dom';

/**
 * A part of a page that folds behind its title; what it holds goes in
 * `body`. Native `<details>`, so the keyboard and screen readers have it as
 * it is. The chevron is the design system's
 * (`design-system/v2/app/css/components/disclosure.css`).
 */
export function disclosure(
  title: string,
  options: { className?: string; open?: boolean; children?: Node[] } = {},
): { element: HTMLDetailsElement; body: HTMLElement } {
  const body = el('div', { className: 'disclosure-body' }, options.children);
  const element = el('details', { className: options.className }, [el('summary', { text: title }), body]);
  element.open = options.open ?? false;
  return { element, body };
}
