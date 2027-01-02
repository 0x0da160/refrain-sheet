// SPDX-License-Identifier: MIT
/**
 * The edges of the text in the formatted Markdown view: drag either one to make
 * the text wider or narrower, or focus the right one and use the arrow keys;
 * a double-click goes back to the theme's own width. The text stays centred, so
 * both sides move. While it is dragged, the width shows beside the pointer in
 * characters. They show only while the pointer is near them, or the keyboard is
 * on the right one.
 *
 * View > Markdown > Text Width… offers the same with named widths. A phone has
 * no edges to drag: its text always fills the screen (`markdown-sheet.css`).
 */
import { MARKDOWN_THEME_RANGES, ownMarkdownWidth, type MarkdownTextWidth } from '../../core/markdown/theme';
import { t } from '../../app/i18n';
import { el } from '../dom';
import { markdownTextWidthName } from './popovers';

/** How far one arrow key moves the edge, in characters. */
const KEY_STEP = 2;
/** The margin beside text that fills the view (`--md-pad` in markdown-themes.css). */
const MARGIN = 16;
/** How near the pointer has to come for a grip to show, in pixels. */
const NEAR = 56;
/** Dragged this close to the edge of the view, in pixels, the text fills it. */
const FILL_WITHIN = 12;

export interface WidthHandlesHost {
  /** What holds the edges: the pane around `view`, which does not scroll. */
  pane: HTMLElement;
  /** The formatted view, whose side padding centres the text. */
  view: HTMLElement;
  /** Show `width` while an edge is being dragged, without keeping it. */
  preview(width: MarkdownTextWidth): void;
  /** Show `width` and keep it. */
  choose(width: MarkdownTextWidth): void;
}

/** Where the text is in the view, in pixels from the view's left edge, and how wide a full-width character is. */
interface TextBox {
  left: number;
  right: number;
  /** The most the text can take. */
  room: number;
  character: number;
}

export class WidthHandles {
  private readonly left = this.build('left');
  private readonly right = this.build('right');
  /**
   * A line of ten characters, never seen, that tells how wide one is in the view's font. It is
   * outside the view, so that measuring never makes the browser style a long document again.
   */
  private readonly ruler = el('span', { className: 'md-width-ruler', attrs: { 'aria-hidden': 'true' } });
  private readonly tip = el('div', { className: 'md-width-tip', attrs: { 'aria-hidden': 'true' } });

  constructor(private readonly host: WidthHandlesHost) {
    this.tip.hidden = true;
    host.pane.append(this.left, this.right, this.tip, this.ruler);
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => this.place()).observe(host.view);
    }
    this.right.addEventListener('keydown', (event) => this.onKeyDown(event));
    host.pane.addEventListener('pointermove', (event) => this.showNear(event));
    host.pane.addEventListener('pointerleave', () => this.showNear(null));
  }

  private build(side: 'left' | 'right'): HTMLElement {
    const edge = el('div', {
      className: `md-width-edge is-${side}`,
      attrs: {
        role: 'separator',
        'aria-orientation': 'vertical',
        'aria-label': t('menu.markdown.textWidth').replace('…', ''),
        // One of the two is enough for the keyboard and a screen reader.
        ...(side === 'left' ? { 'aria-hidden': 'true' } : { tabindex: '0' }),
      },
    });
    const grip = el('span', {
      className: 'md-width-grip',
      attrs: { 'data-tooltip': t('dialog.markdownEditor.widthEdge') },
    });
    grip.addEventListener('pointerdown', (event) => this.onPointerDown(edge, side, event));
    grip.addEventListener('dblclick', () => this.host.choose('standard'));
    edge.append(grip);
    return edge;
  }

  private textBox(): TextBox {
    const { view } = this.host;
    const style = getComputedStyle(view);
    const left = Number.parseFloat(style.paddingLeft) || 0;
    const right = view.clientWidth - (Number.parseFloat(style.paddingRight) || 0);
    this.ruler.style.fontFamily = style.fontFamily;
    this.ruler.style.fontSize = style.fontSize;
    const character =
      this.ruler.getBoundingClientRect().width / 10 || Number.parseFloat(style.fontSize) || 16;
    return { left, right, room: view.clientWidth - 2 * MARGIN, character };
  }

  /** Put the edges beside the text, wherever it is now. */
  place(): void {
    const { left, right, character } = this.textBox();
    this.left.style.left = `${left - this.left.offsetWidth}px`;
    this.right.style.left = `${right}px`;
    const { min, max } = MARKDOWN_THEME_RANGES.measure;
    const now = Math.round((right - left) / character);
    this.right.setAttribute('aria-valuemin', String(min));
    this.right.setAttribute('aria-valuemax', String(Math.max(max, now)));
    this.right.setAttribute('aria-valuenow', String(now));
    this.right.setAttribute('aria-valuetext', markdownTextWidthName(now));
  }

  /** Show the grip the pointer is near: one that always showed would stand in the way of the text. */
  private showNear(pointer: PointerEvent | null): void {
    for (const edge of [this.left, this.right]) {
      const box = pointer && edge.firstElementChild?.getBoundingClientRect();
      const isNear =
        !!box &&
        pointer.clientX > box.left - NEAR &&
        pointer.clientX < box.right + NEAR &&
        pointer.clientY > box.top - NEAR &&
        pointer.clientY < box.bottom + NEAR;
      edge.classList.toggle('is-near', isNear);
    }
  }

  private onPointerDown(edge: HTMLElement, side: 'left' | 'right', event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const start = this.textBox();
    const startX = event.clientX;
    // The edge as it is grabbed keeps the width a press alone, or a double-click, must not change.
    let width: MarkdownTextWidth | null = null;
    const move = (e: PointerEvent): void => {
      const outward = side === 'right' ? e.clientX - startX : startX - e.clientX;
      if (width === null && Math.abs(outward) < 2) {
        return;
      }
      const pixels = start.right - start.left + 2 * outward;
      width = pixels >= start.room - FILL_WITHIN ? 'full' : ownMarkdownWidth(pixels / start.character);
      this.host.preview(width);
      this.place();
      this.showTip(width, e);
    };
    const end = (e: PointerEvent): void => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', end);
      document.removeEventListener('pointercancel', end);
      if (width !== null) {
        move(e);
        this.host.choose(width);
      }
      edge.classList.remove('is-dragged');
      this.tip.hidden = true;
    };
    edge.classList.add('is-dragged');
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
  }

  private showTip(width: MarkdownTextWidth, event: PointerEvent): void {
    const pane = this.host.pane.getBoundingClientRect();
    this.tip.textContent = markdownTextWidthName(width);
    this.tip.hidden = false;
    const x = Math.min(Math.max(event.clientX - pane.left, 48), pane.width - 48);
    this.tip.style.setProperty('left', `${x}px`);
    this.tip.style.setProperty('top', `${event.clientY - pane.top}px`);
  }

  private onKeyDown(event: KeyboardEvent): void {
    const { left, right, character } = this.textBox();
    const now = (right - left) / character;
    const widths: Record<string, MarkdownTextWidth> = {
      ArrowLeft: ownMarkdownWidth(Math.round(now) - KEY_STEP),
      ArrowRight: ownMarkdownWidth(Math.round(now) + KEY_STEP),
      Home: MARKDOWN_THEME_RANGES.measure.min,
      End: 'full',
    };
    const width = widths[event.key];
    if (width !== undefined) {
      event.preventDefault();
      this.host.choose(width);
      this.place();
    }
  }
}
