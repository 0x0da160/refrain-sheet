// SPDX-License-Identifier: MIT
/**
 * Find in the Markdown sheet's formatted editor (`visual.ts`): marks the
 * matches in the document as it is shown, scrolls to the current one, and says
 * where a search goes on from. Offsets count the text the document shows
 * (`src/core/markdown/shown-text.ts`), read here off the page (`readShown`).
 *
 * The matches are painted with the CSS Custom Highlight API, over the text
 * and not in it: the blocks are being edited, and a `<mark>` put into one would
 * split the text under the caret and be read back as content. A browser
 * without the API still goes to each match and selects it on close.
 */
import type { FindSurface } from '../find/occurrences';
import type { TextRange } from '../find/marks';
import { selectionRange } from '../caret';

/** The highlights' names, as `find-bar.css` styles them. */
const ALL = 'markdown-find';
const CURRENT = 'markdown-find-current';

/** Past this many matches only the current one is painted, as in the source editor. */
const MAX_PAINTED_MATCHES = 2000;

/** What Find needs of the editor. */
export interface FormattedFindHost {
  /** The editor's own element, which scrolls. */
  readonly element: HTMLElement;
  /** The elements that show the document's text, in order. */
  shownElements(): HTMLElement[];
  /** Show the source afresh: what was typed as Markdown is then formatted. */
  reload(): void;
}

/** A text node or line break on the page, and the shown text it holds. */
interface ShownNode {
  readonly node: Text | HTMLElement;
  readonly from: number;
  readonly to: number;
}

interface ShownPage {
  readonly text: string;
  readonly nodes: readonly ShownNode[];
}

/** The parts of a block that are a line of text each (or a cell), with what separates each from the one before. */
function linesOf(block: HTMLElement): Array<{ element: Element; separator: '\n' | '\t' }> {
  const line = (element: Element) => ({ element, separator: '\n' as const });
  switch (block.tagName) {
    case 'HR':
      return [];
    case 'UL':
    case 'OL':
      return Array.from(block.children, line);
    case 'BLOCKQUOTE':
      return Array.from(block.children).flatMap((child) => linesOf(child as HTMLElement));
    case 'TABLE':
      return Array.from(block.querySelectorAll('tr')).flatMap((row) =>
        Array.from(row.children, (element, i) => ({ element, separator: i === 0 ? '\n' : '\t' }) as const),
      );
    default:
      // An empty code block or paragraph (the one at the end, for new text) shows no line.
      return block.textContent === '' &&
        !block.querySelector('br[data-md-raw]') &&
        /^(P|PRE)$/.test(block.tagName)
        ? []
        : [line(block)];
  }
}

/** The text `blocks` show on the page: the same text as `shownMarkdown` of their source. */
function readShown(blocks: readonly HTMLElement[]): ShownPage {
  const nodes: ShownNode[] = [];
  let text = '';
  const add = (node: ShownNode['node'], shown: string): void => {
    nodes.push({ node, from: text.length, to: text.length + shown.length });
    text += shown;
  };
  let started = false;
  for (const { element, separator } of blocks.flatMap(linesOf)) {
    text += started ? separator : '';
    started = true;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Text) {
        add(node, node.data);
      } else if (node instanceof HTMLElement && node.tagName === 'BR' && !isFiller(node, element)) {
        add(node, '\n');
      }
    }
  }
  return { text, nodes };
}

/** The `<br>` a browser keeps at the end of a line being typed in, which breaks no line. */
function isFiller(br: HTMLElement, line: Element): boolean {
  return br.parentNode === line && br === line.lastChild && !br.hasAttribute('data-md-raw');
}

/** The part of the page that shows `range`, or null when it holds no text (only a line's end). */
function pageRange({ nodes }: ShownPage, { start, end }: TextRange): Range | null {
  let low = 0;
  let high = nodes.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (nodes[middle].to > start) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  const first = nodes[low];
  let last = low;
  while (last + 1 < nodes.length && nodes[last + 1].from < end) {
    last++;
  }
  const final = nodes[last];
  if (!first || first.from >= end) {
    return null;
  }
  const range = document.createRange();
  if (first.node instanceof Text) {
    range.setStart(first.node, Math.max(0, start - first.from));
  } else {
    range.setStartBefore(first.node);
  }
  if (final.node instanceof Text) {
    range.setEnd(final.node, Math.min(final.node.data.length, end - final.from));
  } else {
    range.setEndAfter(final.node);
  }
  return range;
}

/** The offset in the shown text of the point (`node`, `offset`) on the page. */
function shownOffset({ text, nodes }: ShownPage, node: Node, offset: number): number {
  const at = nodes.find((shown) => shown.node === node);
  if (at) {
    return Math.min(at.from + offset, at.to);
  }
  // Between nodes (an empty item, an element's edge): the text that comes next.
  const point = document.createRange();
  point.setStart(node, offset);
  return nodes.find((shown) => point.comparePoint(shown.node, 0) >= 0)?.from ?? text.length;
}

