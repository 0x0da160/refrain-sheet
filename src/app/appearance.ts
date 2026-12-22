// SPDX-License-Identifier: MIT
/**
 * How the app looks beside its light or dark theme (File > Settings… >
 * General): which look it has, and the colours that look is in.
 *
 * - **Look.** The paper look (design system D-63) is the default: quiet
 *   paper-coloured bars with the sheet in white in front of them. The look
 *   before it stays available for a while (D-69); when it goes, so do the
 *   setting and `data-look`.
 * - **Palette.** `calm` is the paper look's own quiet colours. The others are
 *   vivid, one hue each (D-71). Only the paper look has palettes.
 *
 * Both are **application-level** display preferences kept only in
 * `localStorage` on this device; they never touch document bytes, RSF data,
 * formulas or calculations. They are applied as `data-look` and
 * `data-palette` on the document root: the design system's app tokens and
 * `src/styles/paper-look.css` are keyed off them, beside the theme.
 */
import { safeStorageGet, safeStorageRemove, safeStorageSet } from './storage';

/** Every palette, in the order Settings offers them. The first is the default. */
export const PALETTES = ['calm', 'leaf', 'sky', 'violet', 'azalea'] as const;

export type PaletteId = (typeof PALETTES)[number];

const PREVIOUS_LOOK_KEY = 'refrain-csv-html.previousLook';
const PALETTE_KEY = 'refrain-csv-html.palette';

/** Whether this browser keeps the look from before the paper one. **Default: no.** */
export function getPreviousLook(): boolean {
  return safeStorageGet(PREVIOUS_LOOK_KEY) === '1';
}

/** The i18n label key for a palette (localized in en/ja catalogs). */
export function paletteLabelKey(id: PaletteId): string {
  return `palette.${id}`;
}

function isPaletteId(value: unknown): value is PaletteId {
  return typeof value === 'string' && (PALETTES as readonly string[]).includes(value);
}

/** This browser's palette; anything unrecognized reads as the default. */
export function getPalette(): PaletteId {
  const stored = safeStorageGet(PALETTE_KEY);
  return isPaletteId(stored) ? stored : PALETTES[0];
}

/** Apply a look and a palette to the document root. Safe to call without a DOM. */
export function applyAppearance(
  previousLook: boolean = getPreviousLook(),
  palette: PaletteId = getPalette(),
): void {
  const root = globalThis.document?.documentElement;
  if (!root) {
    return;
  }
  if (previousLook) {
    root.removeAttribute('data-look');
  } else {
    root.setAttribute('data-look', 'paper');
  }
  if (previousLook || palette === PALETTES[0]) {
    root.removeAttribute('data-palette');
  } else {
    root.setAttribute('data-palette', palette);
  }
}

/** Persist and apply the look and the palette. A default is not stored. */
export function setAppearance(previousLook: boolean, palette: PaletteId): void {
  if (previousLook) {
    safeStorageSet(PREVIOUS_LOOK_KEY, '1');
  } else {
    safeStorageRemove(PREVIOUS_LOOK_KEY);
  }
  if (palette === PALETTES[0]) {
    safeStorageRemove(PALETTE_KEY);
  } else {
    safeStorageSet(PALETTE_KEY, palette);
  }
  applyAppearance(previousLook, palette);
}
