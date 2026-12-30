// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The JSON and YAML preview's tree (`DataTreeView`): an ARIA tree whose open
 * rows are kept across redraws, whose children are built only when open and
 * a page at a time, which keeps the last tree while the text has an error,
 * goes to the text from a row (click or Enter), follows the caret, and opens
 * or closes everything at once.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '../../src/app/i18n';
import { jsonTree, type DataNode } from '../../src/core/source/data-tree';
import { DataTreeView, type DataTreeTarget } from '../../src/ui/data-tree-view';

function show(view: DataTreeView, json: string): void {
  view.update([{ label: null, node: jsonTree(json) as DataNode }]);
}

/** The rows that can open, in document order. */
function nodes(view: DataTreeView): HTMLElement[] {
  return Array.from(view.element.querySelectorAll<HTMLElement>('.data-tree-node'));
}

/** What each row that can open says: its key and how many items it holds. */
function labels(view: DataTreeView): string[] {
  return nodes(view).map((node) => node.querySelector(':scope > .data-tree-row')?.textContent ?? '');
}

/** Press a row's chevron, as the reader does. */
function toggle(item: HTMLElement): void {
  item.querySelector<HTMLElement>(':scope > .data-tree-row > .data-tree-twistie')!.click();
}

function key(item: Element, name: string): void {
  item.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
}

/** The key path of a row, as `a/b/0`. */
function pathOf(target: DataTreeTarget): string {
  return target.path.map((step) => step.key).join('/');
}

beforeEach(() => {
  setLocale('en');
  document.body.replaceChildren();
});

