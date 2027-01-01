// SPDX-License-Identifier: MIT
/**
 * Every button of the app is made here (design system D-79; ESLint rejects
 * `el('button', …)` anywhere else), so each is one of the kinds the design
 * system has:
 *
 * - {@link textButton}: an action in words, in a dialog, a panel, a small
 *   window or a banner.
 * - {@link iconButton}: an icon alone, named by the app's tooltip.
 * - {@link barButton}: words on a bar round the sheet.
 * - {@link linkButton}: words in running text or a table that open something.
 * - {@link partButton}: a pressable part that is not a button to look at (an
 *   item of a menu, a tab, a color, a handle on the sheet).
 *
 * Their styles are `design-system/app/css/components/button.css`.
 */
import type { IconNode } from 'lucide';
import { el, type ElOptions } from '../dom';
import { createIcon } from '../icon';

interface CommonOptions {
  /** A name for the screen's own layout rules, or to find the button by. Never its look. */
  className?: string;
  attrs?: Record<string, string>;
  onClick?: (event: MouseEvent) => void;
}

interface WordsOptions extends CommonOptions {
  /** What it does, set as text. */
  label: string;
  icon?: IconNode;
}

export interface TextButtonOptions extends WordsOptions {
  /** The one that commits; at most one in a view (D-49). */
  primary?: boolean;
  /** The height of a bar's controls, for a button in a bar or a banner. */
  small?: boolean;
}

export interface IconButtonOptions extends CommonOptions {
  /** Its accessible name. */
  label: string;
  /** One of the app's icons, or a drawing of the same size. */
  icon: IconNode | SVGElement;
  /** 24px instead of 28px: inside a row, a tab, a title or a message. */
  small?: boolean;
  /** What the tooltip says when it is shorter than the name ("Up" on "Up: Sheet 2"). */
  tooltip?: string;
}

function make(kind: string, options: CommonOptions, children: Node[]): HTMLButtonElement {
  const node = el(
    'button',
    {
      className: options.className ? `${kind} ${options.className}` : kind,
      attrs: { type: 'button', ...options.attrs },
    },
    children,
  );
  if (options.onClick) {
    node.addEventListener('click', options.onClick);
  }
  return node;
}

function words({ label, icon }: WordsOptions): Node[] {
  return [
    ...(icon ? [createIcon(icon, '', 16)] : []),
    el('span', { className: 'button-label', text: label }),
  ];
}

export function textButton(options: TextButtonOptions): HTMLButtonElement {
  const kind = `button${options.small ? ' button-small' : ''}${options.primary ? ' primary' : ''}`;
  return make(kind, options, words(options));
}

export function barButton(options: WordsOptions): HTMLButtonElement {
  return make('bar-button', options, words(options));
}

export function linkButton(options: WordsOptions): HTMLButtonElement {
  return make('link-button', options, words(options));
}

export function iconButton(options: IconButtonOptions): HTMLButtonElement {
  const { icon, small } = options;
  const node = make(small ? 'icon-button icon-button-small' : 'icon-button', options, [
    icon instanceof SVGElement ? icon : createIcon(icon, '', small ? 14 : 16),
  ]);
  nameIconButton(node, options.label, options.tooltip);
  return node;
}

/** Names an {@link iconButton} again, after a change of language or of what it does. */
export function nameIconButton(node: HTMLButtonElement, label: string, tooltip = label): void {
  node.setAttribute('aria-label', label);
  node.dataset.tooltip = tooltip;
}

/**
 * What a button does when its work ends later: a press made while the last
 * one's work is not done does nothing, so a double click neither writes a file
 * twice nor asks twice. `work` runs inside the press, as a file picker needs.
 */
export function oneAtATime<A extends unknown[]>(
  work: (...given: A) => Promise<unknown>,
): (...given: A) => void {
  let isWorking = false;
  return (...given) => {
    if (isWorking) {
      return;
    }
    isWorking = true;
    void work(...given).finally(() => {
      isWorking = false;
    });
  };
}

/** Shows another icon in an {@link iconButton}. */
export function setButtonIcon(node: HTMLButtonElement, icon: IconNode): void {
  const size = node.classList.contains('icon-button-small') ? 14 : 16;
  node.querySelector('.ui-icon')?.replaceWith(createIcon(icon, '', size));
}

/** Puts other words on a button that has words. */
export function setButtonLabel(node: HTMLButtonElement, label: string): void {
  const text = node.querySelector<HTMLElement>('.button-label');
  if (text) {
    text.textContent = label;
  }
}

/** The parts a person presses that have a look of their own. */
export type ButtonPart =
  // Items, tabs and choices (menu.css, tab.css, choice.css, select.css)
  | 'menu-item'
  | 'item'
  | 'tab'
  | 'sheet-folder-header'
  | 'choice'
  | 'searchable-select-button'
  | 'tool-row-name'
  | 'finding-row'
  // Colors (color-picker.css)
  | 'color-swatch'
  | 'form-swatch'
  // The phone's own bars and lists (action-bar.css, mobile-layout.css, formula-bar.css)
  | 'action-bar-button'
  | 'formula-bar-action'
  // Handles drawn on the sheet (grid.css)
  | 'vcell'
  | 'filter-indicator'
  | 'header-filter-button'
  | 'cell-list-button'
  | 'head-insert'
  | 'head-hidden'
  | 'group-button'
  | 'sheet-grid-add';

export function partButton(
  part: ButtonPart,
  options: ElOptions = {},
  children: Array<Node | string> = [],
): HTMLButtonElement {
  return el(
    'button',
    {
      ...options,
      className: options.className ? `${part} ${options.className}` : part,
      attrs: { type: 'button', ...options.attrs },
    },
    children,
  );
}
