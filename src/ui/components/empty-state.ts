// SPDX-License-Identifier: MIT
import { el } from '../dom';

/**
 * What stands in the place of a list with nothing in it: what the place is
 * for, or what to do next. `tag` is `li` inside a list.
 */
export function emptyState(text: string, tag: 'p' | 'li' = 'p'): HTMLElement {
  return el(tag, { className: 'empty-state', text });
}
