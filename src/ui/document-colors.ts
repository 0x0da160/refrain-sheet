// SPDX-License-Identifier: MIT
/**
 * Document colours (design system D-13): the colours a user puts *into* a
 * document — text and fill colours, conditional-format colours — are data,
 * drawn the same in every theme. The palettes they are chosen from are in
 * `swatch-palettes.ts`; this module has the defaults of a new conditional
 * format, the colours a file already uses, and the chosen palette as a
 * `<datalist>` for a native colour input: browsers that support it (Chromium)
 * show it as one-click suggestions, the others ignore it, and any colour can
 * still be chosen either way.
 */

import { getSwatchPalette } from '../app/prefs/color';
import { isWorkbook, type EditorDocument } from '../core/editor-document';
import { BORDER_SIDES, normalizeHexColor } from '../core/workbook/cell/style';
import { el } from './dom';
import { SWATCH_COLORS } from './swatch-palettes';

/**
 * Conditional-format defaults, stored in the document when a new rule is
 * created. They equal the design system's `--cf-*` tokens (red.100 fill with
 * red.900 text for a highlight; white to green.300 for a colour scale) —
 * tests/ui/document-colors.test.ts keeps the two in sync.
 */
export const CF_DEFAULT_BACKGROUND = '#ffddd9';
export const CF_DEFAULT_TEXT = '#5d0004';
export const CF_DEFAULT_SCALE_MIN_COLOR = '#ffffff';
export const CF_DEFAULT_SCALE_MAX_COLOR = '#8bc191';

/**
 * The colours a workbook already uses — cell text, fill and border colours
 * and sheet tab colours on every sheet — most used first, for the color
 * picker's "Used in this file" row.
 */
export function documentColorsOf(doc: EditorDocument): string[] {
  if (!isWorkbook(doc)) {
    return [];
  }
  const counts = new Map<string, number>();
  const count = (color: string | undefined): void => {
    const hex = color === undefined ? null : normalizeHexColor(color);
    if (hex) {
      counts.set(hex, (counts.get(hex) ?? 0) + 1);
    }
  };
  for (const sheet of doc.sheets) {
    count(sheet.tabColor);
    for (const [, , style] of sheet.collectStyles()) {
      count(style.textColor);
      count(style.backgroundColor);
      count(style.patternColor);
      count(style.borderDiagonal);
      style.fillGradient?.stops.forEach((stop) => count(stop.color));
      for (const side of BORDER_SIDES) {
        count(style[side]);
      }
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([color]) => color);
}

/** The id of the shared `<datalist>` colour inputs point at. */
export const SWATCH_LIST_ID = 'document-swatches';

/**
 * Make sure the shared swatch `<datalist>` exists and offers the palette
 * chosen in the color picker, and return its id.
 */
export function ensureSwatchList(): string {
  let list = document.getElementById(SWATCH_LIST_ID);
  if (!list) {
    list = el('datalist', { attrs: { id: SWATCH_LIST_ID } });
    document.body.append(list);
  }
  const palette = getSwatchPalette();
  if (list.dataset.palette !== palette) {
    list.dataset.palette = palette;
    list.replaceChildren(...SWATCH_COLORS[palette].map((color) => el('option', { attrs: { value: color } })));
  }
  return SWATCH_LIST_ID;
}