describe('DataTreeView', () => {
  it('opens the first two levels, and builds nothing under a closed node', () => {
    const view = new DataTreeView();
    show(view, '{"a": {"b": {"c": {"d": 1}}}}');
    const [a, b, c] = nodes(view);
    expect([a, b, c].map((n) => n.getAttribute('aria-expanded'))).toEqual(['true', 'true', 'false']);
    expect(c.querySelector('.data-tree-children')).toBeNull();
    expect(labels(view)).toEqual(['a1 field', 'b1 field', 'c1 field']);
  });

  it('is an ARIA tree: one row takes the Tab stop, and each row says its level', () => {
    const view = new DataTreeView();
    show(view, '{"a": {"b": 1}, "c": 2}');
    const tree = view.element.querySelector('[role="tree"]')!;
    expect(tree.getAttribute('aria-label')).toBe('Structure');
    const items = Array.from(tree.querySelectorAll('[role="treeitem"]'));
    expect(items.map((item) => item.getAttribute('aria-level'))).toEqual(['1', '2', '1']);
    expect(items.filter((item) => item.getAttribute('tabindex') === '0')).toHaveLength(1);
    expect(tree.querySelector('[role="group"] [role="treeitem"]')?.textContent).toBe('b1');
  });

  it('keeps what the reader opened and closed when the tree is drawn again', () => {
    const view = new DataTreeView();
    document.body.replaceChildren(view.element);
    show(view, '{"a": {"b": {"c": {"d": 1}}}, "z": [1]}');
    const [a, , c] = nodes(view);
    toggle(c);
    expect(c.querySelector('.data-tree-leaf')?.textContent).toBe('d1');
    toggle(a);
    show(view, '{"a": {"b": {"c": {"d": 2}}}, "z": [1, 2]}');
    const [a2] = nodes(view);
    expect(a2.getAttribute('aria-expanded')).toBe('false');
    expect(a2.querySelector('.data-tree-children')).toBeNull();
    toggle(a2);
    const [, b2, c2] = nodes(view);
    expect([b2, c2].map((n) => n.getAttribute('aria-expanded'))).toEqual(['true', 'true']);
    expect(c2.querySelector('.data-tree-leaf')?.textContent).toBe('d2');
    expect(labels(view)).toEqual(['a1 field', 'b1 field', 'c1 field', 'z2 items']);
  });

  it('builds a long list a page at a time', () => {
    const view = new DataTreeView();
    show(view, JSON.stringify({ list: Array.from({ length: 250 }, (_, i) => i) }));
    const [list] = nodes(view);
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

  it('shows an empty object or list, and a lone value, as plain values coloured like the text', () => {
    const view = new DataTreeView();
    show(view, '{"o": {}, "l": [], "n": 1, "t": true}');
    expect(Array.from(view.element.querySelectorAll('.data-tree-leaf')).map((l) => l.textContent)).toEqual([
      'o{}',
      'l[]',
      'n1',
      'ttrue',
    ]);
    expect(view.element.querySelector('.syn-number')?.textContent).toBe('1');
    expect(view.element.querySelector('.syn-literal')?.textContent).toBe('true');
    show(view, '"just text"');
    expect(view.element.querySelector('.data-tree-leaf .syn-string')?.textContent).toBe('just text');
  });

  it('goes to the text from a row, but only opens and closes from its chevron', () => {
    const view = new DataTreeView();
    const reveal = vi.fn();
    view.onReveal = reveal;
    const json = '{"a": {"b": 1}}';
    show(view, json);
    const [a] = nodes(view);
    toggle(a);
    expect(reveal).not.toHaveBeenCalled();
    expect(a.getAttribute('aria-expanded')).toBe('false');

    a.querySelector<HTMLElement>(':scope > .data-tree-row')!.click();
    expect(reveal).toHaveBeenCalledTimes(1);
    const target = reveal.mock.calls[0][0] as DataTreeTarget;
    expect(pathOf(target)).toBe('a');
    expect(json.slice(target.keyFrom!, target.keyTo!)).toBe('"a"');
  });

  it('moves, opens and closes with the arrow keys, and goes to the text with Enter', () => {
    const view = new DataTreeView();
    document.body.replaceChildren(view.element);
    const reveal = vi.fn();
    view.onReveal = reveal;
    show(view, '{"a": {"b": 1, "c": 2}, "d": [3]}');
    const focused = (): string =>
      (document.activeElement as HTMLElement).dataset.path?.split('\u0001').slice(1).join('/') ?? '';
    const [a] = nodes(view);
    a.focus();
    key(a, 'ArrowDown');
    expect(focused()).toBe('a/b');
    key(document.activeElement!, 'End');
    expect(focused()).toBe('d/0');
    key(document.activeElement!, 'ArrowLeft');
    expect(focused()).toBe('d');
    key(document.activeElement!, 'ArrowLeft');
    expect(nodes(view)[1].getAttribute('aria-expanded')).toBe('false');
    key(document.activeElement!, 'ArrowRight');
    expect(nodes(view)[1].getAttribute('aria-expanded')).toBe('true');
    key(document.activeElement!, 'ArrowRight');
    expect(focused()).toBe('d/0');
    key(document.activeElement!, 'Home');
    expect(focused()).toBe('a');
    key(document.activeElement!, 'ArrowUp');
    expect(focused()).toBe('a');
    key(document.activeElement!, 'Enter');
    expect(pathOf(reveal.mock.calls[0][0] as DataTreeTarget)).toBe('a');
    expect((document.activeElement as HTMLElement).tabIndex).toBe(0);
  });

  it('marks the row the caret is on, opening its parents and later pages', () => {
    const view = new DataTreeView();
    show(view, JSON.stringify({ a: { b: { c: { d: 1 } } }, list: Array.from({ length: 150 }, (_, i) => i) }));
    view.showPath(0, [
      { key: 'a', index: false },
      { key: 'b', index: false },
      { key: 'c', index: false },
      { key: 'd', index: false },
    ]);
    const selected = (): Element[] => Array.from(view.element.querySelectorAll('[aria-selected="true"]'));
    expect(selected().map((row) => row.textContent)).toEqual(['d1']);
    expect(nodes(view)[2].getAttribute('aria-expanded')).toBe('true');

    view.showPath(0, [
      { key: 'list', index: false },
      { key: '120', index: true },
    ]);
    expect(selected().map((row) => row.textContent)).toEqual(['120120']);

    view.showPath(0, null);
    expect(selected()).toEqual([]);
  });

  it('takes the keyboard to the rows Show More brings, and leaves it in the text when it follows the caret', () => {
    const view = new DataTreeView();
    const text = document.createElement('textarea');
    document.body.append(text, view.element);
    show(view, JSON.stringify(Array.from({ length: 350 }, (_, i) => i)));
    text.focus();
    view.showPath(0, [{ key: '120', index: true }]);
    expect(view.element.querySelectorAll('.data-tree-item')).toHaveLength(200);
    expect(document.activeElement).toBe(text);

    view.element.querySelector<HTMLElement>('.data-tree-more')!.click();
    expect(document.activeElement).toBe(view.element.querySelectorAll('.data-tree-item')[200]);
  });

  it('opens and closes every row at once', () => {
    const view = new DataTreeView();
    show(view, '{"a": {"b": {"c": {"d": 1}}}, "e": [[1]]}');
    const [openAll, closeAll] = view.tools;
    expect(openAll.getAttribute('aria-label')).toBe('Open all');
    expect(closeAll.dataset.tooltip).toBe('Close all');
    openAll.click();
    expect(nodes(view).map((n) => n.getAttribute('aria-expanded'))).toEqual([
      'true',
      'true',
      'true',
      'true',
      'true',
    ]);
    closeAll.click();
    expect(nodes(view).map((n) => n.getAttribute('aria-expanded'))).toEqual(['false', 'false']);
  });

  it('shows the Open all and Close all buttons only when some row can open', () => {
    const view = new DataTreeView();
    const hidden = (): boolean[] => view.tools.map((tool) => tool.hidden === true);
    show(view, '{"a": 1}');
    expect(hidden()).toEqual([true, true]);
    show(view, '{"a": [1]}');
    expect(hidden()).toEqual([false, false]);
    view.reset();
    expect(hidden()).toEqual([true, true]);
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
