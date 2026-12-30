// SPDX-License-Identifier: MIT
/**
 * The JSON and YAML sheets' preview: the text's structure as a tree
 * (`src/core/source/data-tree.ts`) instead of a second copy of the text. Each object and
 * list is a row that opens and closes, with its key and how many items it
 * holds; each plain value is a row with its key and the value as written,
 * coloured by kind as in the text. A list's items are keyed by their position.
 *
 * It is a tree in the ARIA sense (`role="tree"`): one row takes the Tab stop,
 * the arrow keys move between rows and open and close them, and Enter — or a
 * click on a row — takes the reader to where that key or value is written
 * (`onReveal`). The chevron, or the arrow keys, open and close a row. The
 * row the editor's caret is on is marked (`showPath`), and its parents open
 * so it can be seen.
 *
 * Children are built only once their parent is open, at most `PAGE` at a time
 * (Show the next 100, then Show the last 30), so a long list stays quick. Which
 * rows are open is kept across redraws by their path of keys, so typing never
 * folds what the reader opened; until the reader opens or closes one, the
 * first levels start open. While the text has a syntax error, the last tree
 * stays, dimmed, under a note that says so. Keys and values are only ever set
 * as text (`el`).
 */
import { ChevronRight, ChevronsDownUp, ChevronsUpDown } from 'lucide';
import { t } from '../app/i18n';
import type { DataNode, DataPathStep } from '../core/source/data-tree';
import { el } from './dom';
import { createIcon } from './icon';
import { iconButton, linkButton } from './components/button';

/** How many items of an object or list are built at a time. */
const PAGE = 100;
/** A level-two object or list starts open only when it has at most this many siblings. */
const OPEN_SIBLINGS = 20;
/** Joins the keys of a row's path (a character no key is likely to hold). */
const PATH_SEPARATOR = '\u0001';
/** Open All stops after opening this many rows, so a huge text cannot freeze the page. */
const MAX_OPEN_ALL = 2000;

/** A top-level value to show: a YAML document has a label (Document 2) when the text has several. */
export interface DataTreeRoot {
  readonly label: string | null;
  readonly node: DataNode;
}

/** A row the reader chose: which root it is under, its path from there, and its node. */
export interface DataTreeTarget {
  readonly root: number;
  readonly path: readonly DataPathStep[];
  readonly node: DataNode;
  /** Where the row's key is written, when it has one. */
  readonly keyFrom: number | null;
  readonly keyTo: number | null;
}

/** A plain value's colour: the editor's syntax colours (`syntax.css`), so both read alike. */
const VALUE_CLASS: Record<string, string> = {
  string: 'syn-string',
  number: 'syn-number',
  boolean: 'syn-literal',
  null: 'syn-literal',
  alias: 'syn-anchor data-tree-alias',
};

type Child = { step: DataPathStep; node: DataNode; keyFrom: number | null; keyTo: number | null };

function childrenOf(node: DataNode): Child[] {
  if (node.kind === 'object') {
    return node.entries.map((entry) => ({
      step: { key: entry.key, index: false },
      node: entry.value,
      keyFrom: entry.keyFrom,
      keyTo: entry.keyTo,
    }));
  }
  if (node.kind === 'array') {
    return node.items.map((item, i) => ({
      step: { key: String(i), index: true },
      node: item,
      keyFrom: null,
      keyTo: null,
    }));
  }
  return [];
}

function countText(node: DataNode): string {
  const n = childrenOf(node).length;
  const kind = node.kind === 'object' ? 'fields' : 'items';
  return t(n === 1 ? `dataTree.${kind}.one` : `dataTree.${kind}`, { n });
}

/** The map key of a row: its root and its path. */
function pathKey(root: number, path: readonly DataPathStep[]): string {
  return [String(root), ...path.map((step) => step.key)].join(PATH_SEPARATOR);
}

/** What a row element stands for. */
interface RowInfo {
  readonly target: DataTreeTarget;
  readonly key: string;
  readonly depth: number;
  /** The rows under it, when it can open; null for a plain value. */
  readonly children: Child[] | null;
}

