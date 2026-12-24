// SPDX-License-Identifier: MIT
/** Which cells may need more height than a row has by default, and which wrap their text. */
import type { CellStyle } from './style';

/** The largest font, in points, that a row of the default height shows in full. */
const ONE_ROW_FONT = 12.5;

const isLarge = (format: { fontSize?: number }): boolean => (format.fontSize ?? 0) > ONE_ROW_FONT;

/** Whether the text of a cell goes on in the next line; `sheet` says so for cells that do not. */
export const wrapsText = (style: CellStyle | null | undefined, sheet: boolean): boolean =>
  style?.spread === 'justify' || style?.spread === 'distributed' || (style?.wrap ?? sheet);

/** Whether text with this look may need a taller row, on a sheet that does not wrap text. */
export const mayNeedHeight = (style: CellStyle): boolean =>
  wrapsText(style, false) ||
  style.rotation !== undefined ||
  isLarge(style) ||
  (style.runs?.some(isLarge) ?? false);