/** Scroll `root`, and whatever scrolls inside it, so `range` shows; in the middle when it was out of view. */
function scrollToRange(range: Range, root: HTMLElement): void {
  for (let box = range.startContainer.parentElement; box; box = box.parentElement) {
    const target = range.getBoundingClientRect();
    const view = box.getBoundingClientRect();
    if (box.scrollHeight > box.clientHeight && (target.top < view.top || target.bottom > view.bottom)) {
      box.scrollTop += target.top + target.height / 2 - (view.top + view.height / 2);
    }
    if (box.scrollWidth > box.clientWidth && (target.left < view.left || target.right > view.right)) {
      box.scrollLeft += target.left + target.width / 2 - (view.left + view.width / 2);
    }
    if (box === root) {
      return;
    }
  }
}

function paint(name: string, ranges: readonly Range[], priority: number): void {
  if (typeof Highlight === 'undefined' || typeof CSS === 'undefined' || !CSS.highlights) {
    return;
  }
  if (ranges.length === 0) {
    CSS.highlights.delete(name);
    return;
  }
  const highlight = new Highlight(...ranges);
  highlight.priority = priority;
  CSS.highlights.set(name, highlight);
}

export class FormattedFind implements FindSurface {
  /** The match last gone to, until the user moves the caret. */
  private found: TextRange | null = null;
  /** The selection the user last made in the editor (it is lost to the find field's own). */
  private caret: Range | null = null;
  /** What was last asked to be marked, and the text its offsets count. */
  private wanted: { ranges: readonly TextRange[]; current: number; text: string } = {
    ranges: [],
    current: -1,
    text: '',
  };

  constructor(private readonly host: FormattedFindHost) {}

  /** The selection changed inside the editor: a search goes on from there. */
  caretMoved(): void {
    const range = selectionRange();
    if (range && this.host.element.contains(range.commonAncestorContainer)) {
      this.caret = range.cloneRange();
      this.found = null;
    }
  }

  /** The blocks are about to be shown afresh: keep the place as offsets, which outlive them. */
  keepPlace(): void {
    this.found = this.findSelection;
    this.caret = null;
  }

  /** Another document: a search starts at its top. */
  forgetPlace(): void {
    this.found = null;
    this.caret = null;
  }

  get findSelection(): TextRange {
    const { found, caret } = this;
    if (found) {
      return found;
    }
    if (!caret || !this.host.element.contains(caret.commonAncestorContainer)) {
      return { start: 0, end: 0 };
    }
    const page = readShown(this.host.shownElements());
    return {
      start: shownOffset(page, caret.startContainer, caret.startOffset),
      end: shownOffset(page, caret.endContainer, caret.endOffset),
    };
  }

  setMatches(ranges: readonly TextRange[], current: number, text: string): void {
    this.wanted = { ranges, current, text };
    if (ranges.length === 0) {
      this.clear();
      return;
    }
    // While the user types here the page is left alone: the marks come back once it shows the text searched.
    this.paintOn(this.page(!this.hasKeyboard));
  }

  revealMatch(start: number, end: number): void {
    const typing = this.hasKeyboard;
    const page = this.page(true);
    this.paintOn(page);
    const range = page && pageRange(page, { start, end });
    this.found = { start, end };
    if (!range) {
      return;
    }
    const frontmatter = range.startContainer.parentElement?.closest('details');
    if (frontmatter) {
      frontmatter.open = true;
    }
    scrollToRange(range, this.host.element);
    if (typing) {
      this.select(range);
    }
  }

  /** Find closed: when that gave the keyboard back to the editor, the match last shown is selected, or the caret is back. */
  endFind(): void {
    if (!this.hasKeyboard) {
      return;
    }
    const range = this.found ? pageRange(readShown(this.host.shownElements()), this.found) : this.caret;
    if (range && this.host.element.contains(range.commonAncestorContainer)) {
      this.select(range);
    }
  }

  private get hasKeyboard(): boolean {
    return this.host.element.contains(document.activeElement);
  }

  /**
   * The page, when it shows the text that was searched. It can differ after
   * typing: `**` typed into a paragraph is on the page as typed until the
   * source is shown afresh, which `reload` allows.
   */
  private page(reload: boolean): ShownPage | null {
    const page = readShown(this.host.shownElements());
    if (page.text === this.wanted.text) {
      return page;
    }
    if (!reload) {
      return null;
    }
    this.host.reload();
    const fresh = readShown(this.host.shownElements());
    return fresh.text === this.wanted.text ? fresh : null;
  }

  private paintOn(page: ShownPage | null): void {
    if (!page) {
      this.clear();
      return;
    }
    const { ranges, current } = this.wanted;
    const shown = ranges.length > MAX_PAINTED_MATCHES ? [] : ranges;
    const on = (range: TextRange | undefined): Range[] => {
      const found = range && pageRange(page, range);
      return found ? [found] : [];
    };
    paint(ALL, shown.flatMap(on), 0);
    paint(CURRENT, on(ranges[current]), 1);
  }

  private clear(): void {
    paint(ALL, [], 0);
    paint(CURRENT, [], 1);
  }

  /** Select `range`, with the keyboard in the block that holds it. */
  private select(range: Range): void {
    const editable = range.startContainer.parentElement?.closest<HTMLElement>('[contenteditable="true"]');
    editable?.focus({ preventScroll: true });
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
}
