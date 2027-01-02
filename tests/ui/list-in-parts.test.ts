// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { el } from '../../src/ui/dom';
import { LIST_PART, listInParts } from '../../src/ui/list-in-parts';

describe('a long list of results', () => {
  it('draws one part at a time, and goes on from the first new row', () => {
    const list = el('ul');
    document.body.replaceChildren(list);
    const entries = Array.from({ length: LIST_PART * 2 + 5 }, (_, i) => `row ${i}`);
    listInParts(list, entries, (text) => el('li', {}, [el('button', { text })]));
    const rows = () => list.querySelectorAll('li:not(.result-more)').length;
    const more = () => list.querySelector<HTMLButtonElement>('.result-more button');
    expect(rows()).toBe(LIST_PART);
    more()!.click();
    expect(rows()).toBe(LIST_PART * 2);
    expect(document.activeElement?.textContent).toBe(`row ${LIST_PART}`);
    more()!.click();
    expect(rows()).toBe(entries.length);
    expect(more()).toBeNull();
    listInParts(list, ['only'], (text) => el('li', { text }));
    expect(list.textContent).toBe('only');
  });
});
