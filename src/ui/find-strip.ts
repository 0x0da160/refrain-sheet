// SPDX-License-Identifier: MIT
/**
 * The small find bar above the table (design system D-53): what Ctrl+F
 * opens. A field, where the find is ("3 of 12"), Previous, Next, a button
 * that widens it into the Find and Replace panel for replacing and listing
 * every match, and Close. It narrows nothing: it takes one row above the
 * table.
 *
 * It only draws and reports what is pressed. `FindBar` (`./find-bar.ts`)
 * owns the query, the search and the moves between matches, for this bar
 * and its panel alike, so both always find the same.
 */
import { ChevronDown, ChevronUp, Replace, Search, X, type IconNode } from 'lucide';
import { t } from '../app/i18n';
import type { CompiledQuery } from '../core/search';
import { el, focusOnOpen } from './dom';
import { createIcon } from './icon';
import { isComposingKey } from './ime';

export interface FindStripActions {
  /** The text in the field changed. */
  input(text: string): void;
  /** Enter, Shift+Enter, Next or Previous. */
  next(direction: 1 | -1): void;
  /** Replace and Find All: the panel takes over. */
  expand(): void;
  /** Esc or ×. */
  close(): void;
}

/** What the bar says about the find: nothing yet, no match, a count or a place, or a query that cannot run. */
export type FindStripStatus =
  | { kind: 'empty' | 'none' }
  | { kind: 'total'; total: number }
  | { kind: 'position'; index: number; total: number }
  | { kind: 'invalid'; detail: string };

/**
 * The status for a find: `query` is null with nothing to find; `total` and
 * `current` (-1 before a move) count the stops Next and Previous step
 * through; `detail` is the panel's explanation of a query that cannot run.
 */
export function findStripStatus(
  query: CompiledQuery | null,
  total: number,
  current: number,
  detail: string,
): FindStripStatus {
  if (query === null || (!query.ok && query.error === 'empty')) {
    return { kind: 'empty' };
  }
  if (!query.ok) {
    return { kind: 'invalid', detail };
  }
  if (total === 0) {
    return { kind: 'none' };
  }
  return current >= 0 ? { kind: 'position', index: current + 1, total } : { kind: 'total', total };
}

export class FindStrip {
  readonly element: HTMLElement;
  readonly input: HTMLInputElement;
  private readonly status: HTMLElement;
  /** Buttons named by `key`; `text` also shows the name (a phone shows only the icon). */
  private readonly labels: Array<{ node: HTMLElement; key: string; text?: HTMLElement }> = [];
  private last: FindStripStatus = { kind: 'empty' };
  /** Where the keyboard was before the bar opened: it goes back there on Esc. */
  private returnFocus: HTMLElement | null = null;

  constructor(actions: FindStripActions) {
    this.input = el('input', {
      className: 'find-strip-input',
      attrs: { type: 'text', enterkeyhint: 'search', autocomplete: 'off', spellcheck: 'false' },
    });
    this.status = el('span', { className: 'find-strip-status', attrs: { role: 'status' } });
    const iconButton = (icon: IconNode, key: string, onClick: () => void, className: string) => {
      const node = el('button', {
        className: `panel-button panel-icon-button ${className}`,
        attrs: { type: 'button' },
      });
      node.append(createIcon(icon, 'find-strip-icon', 16));
      node.addEventListener('click', onClick);
      this.labels.push({ node, key });
      return node;
    };
    const moreLabel = el('span', { className: 'find-strip-more-label' });
    const more = el('button', { className: 'panel-button find-strip-more', attrs: { type: 'button' } }, [
      createIcon(Replace, 'find-strip-icon', 16),
      moreLabel,
    ]);
    more.addEventListener('click', () => actions.expand());
    this.labels.push({ node: more, key: 'find.strip.more', text: moreLabel });
    this.element = el('div', { className: 'find-strip', attrs: { role: 'search', hidden: '' } }, [
      createIcon(Search, 'find-strip-search-icon', 16),
      this.input,
      this.status,
      iconButton(ChevronUp, 'find.prev', () => actions.next(-1), 'find-strip-prev'),
      iconButton(ChevronDown, 'find.next', () => actions.next(1), 'find-strip-next'),
      more,
      iconButton(X, 'find.strip.close', () => actions.close(), 'find-strip-close'),
    ]);
    this.input.addEventListener('input', () => actions.input(this.input.value));
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !isComposingKey(event)) {
        event.preventDefault();
        actions.next(event.shiftKey ? -1 : 1);
      }
    });
    this.element.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !isComposingKey(event)) {
        event.preventDefault();
        event.stopPropagation();
        actions.close();
      }
    });
    this.relabel();
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /** Show the bar with `text` in its field, selected, and the keyboard in it. */
  open(text: string): void {
    if (!this.isOpen) {
      const active = document.activeElement;
      this.returnFocus = active instanceof HTMLElement && active !== document.body ? active : null;
    }
    this.element.hidden = false;
    this.input.value = text;
    if (focusOnOpen(this.element, this.input)) {
      this.input.select();
    }
  }

  /** Hide the bar. `restoreFocus` puts the keyboard back where it was when the bar opened. */
  hide(restoreFocus = false): void {
    if (!this.isOpen) {
      return;
    }
    const keyboardHere = this.element.contains(document.activeElement);
    this.element.hidden = true;
    const back = this.returnFocus;
    this.returnFocus = null;
    if (restoreFocus && keyboardHere && back?.isConnected) {
      back.focus({ preventScroll: true });
    }
  }

  show(status: FindStripStatus): void {
    this.last = status;
    this.element.classList.toggle('find-strip-none', status.kind === 'none' || status.kind === 'invalid');
    this.status.title = status.kind === 'invalid' ? status.detail : '';
    this.status.textContent = statusText(status);
  }

  relabel(): void {
    this.input.placeholder = t('find.find');
    this.input.setAttribute('aria-label', t('find.find'));
    this.element.setAttribute('aria-label', t('find.find'));
    for (const { node, key, text } of this.labels) {
      node.setAttribute('aria-label', t(key));
      node.title = t(key);
      if (text) {
        text.textContent = t(key);
      }
    }
    this.show(this.last);
  }
}

function statusText(status: FindStripStatus): string {
  switch (status.kind) {
    case 'empty':
      return '';
    case 'none':
      return t('find.none');
    case 'invalid':
      return t('find.strip.invalid');
    case 'total':
      return t('find.strip.total', { total: status.total });
    case 'position':
      return t('find.strip.position', { index: status.index, total: status.total });
  }
}