export class DataTreeView {
  readonly element: HTMLElement;
  /** Open All and Close All, for the preview's title bar; hidden while no row can open. */
  readonly tools: readonly HTMLButtonElement[];
  /** A row was chosen (a click, or Enter): show where it is written. */
  onReveal: ((target: DataTreeTarget) => void) | null = null;
  private readonly note: HTMLElement;
  private readonly body: HTMLElement;
  /** Rows the reader opened (true) or closed (false), by path. */
  private readonly chosen = new Map<string, boolean>();
  private readonly rows = new WeakMap<HTMLElement, RowInfo>();
  /** Puts the next rows in a Show More button's place, and gives the first of them. */
  private readonly nextPages = new WeakMap<HTMLElement, () => HTMLElement | undefined>();
  /** The roots on show, to open everything or follow the caret. */
  private roots: readonly DataTreeRoot[] = [];
  /** Whether a tree is showing, to keep while the text has an error. */
  private shown = false;
  /** The path of the row that has (or last had) the Tab stop. */
  private focusKey: string | null = null;
  /** The row the caret is on (root and path), marked after every redraw. */
  private current: { root: number; path: readonly DataPathStep[] } | null = null;

  constructor() {
    this.note = el('p', { className: 'dialog-note data-tree-note' });
    this.note.hidden = true;
    this.tools = [
      iconButton({
        label: t('dataTree.openAll'),
        icon: ChevronsUpDown,
        small: true,
        onClick: () => this.setAllOpen(true),
      }),
      iconButton({
        label: t('dataTree.closeAll'),
        icon: ChevronsDownUp,
        small: true,
        onClick: () => this.setAllOpen(false),
      }),
    ];
    this.showTools(false);
    this.body = el('div', {
      className: 'data-tree-body',
      attrs: { role: 'tree', 'aria-label': t('dataTree.label') },
    });
    this.body.addEventListener('keydown', (event) => this.onKeyDown(event));
    this.element = el('div', { className: 'data-tree' }, [this.note, this.body]);
  }

  /** Forget the open rows and the tree: another sheet's text is about to show. */
  reset(): void {
    this.chosen.clear();
    this.shown = false;
    this.roots = [];
    this.focusKey = null;
    this.current = null;
    this.body.replaceChildren();
    this.showTools(false);
  }

  private showTools(shown: boolean): void {
    for (const tool of this.tools) {
      tool.hidden = !shown;
    }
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
    this.roots = roots;
    this.shown = roots.length > 0;
    this.note.hidden = this.shown;
    this.note.textContent = this.shown ? '' : t('dataTree.emptyNote');
    this.draw();
  }

  /** Draw the roots again, keeping the open rows, the Tab stop and the caret's row. */
  private draw(): void {
    const roots = this.roots;
    let rows: HTMLElement[];
    if (roots.length === 1 && roots[0].label === null) {
      const [{ node }] = roots;
      const top = childrenOf(node);
      // The one value's own keys are the top level; a lone plain value shows as it is.
      rows =
        top.length > 0
          ? this.rowsFor(top, 0, [], 0)
          : [this.row(null, { root: 0, path: [], node, keyFrom: null, keyTo: null }, 0, 1)];
    } else {
      rows = roots.map((root, i) =>
        this.row(
          root.label,
          { root: i, path: [], node: root.node, keyFrom: null, keyTo: null },
          0,
          roots.length,
        ),
      );
    }
    this.body.replaceChildren(...rows);
    this.showTools(rows.some((row) => this.rows.get(row)?.children !== null));
    this.placeTabStop();
    this.markCurrent(false);
  }

  /** Rows for `children` of the row at `path`, `PAGE` at a time, then a button for the next ones. */
  private rowsFor(
    children: Child[],
    root: number,
    path: readonly DataPathStep[],
    depth: number,
    from = 0,
  ): HTMLElement[] {
    const end = Math.min(children.length, from + PAGE);
    const rows = children
      .slice(from, end)
      .map((child) =>
        this.row(
          child.step.index ? null : child.step.key,
          { root, path: [...path, child.step], node: child.node, keyFrom: child.keyFrom, keyTo: child.keyTo },
          depth,
          children.length,
          child.step.index ? child.step.key : null,
        ),
      );
    if (end < children.length) {
      const rest = children.length - end;
      const more = linkButton({
        label: rest > PAGE ? t('dataTree.showMore', { n: PAGE, rest }) : t('dataTree.showRest', { n: rest }),
        className: 'data-tree-more',
      });
      const showNext = (): HTMLElement | undefined => {
        const next = this.rowsFor(children, root, path, depth, end);
        more.replaceWith(...next);
        return next[0];
      };
      this.nextPages.set(more, showNext);
      more.addEventListener('click', () => showNext()?.focus());
      rows.push(more);
    }
    return rows;
  }

