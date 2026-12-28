// SPDX-License-Identifier: MIT
/**
 * The lines a code editor draws (`./code-layer.ts`), kept in blocks, so that
 * the browser lays out and paints only the blocks near the view (CSS
 * `content-visibility`, see `.source-code-block.is-even` in
 * `source-code.css`). An element for every line of a long text would
 * otherwise be laid out again at each step of a window resize, and painted
 * at each typed character.
 *
 * The textarea over the lines lays out the same text by itself, so a block
 * out of view must be exactly as tall as with its lines laid out. Only a
 * block none of whose lines can wrap ("even") is left out, and a strut, a
 * text of as many empty lines, gives it its height. A height worked out in
 * pixels would not do: browsers round that of a line, differently at each
 * page zoom, and over thousands of lines the rounding adds up.
 *
 * `LineBlocks.fit` decides which blocks are even from the most room each line
 * can take, whenever the room or the font changes. A block with a line that
 * may wrap, or with characters whose width is not known, is always laid out.
 */
import { el } from '../dom';

/** Lines in a block that is made anew. An edit may let one grow to twice as many. */
export const BLOCK_LINES = 100;

/** How far (px) under the room there is a line must stay, for the rounding of widths. */
const ROUNDING = 1;

/** The characters measured one by one for the widest of their kind. */
const ASCII = Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCharCode(0x20 + i)).join('');
const LATIN = Array.from({ length: 0x180 - 0xa1 }, (_, i) => String.fromCharCode(0xa1 + i))
  .filter((char) => char !== '\u00ad') // a soft hyphen has no width of its own
  .join('');
/** One of each script whose characters all take a square: an ideograph is as wide as any other. */
const SQUARE = '　、あんアン漢字，Ａ｝한글';

/** A tab reaches the next multiple of four spaces (`tab-size` in `source-code.css`). */
const TAB_CELLS = 4;
/** A browser may put an eighth of a square on either side of one, next to Latin letters (`text-autospace`). */
const SQUARE_SPACING = 1.25;

/** The widest character of each kind in the font now, px. */
interface Advances {
  ascii: number;
  latin: number;
  square: number;
}

interface Block {
  element: HTMLElement;
  /** Holds the lines. */
  body: HTMLElement;
  /** As many empty lines, as tall as the lines when none of them wraps. */
  strut: HTMLElement;
  /** How many lines it holds. */
  lines: number;
  /** The index of its first line. */
  start: number;
  /** The most room one of its lines can take, px; null: not worked out yet. */
  widest: number | null;
}

const isSquare = (code: number): boolean =>
  (code >= 0x3000 && code <= 0x30ff && code !== 0x3099 && code !== 0x309a) ||
  (code >= 0x3400 && code <= 0x4dbf) ||
  (code >= 0x4e00 && code <= 0x9fff) ||
  (code >= 0xac00 && code <= 0xd7a3) ||
  (code >= 0xff01 && code <= 0xff60);

/** The most room `line` can take without wrapping, or Infinity when one of its characters is of no known width. */
export function widthLimit(line: string, { ascii, latin, square }: Advances): number {
  let width = 0;
  for (let i = 0; i < line.length; i += 1) {
    const code = line.charCodeAt(i);
    if (code >= 0x20 && code < 0x7f) {
      width += ascii;
    } else if (code === 0x09) {
      width += TAB_CELLS * ascii;
    } else if (code >= 0xa1 && code < 0x180 && code !== 0xad) {
      width += latin;
    } else if (isSquare(code)) {
      width += SQUARE_SPACING * square;
    } else {
      return Infinity;
    }
  }
  return width;
}

export class LineBlocks {
  private blocks: Block[] = [];
  /** The texts of all lines. */
  private lines: readonly string[] = [];
  /** As wide as the text of a line, but never seen: tells the room there is. */
  private readonly gauge = el('div', { className: 'source-code-gauge' });
  /** In it, the characters to measure. */
  private readonly samples = [ASCII, LATIN, SQUARE].map((text) =>
    el('span', { className: 'source-code-sample', text }),
  );
  /** The room a line has, px; null while it was never on screen. */
  private room: number | null = null;
  private advances: Advances = { ascii: Infinity, latin: Infinity, square: Infinity };

  /** @param layer holds the blocks, and nothing else. */
  constructor(private readonly layer: HTMLElement) {
    this.gauge.append(...this.samples);
    layer.append(this.gauge);
    if (typeof ResizeObserver !== 'undefined') {
      // Called after the layout and before the paint: what no longer fits is
      // laid out in full in the frame that made it so. The samples tell of a
      // font that changed while the room did not.
      const observer = new ResizeObserver((entries) => this.measure(entries));
      observer.observe(this.gauge);
      this.samples.forEach((sample) => observer.observe(sample));
    }
  }

