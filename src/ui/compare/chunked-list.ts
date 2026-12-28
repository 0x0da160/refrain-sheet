// SPDX-License-Identifier: MIT
/**
 * A long list of items of any height, of which only the ones near the view are
 * drawn. The items stand in chunks; a chunk out of view keeps its height and
 * lets its items go.
 */
import { clearChildren, el } from '../dom';

const CHUNK = 60;
/** Pixels above and below the view that are drawn too. */
const SPARE = 800;

interface Chunk {
  element: HTMLElement;
  height: number;
  drawn: boolean;
}

export class ChunkedList {
  private readonly chunks: Chunk[] = [];

  constructor(
    private readonly scroller: HTMLElement,
    private readonly count: number,
    private readonly make: (index: number) => Node[],
    /** The height of an item before it is drawn, in pixels. */
    guess: number,
  ) {
    for (let from = 0; from < count; from += CHUNK) {
      const height = Math.min(CHUNK, count - from) * guess;
      const element = el('div', { className: 'compare-chunk', attrs: { role: 'presentation' } });
      element.style.height = `${height}px`;
      this.chunks.push({ element, height, drawn: false });
    }
    scroller.append(...this.chunks.map(({ element }) => element));
    scroller.addEventListener('scroll', () => this.paint(), { passive: true });
  }

  /** Draw what is in view. */
  paint(): void {
    const { scroller, chunks } = this;
    // A test page has no height: draw as much as a small window shows.
    const view = scroller.clientHeight || 600;
    let top = chunks[0]?.element.offsetTop ?? 0;
    let moved = 0;
    chunks.forEach((chunk, i) => {
      const near = top + chunk.height > scroller.scrollTop - SPARE && top < scroller.scrollTop + view + SPARE;
      const above = top + chunk.height <= scroller.scrollTop;
      if (near && !chunk.drawn) {
        const was = chunk.height;
        this.draw(i);
        if (above) moved += chunk.height - was;
      } else if (!near && chunk.drawn) {
        clearChildren(chunk.element);
        chunk.element.style.height = `${chunk.height}px`;
        chunk.drawn = false;
      }
      top += chunk.height;
    });
    // What grew above the view must not push it down.
    if (moved !== 0) scroller.scrollTop += moved;
  }

  private draw(i: number): void {
    const chunk = this.chunks[i];
    const from = i * CHUNK;
    for (let index = from; index < Math.min(this.count, from + CHUNK); index++) {
      chunk.element.append(...this.make(index));
    }
    chunk.element.style.height = '';
    chunk.height = chunk.element.offsetHeight || chunk.height;
    chunk.drawn = true;
  }

  /** Measure again and draw what is in view, after a change of width. */
  resize(): void {
    for (const chunk of this.chunks) {
      if (chunk.drawn) chunk.height = chunk.element.offsetHeight || chunk.height;
    }
    this.paint();
  }

  /** Bring an item into the middle of the view, or the top of one that is higher than the view. */
  reveal(index: number): void {
    const i = Math.floor(index / CHUNK);
    const chunk = this.chunks[i];
    if (!chunk) return;
    if (!chunk.drawn) this.draw(i);
    const item = chunk.element.querySelector<HTMLElement>(`[data-index="${index}"]`);
    if (!item) return;
    const { scroller } = this;
    // The headings above the first chunk stay in view and cover what is under them.
    const head = this.chunks[0].element.offsetTop;
    // The chunks before it can still be of guessed height: their drawing moves it, so look twice.
    for (let turn = 0; turn < 2; turn++) {
      const room = scroller.clientHeight - head - item.offsetHeight;
      scroller.scrollTop = item.offsetTop - head - Math.max(0, room / 2);
      this.paint();
    }
  }
}
