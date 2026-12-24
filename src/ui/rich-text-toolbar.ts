// SPDX-License-Identifier: MIT
import {
  Bold,
  Eraser,
  Italic,
  Strikethrough,
  Subscript,
  Superscript,
  Underline,
  type IconNode,
} from 'lucide';
import { t } from '../app/i18n';
import { getRecentColors, getSwatchPalette, rememberColor } from '../app/prefs/color';
import { TEXT_TOGGLES, type TextToggle } from '../core/workbook/rich-text';
import { ensureSwatchList } from './document-colors';
import { el } from './dom';
import { fontFamilySelect, fontSizeSelect } from './font-choices';
import { swatchColor } from './swatch-palettes';
import { iconButton, partButton } from './components/button';

const TOGGLE_LOOK: Readonly<Record<TextToggle, { icon: IconNode; label: string }>> = {
  bold: { icon: Bold, label: 'menu.format.bold' },
  italic: { icon: Italic, label: 'menu.format.italic' },
  underline: { icon: Underline, label: 'menu.format.underline' },
  strike: { icon: Strikethrough, label: 'menu.format.strikethrough' },
  super: { icon: Superscript, label: 'menu.format.superscript' },
  sub: { icon: Subscript, label: 'menu.format.subscript' },
};

/** What a toolbar button asks the cell editor to do to the selected text. */
export type RichTextAction =
  | { kind: 'toggle'; key: TextToggle }
  /** `null` goes back to the cell's own text color. */
  | { kind: 'color'; color: string | null }
  /** `null` goes back to the cell's own font or size. */
  | { kind: 'fontFamily'; family: string | null }
  | { kind: 'fontSize'; size: number | null }
  | { kind: 'clear' };

export interface RichTextToolbarState {
  /** The looks all of the selected text has now. */
  on: readonly TextToggle[];
  /** The selected text's font and size, or null where it uses the cell's (or is mixed). */
  fontFamily: string | null;
  fontSize: number | null;
}

/** The hues of the ready-made text colors. */
const TEXT_HUES = ['red', 'orange', 'green', 'blue', 'violet', 'gray'] as const;
/** Their step in the palette chosen in the color picker: dark enough for text. */
const TEXT_STEP = 6;
/** How many recently chosen colors lead the ready-made ones. */
const RECENT_SHOWN = 3;

/**
 * The small floating toolbar shown over text selected in the cell editor:
 * font, size, bold, italic, the lines, raised and lowered text, a few text
 * colors plus any color, the cell's own color, and removing the selection's own formatting. Its buttons
 * never take focus (so the text selection stays); only the font and size
 * lists and the "any color" picker do, and `onLeave` reports where focus
 * went when one of them gives it up.
 */
export class RichTextToolbar {
  private readonly element: HTMLElement;
  private readonly toggles: ReadonlyMap<TextToggle, HTMLButtonElement>;
  private readonly fonts: HTMLElement;
  /** The recently chosen colors (shared with the color picker), refreshed on each show. */
  private recent!: HTMLElement;
  /** The ready-made colors, from the palette chosen in the color picker, refreshed on each show. */
  private ready!: HTMLElement;
  private readonly swatch: (color: string, name: string) => HTMLButtonElement;