  /** Drop every block. */
  clear(): void {
    this.blocks.forEach(({ element }) => element.remove());
    this.blocks = [];
  }

  /**
   * The lines from `from` up to `to` (not included) are now `fresh`;
   * `elements` and `lines` are all lines after that, and their texts.
   */
  replace(
    from: number,
    to: number,
    fresh: readonly HTMLElement[],
    elements: readonly HTMLElement[],
    lines: readonly string[],
  ): void {
    this.lines = lines;
    const shift = fresh.length - (to - from);
    const first = Math.max(0, this.blockOf(from));
    const last = Math.max(first, this.blockOf(Math.max(from, to - 1)));
    const old = this.blocks.slice(first, last + 1);
    const start = old[0]?.start ?? 0;
    const count = old.reduce((sum, block) => sum + block.lines, 0) + shift;
    if (old.length === 1 && count > 0 && count <= 2 * BLOCK_LINES) {
      const [block] = old;
      const next = elements[from + fresh.length];
      const before = next?.parentElement === block.body ? next : null;
      [...block.body.children].slice(from - start, to - start).forEach((line) => line.remove());
      fresh.forEach((line) => block.body.insertBefore(line, before));
      this.setLines(block, count);
    } else {
      const made: Block[] = [];
      for (let at = start; at < start + count; at += BLOCK_LINES) {
        const part = elements.slice(at, Math.min(at + BLOCK_LINES, start + count));
        const strut = el('div', { className: 'source-code-strut' });
        const body = el('div', { className: 'source-code-lines' }, part);
        const element = el('div', { className: 'source-code-block' }, [strut, body]);
        const block = { element, body, strut, lines: 0, start: -1, widest: null };
        this.setLines(block, part.length);
        made.push(block);
      }
      const before = this.blocks[last + 1]?.element ?? this.gauge;
      made.forEach(({ element }) => this.layer.insertBefore(element, before));
      old.forEach(({ element }) => element.remove());
      this.blocks.splice(first, old.length, ...made);
    }
    this.number();
    this.fit();
  }

  /** The index of the block that holds line `index`, or the last one; -1 when there is none. */
  private blockOf(index: number): number {
    const after = this.blocks.findIndex(({ start }) => start > index);
    return (after < 0 ? this.blocks.length : after) - 1;
  }

  private setLines(block: Block, lines: number): void {
    block.lines = lines;
    block.widest = null;
    block.strut.textContent = '\n'.repeat(lines);
  }

  /** Have each block number its lines from where it starts, which an edit above it moves. */
  private number(): void {
    let start = 0;
    for (const block of this.blocks) {
      if (block.start !== start) {
        block.start = start;
        block.body.style.setProperty('--code-from', String(start));
      }
      start += block.lines;
    }
  }

  /** Take the room for a line and the widths of the characters from the gauge. */
  private measure(entries: readonly ResizeObserverEntry[]): void {
    for (const { target, contentRect } of entries) {
      if (contentRect.width === 0) {
        return; // not on screen: nothing is laid out, and what is known stays as it is
      }
      if (target === this.gauge) {
        this.room = contentRect.width - ROUNDING;
      }
    }
    if (entries.some(({ target }) => target !== this.gauge)) {
      const [ascii, latin, square] = this.samples.map(widestOf);
      this.advances = { ascii, latin, square };
      this.blocks.forEach((block) => (block.widest = null));
    }
    this.fit();
  }

  /** Mark the blocks none of whose lines can wrap in the room there is. */
  private fit(): void {
    if (this.room === null) {
      return;
    }
    for (const block of this.blocks) {
      block.widest ??= this.widestIn(block);
      block.element.classList.toggle('is-even', block.widest <= this.room);
    }
  }

  private widestIn({ start, lines }: Block): number {
    let widest = 0;
    for (let i = start; i < start + lines && widest < Infinity; i += 1) {
      widest = Math.max(widest, widthLimit(this.lines[i], this.advances));
    }
    return widest;
  }
}

/** The width of the widest character of a sample, as it is laid out. */
function widestOf(sample: HTMLElement): number {
  const text = sample.firstChild!;
  const range = document.createRange();
  let widest = 0;
  for (let i = 0; i < (text.textContent ?? '').length; i += 1) {
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    widest = Math.max(widest, range.getBoundingClientRect().width);
  }
  return widest;
}
