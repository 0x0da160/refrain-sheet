// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The JSON and YAML preview's tree (`DataTreeView`): open nodes kept across
 * redraws, children built only when open and a page at a time, and the last
 * tree kept while the text has an error.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../src/app/i18n';
import { jsonTree, type DataNode } from '../../src/core/data-tree';
import { DataTreeView } from '../../src/ui/data-tree-view';

function show(view: DataTreeView, json: string): void {
  view.update([{ label: null, node: jsonTree(json) as DataNode }]);
}

function summaries(view: DataTreeView): string[] {
  return Array.from(view.element.querySelectorAll('summary')).map((s) => s.textContent ?? '');
}

/** Toggle a node as the reader does, and let its `toggle` event run. */
async function toggle(details: HTMLDetailsElement): Promise<void> {
  details.open = !details.open;
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  setLocale('en');
});

describe('DataTreeView', () => {
  it('opens the first two levels, and builds nothing under a closed node', () => {
    const view = new DataTreeView();
    show(view, '{"a": {"b": {"c": {"d": 1}}}}');
    const [a, b, c] = Array.from(view.element.querySelectorAll('details'));
    expect([a.open, b.open, c.open]).toEqual([true, true, false]);
    expect(c.querySelector('.data-tree-children')).toBeNull();
    expect(summaries(view)).toEqual(['a1 field', 'b1 field', 'c1 field']);
  });

  it('keeps what the reader opened and closed when the tree is drawn again', async () => {
    const view = new DataTreeView();
    document.body.replaceChildren(view.element);
    show(view, '{"a": {"b": {"c": {"d": 1}}}, "z": [1]}');
    const [a, , c] = Array.from(view.element.querySelectorAll('details'));
    await toggle(c);
    expect(c.querySelector('.data-tree-leaf')?.textContent).toBe('d1');
    await toggle(a);
    show(view, '{"a": {"b": {"c": {"d": 2}}}, "z": [1, 2]}');
    const a2 = view.element.querySelector('details')!;
    expect(a2.open).toBe(false);
    expect(summaries(view)).toEqual(['a1 field', 'z2 items']);
    await toggle(a2);
    const [, b2, c2] = Array.from(view.element.querySelectorAll('details'));
    expect([b2.open, c2.open]).toEqual([true, true]);
    expect(c2.querySelector('.data-tree-leaf')?.textContent).toBe('d2');
  });

  it('builds a long list a page at a time', () => {
    const view = new DataTreeView();
    show(view, JSON.stringify({ list: Array.from({ length: 250 }, (_, i) => i) }));
    const list = view.element.querySelector('details')!;
    expect(list.querySelectorAll('.data-tree-leaf')).toHaveLength(100);
    const more = list.querySelector<HTMLButtonElement>('.data-tree-more')!;
    expect(more.textContent).toBe('Show the next 100 (150 not shown yet)');
    more.click();
    expect(list.querySelectorAll('.data-tree-leaf')).toHaveLength(200);
    const last = list.querySelector<HTMLButtonElement>('.data-tree-more')!;
    expect(last.textContent).toBe('Show the last 50');
    last.click();
    expect(list.querySelectorAll('.data-tree-leaf')).toHaveLength(250);
    expect(list.querySelector('.data-tree-more')).toBeNull();
  });

  it('shows an empty object or list, and a lone value, as plain values', () => {
    const view = new DataTreeView();
    show(view, '{"o": {}, "l": []}');
    expect(Array.from(view.element.querySelectorAll('.data-tree-leaf')).map((l) => l.textContent)).toEqual([
      'o{}',
      'l[]',
    ]);
    show(view, '"just text"');
    expect(view.element.querySelector('.data-tree-leaf .tok-string')?.textContent).toBe('just text');
  });

  it('says when there is nothing yet, and when the text has an error before any tree', () => {
    const view = new DataTreeView();
    const note = view.element.querySelector<HTMLElement>('.data-tree-note')!;
    view.update([]);
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe('The structure of the text appears here as you type.');
    view.update(null);
    expect(note.textContent).toBe('The structure appears here once the text has no errors.');
    show(view, '{"a": 1}');
    expect(note.hidden).toBe(true);
    view.update(null);
    expect(note.textContent).toBe('The text has an error, so this is the structure from before it.');
    expect(view.element.querySelector('.data-tree-stale .data-tree-leaf')?.textContent).toBe('a1');
    view.reset();
    view.update(null);
    expect(view.element.querySelector('.data-tree-leaf')).toBeNull();
  });

  it('never reads a key or a value as markup', () => {
    const view = new DataTreeView();
    show(view, '{"<img src=x onerror=alert(1)>": "<b>bold</b>"}');
    expect(view.element.querySelector('img, b')).toBeNull();
    expect(view.element.querySelector('.data-tree-leaf')?.textContent).toBe(
      '<img src=x onerror=alert(1)><b>bold</b>',
    );
  });
});