  constructor(
    private readonly onAction: (action: RichTextAction) => void,
    private readonly onLeave: (next: EventTarget | null) => void,
  ) {
    // Pressing a tool keeps focus (and the selection) in the text.
    const tool = (node: HTMLButtonElement, action: RichTextAction): HTMLButtonElement => {
      node.tabIndex = -1;
      node.addEventListener('mousedown', (event) => event.preventDefault());
      node.addEventListener('click', () => onAction(action));
      return node;
    };
    const toggle = (key: TextToggle): HTMLButtonElement => {
      const { icon, label } = TOGGLE_LOOK[key];
      const b = tool(iconButton({ label: t(label), icon }), { kind: 'toggle', key });
      b.setAttribute('aria-pressed', 'false');
      return b;
    };
    this.toggles = new Map(TEXT_TOGGLES.map((key) => [key, toggle(key)]));
    const swatch = (color: string | null, label: string): HTMLButtonElement => {
      const node = tool(
        partButton('color-swatch', {
          className: color ? '' : 'color-swatch-auto',
          attrs: { 'aria-label': label, 'data-tooltip': label },
        }),
        { kind: 'color', color },
      );
      node.style.backgroundColor = color ?? '';
      if (color) {
        node.addEventListener('click', () => rememberColor(color));
      }
      return node;
    };
    this.swatch = (color, name) => swatch(color, t('richText.color.named', { name }));
    const custom = el('input', {
      className: 'form-swatch rich-toolbar-custom',
      attrs: {
        type: 'color',
        'data-tooltip': t('richText.color.custom'),
        'aria-label': t('richText.color.custom'),
        list: ensureSwatchList(),
      },
    }) as HTMLInputElement;
    custom.addEventListener('change', () => {
      rememberColor(custom.value);
      onAction({ kind: 'color', color: custom.value.toLowerCase() });
    });
    custom.addEventListener('blur', (event) => onLeave(event.relatedTarget));
    this.fonts = el('span', { className: 'rich-toolbar-fonts' });
    this.element = el(
      'div',
      {
        className: 'floating-bar rich-text-toolbar',
        attrs: { role: 'toolbar', 'aria-label': t('richText.toolbar') },
      },
      [
        this.fonts,
        el('span', { className: 'floating-bar-divider', attrs: { 'aria-hidden': 'true' } }),
        ...this.toggles.values(),
        el('span', { className: 'floating-bar-divider', attrs: { 'aria-hidden': 'true' } }),
        swatch(null, t('richText.color.auto')),
        (this.recent = el('span', { className: 'rich-toolbar-recent' })),
        (this.ready = el('span', { className: 'rich-toolbar-ready' })),
        custom,
        el('span', { className: 'floating-bar-divider', attrs: { 'aria-hidden': 'true' } }),
        tool(iconButton({ label: t('richText.clear'), icon: Eraser }), { kind: 'clear' }),
      ],
    );
    this.element.hidden = true;
    document.body.append(this.element);
  }

  contains(node: Node): boolean {
    return this.element.contains(node);
  }

  /** Show the toolbar just above `anchor` (below it when there is no room). */
  show(anchor: { left: number; top: number; bottom: number }, state: RichTextToolbarState): void {
    for (const [key, button] of this.toggles) {
      button.setAttribute('aria-pressed', String(state.on.includes(key)));
    }
    this.showFonts(state);
    this.showColors();
    this.element.hidden = false;
    const height = this.element.offsetHeight || 34;
    const width = this.element.offsetWidth || 320;
    const top = anchor.top - height - 6 >= 0 ? anchor.top - height - 6 : anchor.bottom + 6;
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8));
    this.element.style.top = `${top}px`;
    this.element.style.left = `${left}px`;
  }

  /** Rebuild the recent colors and the ready-made ones. */
  private showColors(): void {
    ensureSwatchList();
    const palette = getSwatchPalette();
    const ready = TEXT_HUES.map((hue) => [swatchColor(palette, hue, TEXT_STEP), hue] as const);
    this.ready.replaceChildren(
      ...ready.map(([color, hue]) => this.swatch(color, t(`colorPicker.hue.${hue}`))),
    );
    this.recent.replaceChildren(
      ...getRecentColors()
        .filter((color) => !ready.some(([own]) => own === color))
        .slice(0, RECENT_SHOWN)
        .map((color) => this.swatch(color, color)),
    );
  }

  /** Rebuild the font and size lists for the selection's current values. */
  private showFonts(state: RichTextToolbarState): void {
    const leave = (node: HTMLElement): HTMLElement => {
      node.className = 'select-bar';
      node.addEventListener('blur', (event) => this.onLeave((event as FocusEvent).relatedTarget));
      return node;
    };
    const family = fontFamilySelect(
      state.fontFamily,
      (value) => this.onAction({ kind: 'fontFamily', family: value }),
      {
        'data-tooltip': t('richText.font'),
        'aria-label': t('richText.font'),
      },
      t('richText.font.sameAsCell'),
    );
    const size = fontSizeSelect(
      state.fontSize,
      (value) => this.onAction({ kind: 'fontSize', size: value }),
      {
        'data-tooltip': t('richText.fontSize'),
        'aria-label': t('richText.fontSize'),
      },
      t('richText.fontSize.sameAsCell'),
    );
    this.fonts.replaceChildren(leave(family), leave(size));
  }

  hide(): void {
    this.element.hidden = true;
  }

  dispose(): void {
    this.element.remove();
  }
}
