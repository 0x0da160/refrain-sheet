// SPDX-License-Identifier: MIT
/**
 * A row of a list of places in the file: a comment, a match, a cell a check
 * found (design system D-82). The place (a cell, `line:column`) and what
 * else tells it apart (its worksheet, the rule), over what is there. A press,
 * or Enter or Space on it, goes to it. Styles: `.result-row` in
 * `design-system/app/css/components/list.css`.
 */
import { el } from '../dom';

export interface ResultRowOptions {
  /** Where it is: `B2`, `12:4`. */
  ref: string;
  /** Its worksheet, or the rule it breaks. */
  place?: string;
  content: string | Node[];
  /** The row's accessible name: what a press does. */
  label: string;
  /** `isPressed` is false when a key opened it. */
  onOpen: (isPressed: boolean) => void;
}

export function resultRow({ ref, place, content, label, onOpen }: ResultRowOptions): HTMLLIElement {
  const row = el(
    'li',
    { className: 'result-row', attrs: { role: 'button', tabindex: '0', 'aria-label': label } },
    [
      el('div', { className: 'result-row-header' }, [
        el('span', { className: 'result-row-ref', text: ref }),
        ...(place ? [el('span', { className: 'result-row-place', text: place })] : []),
      ]),
      el('div', { className: 'result-row-text' }, typeof content === 'string' ? [content] : content),
    ],
  );
  row.addEventListener('click', () => onOpen(true));
  row.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onOpen(false);
    }
  });
  return row;
}
