// SPDX-License-Identifier: MIT
/**
 * A row of a list of what was found (design system D-107): a sign of its kind,
 * what it is about, how much of it there is, and what is so about it. A press
 * shows only its places, and opens what to do about it under it, or goes to
 * where it is dealt with (D-111); one that no place shows is text. Styles:
 * `.finding-row` in `design-system/app/css/components/list.css`.
 */
import { ChevronRight } from 'lucide';
import { el } from '../dom';
import { createIcon } from '../icon';
import { partButton } from './button';

export interface FindingRowOptions {
  /** Finds the row again after the list is drawn anew. */
  id: string;
  sign: Node | null;
  name: string;
  amount: string;
  detail: string;
  /** Whether only its places are shown. Null for a row that leads somewhere else, which an arrow at its end says. */
  isPressed: boolean | null;
  /** Null for a row that leads nowhere. */
  onPress: (() => void) | null;
  /** A small button at the end of the row. */
  tool?: HTMLElement | null;
  /** What is under it while it is pressed. */
  more?: Node[];
}

export function findingRow(options: FindingRowOptions): HTMLLIElement {
  const { id, sign, name, amount, detail, isPressed, onPress, tool, more = [] } = options;
  const part = (className: string, text: string): HTMLElement[] =>
    text === '' ? [] : [el('span', { className, text })];
  const words = [
    el('span', { className: 'finding-row-sign' }, sign ? [sign] : []),
    ...part('finding-row-name', name),
    ...part('finding-row-amount', amount),
    ...part('finding-row-detail', detail),
    ...(onPress && isPressed === null ? [createIcon(ChevronRight, 'finding-row-end')] : []),
  ];
  const attrs: Record<string, string> =
    isPressed === null ? { id } : { id, 'aria-pressed': String(isPressed) };
  const row = onPress
    ? partButton('finding-row', { attrs }, words)
    : el('div', { className: 'finding-row', attrs: { id } }, words);
  if (onPress) row.addEventListener('click', onPress);
  return el('li', { className: 'finding' }, [
    row,
    ...(tool ? [tool] : []),
    ...(isPressed && more.length > 0 ? [el('div', { className: 'finding-more' }, more)] : []),
  ]);
}
