// SPDX-License-Identifier: MIT
/**
 * The one search field (design system D-81): a field that narrows what is
 * below it, with the search icon at its start. `input` is the text box, to
 * listen to and to focus. Styles: `.search-field` in
 * `design-system/v2/app/css/components/field.css`.
 */
import { Search } from 'lucide';
import { el } from '../dom';
import { createIcon } from '../icon';

export interface SearchFieldOptions {
  /** What it looks for: its placeholder and its accessible name. */
  label: string;
  className?: string;
  /** More attributes of the text box. */
  attrs?: Record<string, string>;
}

export interface SearchField {
  element: HTMLElement;
  input: HTMLInputElement;
}

export function searchField({ label, className, attrs }: SearchFieldOptions): SearchField {
  const input = el('input', {
    attrs: {
      type: 'search',
      enterkeyhint: 'search',
      spellcheck: 'false',
      autocapitalize: 'off',
      placeholder: label,
      'aria-label': label,
      ...attrs,
    },
  });
  // A label, so a press on the icon or the edge puts the caret in the text.
  const element = el('label', { className: className ? `search-field ${className}` : 'search-field' }, [
    createIcon(Search, '', 16),
    input,
  ]);
  return { element, input };
}