  /**
   * One row. `label` is its key (or a document's name); `index` is a list
   * item's position, shown in the quieter index style.
   */
  private row(
    label: string | null,
    target: DataTreeTarget,
    depth: number,
    siblings: number,
    index: string | null = null,
  ): HTMLElement {
    const { node } = target;
    const key = pathKey(target.root, target.path);
    const name = [
      ...(label === null ? [] : [el('span', { className: 'data-tree-key', text: label })]),
      ...(index === null ? [] : [el('span', { className: 'data-tree-key data-tree-index', text: index })]),
      ...(node.anchor ? [el('span', { className: 'data-tree-anchor', text: `&${node.anchor}` })] : []),
    ];
    const children = childrenOf(node);
    const twistie = el('span', { className: 'data-tree-twistie', attrs: { 'aria-hidden': 'true' } });
    const line = el('div', { className: 'data-tree-row' }, [twistie]);
    const item = el('div', {
      className: 'data-tree-item',
      attrs: { role: 'treeitem', 'aria-level': String(depth + 1), tabindex: '-1' },
    });
    item.dataset.path = key;
    if (children.length === 0) {
      const text = node.kind === 'object' ? '{}' : node.kind === 'array' ? '[]' : node.text;
      const kind = node.kind === 'object' || node.kind === 'array' ? 'syn-punct' : VALUE_CLASS[node.kind];
      line.append(...name, el('span', { className: `data-tree-value ${kind}`, text }));
      item.classList.add('data-tree-leaf');
      item.append(line);
      this.rows.set(item, { target, key, depth, children: null });
    } else {
      twistie.append(createIcon(ChevronRight, 'data-tree-chevron', 14));
      line.append(...name, el('span', { className: 'data-tree-count', text: countText(node) }));
      item.classList.add('data-tree-node');
      item.append(line);
      this.rows.set(item, { target, key, depth, children });
      const open = this.chosen.get(key) ?? (depth === 0 || (depth === 1 && siblings <= OPEN_SIBLINGS));
      this.setOpen(item, open);
      twistie.addEventListener('click', (event) => {
        // The chevron opens and closes; the rest of the row goes to the text.
        event.stopPropagation();
        this.toggle(item);
        this.focusRow(item);
      });
    }
    line.addEventListener('click', () => {
      this.focusRow(item);
      this.onReveal?.(target);
    });
    item.addEventListener('focus', () => this.takeTabStop(item));
    return item;
  }

  /** Open or close a row, building its children the first time it opens. */
  private setOpen(item: HTMLElement, open: boolean): void {
    const info = this.rows.get(item);
    if (!info?.children) {
      return;
    }
    item.setAttribute('aria-expanded', String(open));
    let group = item.querySelector<HTMLElement>(':scope > .data-tree-children');
    if (open && !group) {
      group = el(
        'div',
        { className: 'data-tree-children', attrs: { role: 'group' } },
        this.rowsFor(info.children, info.target.root, info.target.path, info.depth + 1),
      );
      item.append(group);
    }
    if (group) {
      group.hidden = !open;
    }
  }

  private toggle(item: HTMLElement): void {
    const info = this.rows.get(item);
    if (!info?.children) {
      return;
    }
    const open = item.getAttribute('aria-expanded') !== 'true';
    this.chosen.set(info.key, open);
    this.setOpen(item, open);
  }

  /** Open (or close) every row, as far as `MAX_OPEN_ALL` rows. */
  private setAllOpen(open: boolean): void {
    let count = 0;
    const visit = (node: DataNode, root: number, path: readonly DataPathStep[]): void => {
      for (const child of childrenOf(node)) {
        if (count >= MAX_OPEN_ALL || childrenOf(child.node).length === 0) {
          continue;
        }
        const childPath = [...path, child.step];
        this.chosen.set(pathKey(root, childPath), open);
        count += 1;
        visit(child.node, root, childPath);
      }
    };
    this.roots.forEach((root, i) => {
      if (this.roots.length > 1 || root.label !== null) {
        this.chosen.set(pathKey(i, []), open);
      }
      visit(root.node, i, []);
    });
    this.draw();
  }

  /**
   * Mark the row the caret is on (`root` and `path`, from `pathAt`), opening
   * its parents and scrolling it into view; null marks none.
   */
  showPath(root: number, path: readonly DataPathStep[] | null): void {
    const same =
      path !== null &&
      this.current !== null &&
      this.current.root === root &&
      pathKey(root, path) === pathKey(this.current.root, this.current.path);
    if (same) {
      return;
    }
    this.current = path === null ? null : { root, path };
    this.markCurrent(true);
  }

