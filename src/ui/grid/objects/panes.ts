// SPDX-License-Identifier: MIT
/**
 * Where the objects over the grid are drawn: in one layer that scrolls with
 * the cells, and again over the rows and columns that stay in place, which
 * cover that layer while the grid is scrolled. What is over them stays in place
 * too, and is cut where they end.
 *
 * The scrolled layer has every object; those over the pinned rows and columns
 * are copies for the eye and the pointer, shown only while the grid is
 * scrolled. The first row that follows the scroll on its own has none: what
 * begins in it goes under it like the cells.
 */
import type { Tab } from '../../../app/state';
import { el } from '../../dom';
import type { ObjectBox } from '../../sheet-object-view';
import type { GridCore } from '../core';
import type { GuideLine } from './guides';

type Side = 'top' | 'left' | 'corner';
const SIDES: readonly Side[] = ['left', 'top', 'corner'];

export class ObjectPanes {
  readonly element: HTMLElement;
  /** The layer that scrolls with the cells. */
  readonly main = el('div', { className: 'sheet-objects' });
  private readonly pinned: Readonly<Record<Side, HTMLElement>>;
  /** Where the pinned rows and columns end, in canvas pixels while nothing is scrolled; null: none are. */
  private edge: { x: number | null; y: number | null } = { x: null, y: null };
  /** Where they begin: after the headings. */
  private head = { x: 0, y: 0 };
  /** How far the grid is scrolled to the right. */
  private left = 0;

  constructor(private readonly core: GridCore) {
    const pane = (side: Side): HTMLElement =>
      el('div', { className: `sheet-objects-pinned pinned-${side}`, attrs: { 'aria-hidden': 'true' } });
    this.pinned = { left: pane('left'), top: pane('top'), corner: pane('corner') };
    this.element = el('div', { className: 'sheet-object-panes' }, [
      this.main,
      ...SIDES.map((side) => this.pinned[side]),
    ]);
  }

  /** Put each pane where `tab` has its pinned rows and columns; `nodes` are those that scroll. */
  place(tab: Tab | null, nodes: readonly HTMLElement[]): void {
    this.main.replaceChildren(...nodes);
    SIDES.forEach((side) => this.pinned[side].replaceChildren());
    if (!tab) {
      return;
    }
    const { metrics, layout } = this.core;
    // As the grid was last drawn: counting what fits now would make the browser lay out the page.
    const rows = Math.max(0, layout?.sticky ?? 0);
    const cols = layout?.stickyCol ?? 0;
    const width = metrics.colOffset(tab, cols);
    const height = metrics.heightIndex(tab).offsetOf(rows);
    this.head = { x: metrics.headW(tab), y: metrics.headH(tab) };
    this.edge = { x: cols > 0 ? this.head.x + width : null, y: rows > 0 ? this.head.y + height : null };
    const { left, top, corner } = this.pinned;
    left.hidden = cols === 0;
    top.hidden = rows === 0;
    corner.hidden = cols === 0 || rows === 0;
    left.style.width = corner.style.width = `${width}px`;
    top.style.height = corner.style.height = `${height}px`;
    left.style.left = corner.style.left = `${this.head.x}px`;
    top.style.top = corner.style.top = `${this.head.y}px`;
    this.element.classList.toggle('frozen-cols', cols > 0);
    this.element.style.setProperty('--pinned-end', `${this.left + this.head.x + width}px`);
  }

  /** Draw the copies of an object at `box`: `draw` makes one with its corner at a place of its pane. */
  copy(box: ObjectBox, rotation: number, draw: (box: ObjectBox) => HTMLElement): void {
    const { edge, head } = this;
    if (edge.x === null && edge.y === null) {
      return;
    }
    // A turned object reaches out of its box, at most as far as its corners go round.
    const reach = rotation === 0 ? { x: 0, y: 0 } : turnedReach(box);
    const isTop = edge.y !== null && box.y - reach.y < edge.y;
    const isLeft = edge.x !== null && box.x - reach.x < edge.x;
    const add = (side: Side, isHere: boolean): void => {
      if (isHere) {
        const x = side === 'top' ? box.x : box.x - head.x;
        const y = side === 'left' ? box.y : box.y - head.y;
        const node = draw({ ...box, x, y });
        node.removeAttribute('tabindex');
        this.pinned[side].append(node);
      }
    };
    add('left', isLeft);
    add('top', isTop && (edge.x === null || box.x + box.w + reach.x > edge.x));
    add('corner', isTop && isLeft);
  }

  /** The grid is scrolled by so much: what is pinned covers, and is covered, only then. */
  scrolled(top: number, left: number): void {
    const { canvas } = this.core;
    canvas.classList.toggle('scrolled-down', top > 0);
    canvas.classList.toggle('scrolled-right', left > 0);
    this.left = left;
    if (this.edge.x !== null || this.edge.y !== null) {
      this.element.style.setProperty('--pinned-end', `${left + (this.edge.x ?? this.head.x)}px`);
    }
  }

  /** Whether object `id` is drawn over pinned rows or columns now, and so its place among the cells is out of sight. */
  isPinned(id: string): boolean {
    const { scrollTop, scrollLeft } = this.core.element;
    const has = (side: Side): boolean => this.nodesIn(this.pinned[side], id).length > 0;
    return (
      (scrollTop > 0 && has('top')) || (scrollLeft > 0 && has('left')) || (scrollTop > 0 && has('corner'))
    );
  }

  /**
   * How far the scroll moves the cells under a pointer that went from one place of the window to another:
   * none, unless one of them is over what is pinned and the other is not.
   */
  crossing(from: { x: number; y: number }, to: { x: number; y: number }): { dx: number; dy: number } {
    const { element } = this.core;
    if (this.edge.x === null && this.edge.y === null) {
      return { dx: 0, dy: 0 };
    }
    const { left, top } = element.getBoundingClientRect();
    const along = (edge: number | null, start: number, a: number, b: number, scroll: number): number =>
      edge === null || a - start < edge === b - start < edge ? 0 : a - start < edge ? scroll : -scroll;
    return {
      dx: along(this.edge.x, left, from.x, to.x, element.scrollLeft),
      dy: along(this.edge.y, top, from.y, to.y, element.scrollTop),
    };
  }

  /** Every drawing of object `id`, the one that scrolls first. */
  nodesOf(id: string): HTMLElement[] {
    return this.nodesIn(this.element, id);
  }

  private nodesIn(pane: HTMLElement, id: string): HTMLElement[] {
    return [...pane.querySelectorAll<HTMLElement>('.sheet-object')].filter(
      (node) => node.dataset.objectId === id,
    );
  }

  /** Draw the guide lines of a move (none: remove them). */
  showGuides(guides: readonly GuideLine[]): void {
    for (const old of this.main.querySelectorAll('.sheet-object-guide')) {
      old.remove();
    }
    for (const g of guides) {
      const line = el('div', {
        className: `sheet-object-guide guide-${g.axis}`,
        attrs: { 'aria-hidden': 'true' },
      });
      line.style.left = `${g.axis === 'x' ? g.at : g.from}px`;
      line.style.top = `${g.axis === 'x' ? g.from : g.at}px`;
      line.style[g.axis === 'x' ? 'height' : 'width'] = `${g.to - g.from}px`;
      this.main.append(line);
    }
  }
}

/** How far a box turned about its middle can reach out of itself on each side. */
function turnedReach({ w, h }: ObjectBox): { x: number; y: number } {
  const radius = Math.hypot(w, h) / 2;
  return { x: radius - w / 2, y: radius - h / 2 };
}
