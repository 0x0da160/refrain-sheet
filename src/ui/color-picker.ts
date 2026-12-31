// SPDX-License-Identifier: MIT
/**
 * The one color picker every color choice in the app uses: cell text and
 * fill, borders, sheet tabs, shapes, charts, conditional formats and rich
 * text. From the top:
 *
 * - "No color", when the choice can be removed;
 * - the colors chosen recently and the favorites (kept in this browser, see
 *   `src/app/prefs/color.ts`);
 * - the colors already used in this file, to keep a file consistent;
 * - a palette of nine hues in seven steps, white and black: the standard one
 *   or a vivid one, switched beside its heading and remembered in this browser
 *   (`swatch-palettes.ts`);
 * - "More colors": a `#rrggbb` code or a CSS color name, the browser's own
 *   free color chooser, and a star to keep the current color as a favorite.
 *
 * Picking a color calls `onPick` at once; there is no separate Apply.
 * Arrow keys move between swatches.
 */
import { Star } from 'lucide';
import {
  getFavoriteColors,
  getRecentColors,
  getSwatchPalette,
  rememberColor,
  setSwatchPalette,
  SWATCH_PALETTES,
  toggleFavoriteColor,
  type SwatchPaletteId,
} from '../app/prefs/color';
import { t } from '../app/i18n';
import { withNote } from '../app/list-text';
import { normalizeHexColor } from '../core/workbook/cell/style';
import { openAnchoredPopover } from './anchored-popover';
import { CSS_NAMED_COLORS } from './css-named-colors';
import { formSegments } from './dialogs/form-layout';
import { el } from './dom';
import { isComposingKey } from './ime';
import { SWATCH_COLORS, SWATCH_HUES, SWATCH_STEPS, swatchColor } from './swatch-palettes';
import { iconButton, nameIconButton, partButton, textButton } from './components/button';

/** Swatches per row in every section, one for each of a palette's hues. */
const COLUMNS = SWATCH_HUES.length;

const NAMED_LIST_ID = 'css-named-colors';

let documentColors: () => readonly string[] = () => [];

/** Tell the picker where to find the colors used in the open file (wired by the shell). */
export function setDocumentColorSource(source: () => readonly string[]): void {
  documentColors = source;
}

export interface ColorPickerOptions {
  /** The color shown as chosen, or null for none (or a mixed selection). */
  readonly current: string | null;
  /** Offer "No color" (removing the color) with this label. */
  readonly noneLabel?: string;
  /** Called with the chosen `#rrggbb`, or null for "No color". */
  readonly onPick: (color: string | null) => void;
}

/** Turn a `#rgb`/`#rrggbb` code or a CSS color name into `#rrggbb`, or null. */
export function parseColorInput(text: string): string | null {
  const value = text.trim().toLowerCase();
  const named = CSS_NAMED_COLORS.find(([name]) => name === value);
  if (named) {
    return named[1];
  }
  const hex = value.startsWith('#') ? value : `#${value}`;
  if (/^#[0-9a-f]{3}$/.test(hex)) {
    return `#${[...hex.slice(1)].map((d) => d + d).join('')}`;
  }
  return normalizeHexColor(hex);
}

/** The CSS name of `hex`, if it has one. */
function colorName(hex: string): string | undefined {
  return CSS_NAMED_COLORS.find(([, value]) => value === hex)?.[0];
}

/** A palette color's name ("Blue 5", "White"), if it is one. */
function paletteName(color: string): string | undefined {
  for (const palette of SWATCH_PALETTES) {
    const index = SWATCH_COLORS[palette].indexOf(color);
    const hue = SWATCH_HUES[Math.floor(index / SWATCH_STEPS)];
    if (index >= 0 && hue) {
      return `${t(`colorPicker.hue.${hue}`)} ${(index % SWATCH_STEPS) + 1}`;
    }
  }
  return { '#ffffff': t('colorPicker.white'), '#000000': t('colorPicker.black') }[color];
}

function swatch(color: string, current: string | null, pick: (color: string) => void): HTMLButtonElement {
  const name = paletteName(color) ?? colorName(color);
  const label = name ? withNote(name, color) : color;
  const button = partButton('color-swatch', {
    attrs: {
      'aria-label': label,
      'data-tooltip': label,
      'data-color': color,
      'aria-pressed': color === current ? 'true' : 'false',
    },
  });
  button.style.backgroundColor = color;
  button.addEventListener('click', () => pick(color));
  return button;
}

