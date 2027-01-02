// SPDX-License-Identifier: MIT
/**
 * The rows of a list of what was found, which can have a thousand entries:
 * the first ones are drawn, and a button at the end draws the next, so that a
 * long list costs no more memory than what has been looked at.
 */
import { t } from '../app/i18n';
import { linkButton } from './components/button';
import { el } from './dom';

/** How many rows are drawn at a time. */
export const LIST_PART = 200;

/** Draw `entries` in `list`, in place of what it has. */
export function listInParts<T>(
  list: HTMLElement,
  entries: readonly T[],
  rowOf: (entry: T) => HTMLElement,
): void {
  const rowsFrom = (from: number): HTMLElement[] => {
    const end = Math.min(entries.length, from + LIST_PART);
    const rows = entries.slice(from, end).map(rowOf);
    const rest = entries.length - end;
    if (rest > 0) {
      const more = linkButton({
        label:
          rest > LIST_PART
            ? t('dataTree.showMore', { n: LIST_PART, rest })
            : t('dataTree.showRest', { n: rest }),
      });
      const item = el('li', { className: 'result-more' }, [more]);
      more.addEventListener('click', () => {
        const next = rowsFrom(end);
        item.replaceWith(...next);
        next[0].querySelector<HTMLElement>('button')?.focus(); // the keyboard goes on from there
      });
      rows.push(item);
    }
    return rows;
  };
  list.replaceChildren(...rowsFrom(0));
}
