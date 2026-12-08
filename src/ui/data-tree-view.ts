// SPDX-License-Identifier: MIT
/**
 * The JSON and YAML sheets' preview: the text's structure as a tree
 * (`core/data-tree.ts`) instead of a second copy of the text. Each object and
 * list is a disclosure (`<details>`) with its key and how many items it
 * holds; each plain value shows its key and the value as written, coloured by
 * kind as in the text (`tok-*`). A list's items are keyed by their position.
 *
 * Children are built only once their parent is open, at most `PAGE` at a time
 * (Show the next 100, then Show the last 30), so a long list stays quick. Which nodes are open is
 * kept across redraws by their path of keys, so typing never folds what the
 * reader opened; until the reader opens or closes one, the first levels start
 * open. While the text has a syntax error, the last tree stays, dimmed, under
 * a note that says so. Keys and values are only ever set as text (`el`).
 */
import { t } from '../app/i18n';
import type { DataNode } from '../core/data-tree';
import { el } from './dom';

/** How many items of an object or list are built at a time. */
const PAGE = 100;
/** A level-two object or list starts open only when it has at most this many siblings. */
const OPEN_SIBLINGS = 20;
/** Joins the keys of a node's path (a character no key is likely to hold). */
const PATH_SEPARATOR = '\u0001';

/** A top-level value to show: a YAML document has a label (Document 2) when the text has several. */
export interface DataTreeRoot {
  readonly label: string | null;
  readonly node: DataNode;
}

const VALUE_CLASS: Record<string, string> = {
  string: 'tok-string',
  number: 'tok-number',
  boolean: 'tok-keyword',
  null: 'tok-keyword',
  alias: 'data-tree-alias',
};

type Child = { key: string; index: boolean; node: DataNode };

function childrenOf(node: DataNode): Child[] {
  if (node.kind === 'object') {
    return node.entries.map((entry) => ({ key: entry.key, index: false, node: entry.value }));
  }
  if (node.kind === 'array') {
    return node.items.map((item, i) => ({ key: String(i), index: true, node: item }));
  }
  return [];
}

function countText(node: DataNode): string {
  const n = childrenOf(node).length;
  const kind = node.kind === 'object' ? 'fields' : 'items';
  return t(n === 1 ? `dataTree.${kind}.one` : `dataTree.${kind}`, { n });
}

export class DataTreeView {
  readonly element: HTMLElement;
  private readonly note: HTMLElement;
  private readonly body: HTMLElement;
  /** Nodes the reader opened (true) or closed (false), by path. */
  private readonly chosen = new Map<string, boolean>();
  /** Whether a tree is showing, to keep while the text has an error. */
  private shown = false;

  constructor() {
    this.note = el('p', { className: 'dialog-note data-tree-note' });
    this.note.hidden = true;
    this.body = el('div', { className: 'data-tree-body' });
    this.element = el('div', { className: 'data-tree' }, [this.note, this.body]);
  }

  /** Forget the open nodes and the tree: another sheet's text is about to show. */
  reset(): void {
    this.chosen.clear();
    this.shown = false;
    this.body.replaceChildren();
  }

  /** Show `roots`; null when the text has a syntax error (the last tree stays, dimmed). */
  update(roots: readonly DataTreeRoot[] | null): void {
    if (roots === null) {
      this.note.textContent = t(this.shown ? 'dataTree.staleNote' : 'dataTree.errorNote');
      this.note.hidden = false;
      this.body.classList.toggle('data-tree-stale', this.shown);
      return;
    }
    this.body.classList.remove('data-tree-stale');
    this.shown = roots.length > 0;
    this.note.hidden = this.shown;
    this.note.textContent = this.shown ? '' : t('dataTree.emptyNote');
    if (roots.length === 1 && roots[0].label === null) {
      const [{ node }] = roots;
      const top = childrenOf(node);
      // The one value's own keys are the top level; a lone plain value shows as it is.
      this.body.replaceChildren(
        ...(top.length > 0 ? this.rows(top, '', 0) : [this.row(null, false, node, '', 0, 1)]),
      );
      return;
    }
    this.body.replaceChildren(
      ...roots.map((root, i) => this.row(root.label, false, root.node, String(i), 0, roots.length)),
    );
  }

  /** Rows for `children`, `PAGE` at a time, then a button for the next ones. */
  private rows(children: Child[], path: string, depth: number, from = 0): HTMLElement[] {
    const end = Math.min(children.length, from + PAGE);
    const rows = children
      .slice(from, end)
      .map((child) =>
        this.row(
          child.key,
          child.index,
          child.node,
          `${path}${PATH_SEPARATOR}${child.key}`,
          depth,
          children.length,
        ),
      );
    if (end < children.length) {
      const rest = children.length - end;
      const more = el('button', {
        className: 'data-tree-more',
        text: rest > PAGE ? t('dataTree.showMore', { n: PAGE, rest }) : t('dataTree.showRest', { n: rest }),
        attrs: { type: 'button' },
      });
      more.addEventListener('click', () => {
        const next = this.rows(children, path, depth, end);
        more.replaceWith(...next);
        next[0]?.querySelector<HTMLElement>('summary')?.focus();
      });
      rows.push(more);
    }
    return rows;
  }

  private row(
    key: string | null,
    index: boolean,
    node: DataNode,
    path: string,
    depth: number,
    siblings: number,
  ): HTMLElement {
    const label = [
      ...(key === null
        ? []
        : [el('span', { className: index ? 'data-tree-key data-tree-index' : 'data-tree-key', text: key })]),
      ...(node.anchor ? [el('span', { className: 'data-tree-anchor', text: `&${node.anchor}` })] : []),
    ];
    const children = childrenOf(node);
    if (children.length === 0) {
      const text = node.kind === 'object' ? '{}' : node.kind === 'array' ? '[]' : node.text;
      const kind =
        node.kind === 'object' || node.kind === 'array' ? 'data-tree-alias' : VALUE_CLASS[node.kind];
      return el('div', { className: 'data-tree-leaf' }, [
        ...label,
        el('span', { className: `data-tree-value ${kind}`, text }),
      ]);
    }
    const details = el('details', { className: 'data-tree-node' }, [
      el('summary', {}, [...label, el('span', { className: 'data-tree-count', text: countText(node) })]),
    ]);
    details.open = this.chosen.get(path) ?? (depth === 0 || (depth === 1 && siblings <= OPEN_SIBLINGS));
    const fill = (): void => {
      if (details.open && !details.querySelector(':scope > .data-tree-children')) {
        details.append(el('div', { className: 'data-tree-children' }, this.rows(children, path, depth + 1)));
      }
    };
    fill();
    details.addEventListener('toggle', () => {
      if (details.isConnected) {
        this.chosen.set(path, details.open);
        fill();
      }
    });
    return details;
  }
}
