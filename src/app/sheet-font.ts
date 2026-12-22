// SPDX-License-Identifier: MIT
/**
 * Spreadsheet font preference.
 *
 * The user chooses one font family for the entire spreadsheet UI (the cell
 * grid, row/column headers, numeric and formula values, the formula bar, the
 * inline cell editor, and selection overlays). The choice is applied by
 * overriding a single document-level CSS custom property (`--font-sheet`);
 * every spreadsheet surface already reads that variable, so no per-element
 * work is needed.
 *
 * Precedence: the font is a layered setting like zoom and wrap
 * (`src/core/settings-cascade.ts`): **worksheet > file > this browser**. An
 * RSF worksheet or file may name its own font; the browser level stored here
 * in `localStorage` is the default for everything else (see
 * `resolveSheetFont` in `state/view-layers.ts`). Choosing a font never touches
 * a CSV's bytes and never converts a CSV to RSF — it is pure display state.
 *
 * Every font is one the device has (nothing is fetched or bundled), in one of
 * two groups: fixed-pitch, whose characters line up between rows, and
 * proportional. Each group also has the device's own font, so there is one to
 * choose on every system. The menus and Settings list the fonts this device
 * has (`src/ui/device-fonts.ts`); a file may name another, which then shows
 * in the fallbacks declared in `styles/tailwind-token-bridge.css`.
 */
import { safeStorageGet, safeStorageSet } from './storage';

export type SheetFontId =
  | 'biz-ud'
  | 'ms'
  | 'mono'
  | 'biz-udp'
  | 'ms-p'
  | 'ms-ui'
  | 'meiryo-ui'
  | 'yu-gothic-ui'
  | 'hiragino'
  | 'noto-sans-jp'
  | 'system';

interface SheetFont {
  /** Every character the same width; the menus group the fonts by it. */
  readonly monospace: boolean;
  /** The names a device may have it under; null for the device's own font, which it always has. */
  readonly families: readonly string[] | null;
}

const FONTS: Readonly<Record<SheetFontId, SheetFont>> = {
  'biz-ud': { monospace: true, families: ['BIZ UDGothic', 'BIZ UDゴシック'] },
  ms: { monospace: true, families: ['MS Gothic', 'ＭＳ ゴシック'] },
  mono: { monospace: true, families: null },
  'biz-udp': { monospace: false, families: ['BIZ UDPGothic', 'BIZ UDPゴシック'] },
  'ms-p': { monospace: false, families: ['MS PGothic', 'ＭＳ Ｐゴシック'] },
  'ms-ui': { monospace: false, families: ['MS UI Gothic'] },
  'meiryo-ui': { monospace: false, families: ['Meiryo UI'] },
  'yu-gothic-ui': { monospace: false, families: ['Yu Gothic UI'] },
  hiragino: { monospace: false, families: ['Hiragino Sans', 'Hiragino Kaku Gothic ProN'] },
  'noto-sans-jp': { monospace: false, families: ['Noto Sans JP', 'Noto Sans CJK JP'] },
  system: { monospace: false, families: null },
};

/** All selectable fonts, in menu order: the fixed-pitch ones, then the proportional ones. */
export const SHEET_FONTS = Object.keys(FONTS) as readonly SheetFontId[];

/** True for a fixed-pitch font, so the menus can group it under "Monospace". */
export function isMonospaceSheetFont(id: SheetFontId): boolean {
  return FONTS[id].monospace;
}

/** The names a device may have the font under; null when every device has it. */
export function sheetFontFamilies(id: SheetFontId): readonly string[] | null {
  return FONTS[id].families;
}

/** The font a file calls `name` (in either language, whatever its width and case), or null when it is not one of these. */
export function sheetFontNamed(name: string): SheetFontId | null {
  const key = (text: string): string => text.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  const wanted = key(name);
  return SHEET_FONTS.find((id) => FONTS[id].families?.some((family) => key(family) === wanted)) ?? null;
}

/**
 * BIZ UD Gothic is the default: bundled with Windows 10 (1809+) / 11, the
 * primary target, and fixed-pitch so kana/kanji and digits line up across
 * cells. Other platforms reach Hiragino / Noto CJK through its fallback chain.
 */
export const DEFAULT_SHEET_FONT: SheetFontId = 'biz-ud';

/** The CSS custom property overridden on the document root. */
export const SHEET_FONT_PROPERTY = '--font-sheet';

/** The CSS `font-family` value for a font id (one of the `--sheet-font-*` variables). */
export function sheetFontCss(id: SheetFontId): string {
  return `var(--sheet-font-${id})`;
}

/** The i18n label key for a font id (localized in en/ja catalogs). */
export function sheetFontLabelKey(id: SheetFontId): string {
  return `font.${id}`;
}

const STORAGE_KEY = 'refrain-csv-html.sheetFont';

/** True for a recognized font id. */
export function isSheetFontId(value: unknown): value is SheetFontId {
  return typeof value === 'string' && (SHEET_FONTS as readonly string[]).includes(value);
}

/** This browser's font, or `undefined` when none is chosen. */
export function getBrowserSheetFont(): SheetFontId | undefined {
  const stored = safeStorageGet(STORAGE_KEY);
  return isSheetFontId(stored) ? stored : undefined;
}

/** This browser's font, or the default: what a document with no font of its own uses. */
export function getSheetFont(): SheetFontId {
  return getBrowserSheetFont() ?? DEFAULT_SHEET_FONT;
}

/** Set this browser's font, or clear it (`undefined`: the default applies). Does not apply it. */
export function setBrowserSheetFont(id: SheetFontId | undefined): void {
  if (id === undefined) {
    try {
      globalThis.localStorage?.removeItem(STORAGE_KEY);
    } catch {
      // Storage may be unavailable: nothing was stored to remove.
    }
    return;
  }
  safeStorageSet(STORAGE_KEY, id);
}

/**
 * Apply a sheet font to the document root by overriding `--font-sheet`. Safe
 * to call when no document is available (e.g. non-DOM tests): it simply does
 * nothing.
 */
export function applySheetFont(id: SheetFontId = getSheetFont()): void {
  const root = globalThis.document?.documentElement;
  root?.style.setProperty(SHEET_FONT_PROPERTY, sheetFontCss(id));
}

/** Persist and apply a new sheet font (invalid ids fall back to the default). */
export function setSheetFont(id: SheetFontId): SheetFontId {
  const valid = isSheetFontId(id) ? id : DEFAULT_SHEET_FONT;
  safeStorageSet(STORAGE_KEY, valid);
  applySheetFont(valid);
  return valid;
}