function section(
  title: string,
  colors: readonly string[],
  current: string | null,
  pick: (c: string) => void,
) {
  return el('div', { className: 'color-picker-section' }, [
    el('div', { className: 'form-field-label color-picker-heading', text: title }),
    el(
      'div',
      { className: 'color-picker-swatches', attrs: { role: 'group', 'aria-label': title } },
      colors.map((color) => swatch(color, current, pick)),
    ),
  ]);
}

/** A palette laid out with one hue per column, light to dark down the rows. */
function paletteOrder(palette: SwatchPaletteId): string[] {
  const out: string[] = [];
  for (let step = 1; step <= SWATCH_STEPS; step++) {
    out.push(...SWATCH_HUES.map((hue) => swatchColor(palette, hue, step)));
  }
  return [...out, ...SWATCH_COLORS[palette].slice(out.length)];
}

let pickerSeq = 0;

/** The palette, with the switch between the standard and the vivid one beside its heading. */
function paletteSection(current: string | null, pick: (color: string) => void): HTMLElement {
  const title = t('colorPicker.palette');
  const shown = getSwatchPalette();
  const block = section(title, paletteOrder(shown), current, pick);
  const swatches = block.querySelector('.color-picker-swatches')!;
  const switcher = formSegments(
    title,
    `color-picker-palette-${++pickerSeq}`,
    SWATCH_PALETTES.map((id) => [id, t(`colorPicker.palette.${id}`)] as const),
    shown,
    (id) => {
      setSwatchPalette(id);
      swatches.replaceChildren(...paletteOrder(id).map((color) => swatch(color, current, pick)));
    },
  );
  const heading = block.querySelector('.color-picker-heading')!;
  const row = el('div', { className: 'color-picker-heading-row' });
  heading.replaceWith(row);
  row.append(heading, switcher);
  return block;
}

function ensureNamedList(): string {
  if (!document.getElementById(NAMED_LIST_ID)) {
    document.body.append(
      el(
        'datalist',
        { attrs: { id: NAMED_LIST_ID } },
        CSS_NAMED_COLORS.map(([name]) => el('option', { attrs: { value: name } })),
      ),
    );
  }
  return NAMED_LIST_ID;
}

/** Arrow keys move focus between the swatches, row by row. */
function wireArrowKeys(root: HTMLElement): void {
  root.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement;
    if (!target.classList.contains('color-swatch')) {
      return;
    }
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS }[event.key];
    if (step === undefined) {
      return;
    }
    const swatches = [...root.querySelectorAll<HTMLElement>('.color-swatch')];
    const next = swatches[swatches.indexOf(target) + step];
    if (next) {
      event.preventDefault();
      next.focus();
    }
  });
}

/** "More colors": a code or name, the browser's chooser, and the favorite star. */
function moreColors(current: string | null, pick: (color: string) => void): HTMLElement {
  const code = el('input', {
    className: 'color-picker-code',
    attrs: {
      type: 'text',
      list: ensureNamedList(),
      placeholder: t('colorPicker.codePlaceholder'),
      'aria-label': t('colorPicker.code'),
      spellcheck: 'false',
      value: current ?? '',
    },
  }) as HTMLInputElement;
  const useCode = (): void => {
    const color = parseColorInput(code.value);
    code.setAttribute('aria-invalid', color ? 'false' : 'true');
    if (color) {
      pick(color);
    }
  };
  code.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !isComposingKey(event)) {
      event.preventDefault();
      useCode();
    }
  });
  code.addEventListener('change', useCode);
  const free = el('input', {
    className: 'form-swatch color-picker-free',
    attrs: {
      type: 'color',
      value: current ?? '#000000',
      'aria-label': t('colorPicker.free'),
      'data-tooltip': t('colorPicker.free'),
    },
  }) as HTMLInputElement;
  free.addEventListener('change', () => pick(free.value.toLowerCase()));
  const star = iconButton({ label: t('colorPicker.favorite'), icon: Star, className: 'color-picker-star' });
  const syncStar = (): void => {
    const color = parseColorInput(code.value);
    const favorite = color !== null && getFavoriteColors().includes(color);
    star.disabled = color === null;
    star.setAttribute('aria-pressed', favorite ? 'true' : 'false');
    const label = t(favorite ? 'colorPicker.unfavorite' : 'colorPicker.favorite');
    nameIconButton(star, label);
  };
  star.addEventListener('click', () => {
    const color = parseColorInput(code.value);
    if (color) {
      toggleFavoriteColor(color);
      syncStar();
      star.dispatchEvent(new CustomEvent('favorites-changed', { bubbles: true }));
    }
  });
  code.addEventListener('input', syncStar);
  syncStar();
  return el('div', { className: 'color-picker-section' }, [
    el('div', { className: 'form-field-label color-picker-heading', text: t('colorPicker.more') }),
    el('div', { className: 'field-row color-picker-more' }, [code, free, star]),
  ]);
}

