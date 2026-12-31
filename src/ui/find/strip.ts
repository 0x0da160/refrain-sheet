// SPDX-License-Identifier: MIT
/**
 * The small find bar above the table (design system D-53): what Ctrl+F
 * opens. A field, where the find is ("3 of 12"), Previous, Next, a button
 * that widens it into the Find and Replace panel for replacing and listing
 * every match, and Close. It narrows nothing: it takes one row above the
 * table.
 *
 * It only draws and reports what is pressed. `FindBar` (`./bar.ts`)
 * owns the query, the search and the moves between matches, for this bar
 * and its panel alike, so both always find the same.
 */
import { ChevronDown, ChevronUp, Replace, X, type IconNode } from 'lucide';
import { pct } from '../../app/commands/shared';
import { t } from '../../app/i18n';
import type { CompiledQuery } from '../../core/search';
import type { Scan, SearchCount } from '../../core/search-run';
import { el, focusOnOpen, setText } from '../dom';
import { isComposingKey } from '../ime';
import { barButton, iconButton, nameIconButton, setButtonLabel } from '../components/button';
import { searchField } from '../components/search-field';
import { setTooltip } from '../tooltip';
import { number } from './words';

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

/** What the bar says about the find: nothing yet, no match, how far it is, a count or a place, or a query that cannot run. */
export type FindStripStatus =
  | { kind: 'empty' | 'none' }
  | { kind: 'reading'; percent: number }
  | { kind: 'total'; total: number }
  | { kind: 'position'; index: number; total: number }
  | { kind: 'partial'; total: number; detail: string }
  | { kind: 'invalid'; detail: string };

/**
 * The status for a find: `scan` is null while nothing is searched, and its
 * stops are what Next and Previous step through. `index` is the one last gone
 * to (-1 before a move). `detail` is the panel's explanation of a query that
 * cannot run, or of a search that ended early.
 */
export function findStripStatus(
  query: CompiledQuery,
  scan: Scan<SearchCount> | null,
  index: number,
  detail: string,
): FindStripStatus {
  if (!query.ok) {
    return query.error === 'empty' ? { kind: 'empty' } : { kind: 'invalid', detail };
  }
  if (!scan) {
    return { kind: 'empty' };
  }
  if (!scan.complete) {
    return scan.why === 'reading'
      ? { kind: 'reading', percent: pct(scan.rowsRead, scan.rows) }
      : { kind: 'partial', total: scan.partial.stops, detail };
  }
  const total = scan.value.stops;
  if (total === 0) {
    return { kind: 'none' };
  }
  return index >= 0 ? { kind: 'position', index: index + 1, total } : { kind: 'total', total };
}

export class FindStrip {
  readonly element: HTMLElement;
  readonly input: HTMLInputElement;
  private readonly status: HTMLElement;
  /** How far a long search is. Beside the status, not in it: a screen reader would read every change of it out. */
  private readonly percent = el('span', { className: 'find-strip-percent' });
  /** Buttons named by `key`; one with words shows the name too (a phone shows only its icon). */
  private readonly labels: Array<{ node: HTMLButtonElement; key: string }> = [];
  private last: FindStripStatus = { kind: 'empty' };
  /** Where the keyboard was before the bar opened: it goes back there on Esc. */
  private returnFocus: HTMLElement | null = null;

  constructor(actions: FindStripActions) {
    const { element: field, input } = searchField({
      label: t('find.find'),
      className: 'search-field-bar find-strip-field',
      attrs: { type: 'text' },
    });
    input.classList.add('find-strip-input');
    this.input = input;
    this.status = el('span', { className: 'find-strip-status', attrs: { role: 'status' } });
    field.append(this.status, this.percent);
    const named = (node: HTMLButtonElement, key: string): HTMLButtonElement => {
      this.labels.push({ node, key });
      return node;
    };
    const tool = (icon: IconNode, key: string, onClick: () => void, className: string) =>
      named(iconButton({ label: '', icon, className, onClick }), key);
    this.element = el('div', { className: 'find-strip', attrs: { role: 'search', hidden: '' } }, [
      field,
      tool(ChevronUp, 'find.prev', () => actions.next(-1), 'find-strip-prev'),
      tool(ChevronDown, 'find.next', () => actions.next(1), 'find-strip-next'),
      named(
        barButton({
          label: '',
          icon: Replace,
          className: 'find-strip-more',
          onClick: () => actions.expand(),
        }),
        'find.strip.more',
      ),
      tool(X, 'find.strip.close', () => actions.close(), 'find-strip-close'),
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
    this.element.classList.toggle('find-strip-partial', status.kind === 'partial');
    setTooltip(this.status, 'detail' in status ? status.detail : '');
    setText(this.status, statusText(status));
    this.percent.textContent = status.kind === 'reading' ? `${status.percent}%` : '';
  }

  relabel(): void {
    this.input.placeholder = t('find.find');
    this.input.setAttribute('aria-label', t('find.find'));
    this.element.setAttribute('aria-label', t('find.find'));
    for (const { node, key } of this.labels) {
      nameIconButton(node, t(key));
      setButtonLabel(node, t(key));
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
    case 'reading':
      return t('find.searching');
    case 'total':
      return t('find.strip.total', { total: number(status.total) });
    case 'partial':
      return t('find.strip.soFar', { total: number(status.total) });
    case 'position':
      return t('find.strip.position', { index: number(status.index), total: number(status.total) });
  }
}
