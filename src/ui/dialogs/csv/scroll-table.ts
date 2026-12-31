// SPDX-License-Identifier: MIT
import { el } from '../../dom';

/**
 * A short table of texts in a dialog, which scrolls when it is taller or
 * wider than its place. `label` names it. The first cell of a row names the row.
 */
export function scrollTable(
  label: string,
  headings: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | HTMLElement>>,
): HTMLElement {
  const table = el('table', { className: 'data-table' }, [
    el('caption', { className: 'visually-hidden', text: label }),
    el('thead', {}, [
      el(
        'tr',
        {},
        headings.map((text) => el('th', { text, attrs: { scope: 'col' } })),
      ),
    ]),
    el(
      'tbody',
      {},
      rows.map(([first, ...others]) =>
        el('tr', {}, [
          el('th', { attrs: { scope: 'row' } }, [first]),
          ...others.map((cell) => (typeof cell === 'string' ? el('td', { text: cell }) : cell)),
        ]),
      ),
    ),
  ]);
  return el(
    'div',
    {
      className: 'table-frame csv-changes-list',
      attrs: { tabindex: '0', role: 'region', 'aria-label': label },
    },
    [table],
  );
}
