// SPDX-License-Identifier: MIT
/** A cell's own font as CSS and a canvas take it. */
import { SHEET_FONT_PROPERTY, SHEET_FONTS, sheetFontCss, sheetFontFamilies } from './sheet-font';
import type { XlsxView } from './state/xlsx-view';

const PX_PER_PT = 4 / 3;

/** A size in points as px, to one decimal (a whole number for every size the menus offer). */
export function pointsToPx(points: number): number {
  return Math.round(points * PX_PER_PT * 10) / 10;
}

/** The CSS `font-family` for a stored family name: the font, then `sheet`, the font of the sheet. */
export function fontFamilyCss(family: string, sheet = 'var(--font-sheet)'): string {
  const id = SHEET_FONTS.find((font) => sheetFontFamilies(font)?.[0] === family);
  return id === undefined ? `"${family}", ${sheet}` : `${sheetFontCss(id)}, ${sheet}`;
}

/** The CSS custom property with the size of text that has none of its own, at 100%. */
export const SHEET_FONT_SIZE_PROPERTY = '--sheet-font-size';

/**
 * Have the sheet show in the font and size a `.xlsx` file gives its cells;
 * with null in the app's own size, in the font `applySheetFont` has set.
 */
export function applyFileFont(view: XlsxView | null): void {
  const style = globalThis.document?.documentElement.style;
  if (view?.family) {
    style?.setProperty(SHEET_FONT_PROPERTY, fontFamilyCss(view.family, sheetFontCss('system')));
  }
  if (view) {
    style?.setProperty(SHEET_FONT_SIZE_PROPERTY, `${pointsToPx(view.size)}px`);
  } else {
    style?.removeProperty(SHEET_FONT_SIZE_PROPERTY);
  }
}
