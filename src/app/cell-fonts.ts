// SPDX-License-Identifier: MIT
/** A cell's own font as CSS and a canvas take it. */
import { SHEET_FONTS, sheetFontCss, sheetFontFamilies } from './sheet-font';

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