  /** Put the caret's mark on its row, building the rows that lead to it. */
  private markCurrent(scroll: boolean): void {
    for (const marked of this.body.querySelectorAll('.data-tree-item[aria-selected="true"]')) {
      marked.removeAttribute('aria-selected');
    }
    if (!this.current || !this.shown) {
      return;
    }
    const item = this.ensureRow(this.current.root, this.current.path);
    if (!item) {
      return;
    }
    item.setAttribute('aria-selected', 'true');
    if (scroll && item.isConnected && item.offsetParent !== null) {
      item.querySelector('.data-tree-row')?.scrollIntoView({ block: 'nearest' });
    }
  }

  /** The row at `path` under `root`, opening its parents (and more pages) as needed; null when it is not there. */
  private ensureRow(root: number, path: readonly DataPathStep[]): HTMLElement | null {
    const single = this.roots.length === 1 && this.roots[0].label === null;
    // With one unlabelled root its keys are the top level, so the empty path has no row of its own.
    let level: HTMLElement = this.body;
    let item: HTMLElement | null = null;
    const steps = single ? path : [null, ...path];
    for (let i = 0; i < steps.length; i += 1) {
      if (item) {
        this.chosen.set(this.rows.get(item)?.key ?? '', true);
        this.setOpen(item, true);
        level = item.querySelector<HTMLElement>(':scope > .data-tree-children') ?? level;
      }
      const key = pathKey(root, path.slice(0, single ? i + 1 : i));
      item = this.findRow(level, key);
      if (!item) {
        return null;
      }
    }
    return item;
  }

  /**
   * The row `key` directly in `level`, with as many more pages as it takes. The
   * keyboard stays where it is: the tree may be following the caret in the text.
   */
  private findRow(level: HTMLElement, key: string): HTMLElement | null {
    for (;;) {
      const found = Array.from(level.children).find(
        (child): child is HTMLElement => child instanceof HTMLElement && child.dataset.path === key,
      );
      if (found) {
        return found;
      }
      const more = level.querySelector<HTMLElement>(':scope > .data-tree-more');
      if (!more) {
        return null;
      }
      this.nextPages.get(more)?.();
    }
  }

  /** The rows a reader can see now, top to bottom. */
  private visibleRows(): HTMLElement[] {
    return Array.from(this.body.querySelectorAll<HTMLElement>('.data-tree-item')).filter(
      (item) => !item.parentElement?.closest('.data-tree-children[hidden]'),
    );
  }

  /** Give the Tab stop to the row that last had it, else the first row. */
  private placeTabStop(): void {
    const rows = this.visibleRows();
    const keep = rows.find((row) => row.dataset.path === this.focusKey) ?? rows[0];
    if (keep) {
      keep.tabIndex = 0;
    }
  }

  private takeTabStop(item: HTMLElement): void {
    for (const other of this.body.querySelectorAll<HTMLElement>('.data-tree-item[tabindex="0"]')) {
      if (other !== item) {
        other.tabIndex = -1;
      }
    }
    item.tabIndex = 0;
    this.focusKey = item.dataset.path ?? null;
  }

  private focusRow(item: HTMLElement): void {
    this.takeTabStop(item);
    item.focus({ preventScroll: false });
  }

  /** The tree keys of the ARIA tree pattern; Enter goes to the text. */
  private onKeyDown(event: KeyboardEvent): void {
    const item = (event.target as HTMLElement).closest<HTMLElement>('.data-tree-item');
    if (!item || event.target !== item || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    const info = this.rows.get(item);
    const rows = this.visibleRows();
    const at = rows.indexOf(item);
    const open = item.getAttribute('aria-expanded') === 'true';
    let next: HTMLElement | undefined;
    switch (event.key) {
      case 'ArrowDown':
        next = rows[at + 1];
        break;
      case 'ArrowUp':
        next = rows[at - 1];
        break;
      case 'Home':
        next = rows[0];
        break;
      case 'End':
        next = rows[rows.length - 1];
        break;
      case 'ArrowRight':
        if (info?.children && !open) {
          this.toggle(item);
        } else if (info?.children) {
          next =
            item.querySelector<HTMLElement>(':scope > .data-tree-children > .data-tree-item') ?? undefined;
        }
        break;
      case 'ArrowLeft':
        if (info?.children && open) {
          this.toggle(item);
        } else {
          next = item.parentElement?.closest<HTMLElement>('.data-tree-item') ?? undefined;
        }
        break;
      case 'Enter':
        if (info) {
          this.onReveal?.(info.target);
        }
        break;
      default:
        return;
    }
    event.preventDefault();
    if (next) {
      this.focusRow(next);
    }
  }
}