/** Build the picker. It redraws itself when a favorite is added or removed. */
export function buildColorPicker(options: ColorPickerOptions): HTMLElement {
  const root = el('div', { className: 'color-picker' });
  const pick = (color: string | null): void => {
    if (color !== null) {
      rememberColor(color);
    }
    options.onPick(color);
  };
  const draw = (): void => {
    const current = options.current === null ? null : normalizeHexColor(options.current);
    const parts: HTMLElement[] = [];
    if (options.noneLabel !== undefined) {
      const none = textButton({
        label: options.noneLabel,
        className: 'color-picker-none',
        attrs: { 'aria-pressed': options.current === null ? 'true' : 'false' },
      });
      none.addEventListener('click', () => pick(null));
      parts.push(none);
    }
    const recent = getRecentColors();
    if (recent.length > 0) {
      parts.push(section(t('colorPicker.recent'), recent, current, pick));
    }
    const favorites = getFavoriteColors();
    if (favorites.length > 0) {
      parts.push(section(t('colorPicker.favorites'), favorites, current, pick));
    }
    const used = documentColors().slice(0, COLUMNS * 2);
    if (used.length > 0) {
      parts.push(section(t('colorPicker.inFile'), used, current, pick));
    }
    parts.push(paletteSection(current, pick));
    parts.push(moreColors(current, pick));
    root.replaceChildren(...parts);
    // The colors come first, not the switch of the palette above them.
    root.querySelector<HTMLElement>('button')!.dataset.autofocus = 'true';
  };
  root.addEventListener('favorites-changed', () => {
    draw();
    root.querySelector<HTMLElement>('.color-picker-star')?.focus();
  });
  wireArrowKeys(root);
  draw();
  return root;
}

/**
 * A form field for a color: a button showing the color that opens the picker
 * next to it. Its `value` is the chosen `#rrggbb`, like a color input's, and
 * it fires `input` and `change` when a color is picked. With a `noneLabel`
 * there may be no color, for which its value is `none`.
 */
export function colorField(
  id: string | null,
  value: string,
  label?: string,
  noneLabel?: string,
): HTMLButtonElement {
  const button = partButton('form-swatch', {
    className: 'color-field',
    attrs: { 'aria-haspopup': 'dialog', ...(id === null ? {} : { id }) },
  });
  const show = (): void => {
    const isNone = button.value === 'none';
    button.style.backgroundColor = isNone ? '' : button.value;
    button.classList.toggle('is-none', isNone);
    const shown = isNone ? (noneLabel ?? '') : button.value;
    const text = label ? `${label}: ${shown}` : shown;
    button.setAttribute('aria-label', text);
    button.dataset.tooltip = text;
  };
  button.value = value;
  show();
  // Keep the swatch in step when code sets `value` directly.
  const descriptor = Object.getOwnPropertyDescriptor(HTMLButtonElement.prototype, 'value');
  if (descriptor?.get && descriptor.set) {
    const { get, set } = descriptor;
    Object.defineProperty(button, 'value', {
      configurable: true,
      get: () => get.call(button) as string,
      set: (next: string) => {
        set.call(button, next);
        show();
      },
    });
  }
  button.addEventListener('click', () => {
    const rect = button.getBoundingClientRect();
    void openAnchoredPopover({
      placement: { kind: 'below', rect, anchor: button },
      label: label ?? t('colorPicker.title'),
      className: 'color-popover',
      container: button.closest('dialog') ?? undefined,
      build: (root, close) => {
        root.append(
          buildColorPicker({
            current: button.value === 'none' ? null : button.value,
            noneLabel,
            onPick: (color) => {
              const next = color ?? (noneLabel === undefined ? null : 'none');
              if (next !== null) {
                button.value = next;
                button.dispatchEvent(new Event('input', { bubbles: true }));
                button.dispatchEvent(new Event('change', { bubbles: true }));
              }
              close();
              button.focus();
            },
          }),
        );
      },
    });
  });
  return button;
}
