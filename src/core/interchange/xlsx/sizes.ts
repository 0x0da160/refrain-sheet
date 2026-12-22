// SPDX-License-Identifier: MIT
/**
 * Column widths and row heights between the format's units and the app's
 * pixels. The format counts a column's width in digits of the workbook's
 * default font, and a row's height in points.
 */

/** Pixels per point. */
export const PX_PER_POINT = 4 / 3;
/** How much wider the padding of the app's cells is than the 5 px the format allows for, px. */
export const EXTRA_PADDING = 7;
/** What a column width leaves for padding and the grid line, px. */
export const CELL_CHROME = 5;

/** Fonts whose digits are 8 px wide at 11 points; the others' are 7. */
const WIDE_DIGITS =
  /[\u0250-\uffff]|gothic|mincho|meiryo|gulim|simsun|hiragino|noto sans|liberation sans|segoe|tahoma|verdana|helvetica|arial(?! narrow)|consolas|courier/i;

/** The width of a digit in the workbook's default font, px. */
export function digitWidth(family: string | null, points: number): number {
  return Math.max(1, Math.round(((WIDE_DIGITS.test(family ?? '') ? 8 : 7) * points) / 11));
}

/** A column width of the format in pixels. */
export function widthToPixels(width: number, digit: number): number {
  return Math.trunc(((256 * Math.max(0, width) + Math.trunc(128 / digit)) / 256) * digit);
}

/** The column width of the format that comes to `px` pixels, at most the widest it allows. */
export function pixelsToWidth(px: number, digit: number): number {
  return Math.min(255, Math.round((px / digit) * 256) / 256);
}

/** Characters as wide as two digits: East Asian wide and full-width forms, and emoji. */
const FULL_WIDTH =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\ud83c-\ud83e][\udc00-\udfff]|[\ud840-\ud87f][\udc00-\udfff]/g;
const SURROGATES = /[\ud800-\udbff][\udc00-\udfff]/g;

/** The width of `text` in half-width characters. */
export function halfWidths(text: string): number {
  // eslint-disable-next-line no-control-regex
  if (/^[\u0000-\u024f]*$/.test(text)) {
    return text.length;
  }
  const length = text.length - (text.match(SURROGATES)?.length ?? 0);
  return length + (text.match(FULL_WIDTH)?.length ?? 0);
}
