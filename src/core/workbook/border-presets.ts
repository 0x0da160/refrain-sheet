// SPDX-License-Identifier: MIT
import {
  BORDER_DASH_KEY,
  BORDER_SIDES,
  BORDER_STYLE_KEY,
  BORDER_WIDTH_KEY,
  type BorderDash,
  type BorderLineStyle,
  type BorderSide,
  type BorderSideValue,
  type BorderWidth,
  type CellStylePatch,
  type DiagonalLines,
} from './cell/style';

/**
 * Which borders a Borders preset draws on a selected range: every edge of
 * every cell, the range's outline, only the lines between its cells, one
 * outer edge, a line from corner to corner of every cell, or none at all
 * (which removes every line of every cell).
 */
export type BorderPreset =
  'all' | 'outside' | 'inside' | 'top' | 'bottom' | 'left' | 'right' | 'diagonalDown' | 'diagonalUp' | 'none';

export const BORDER_PRESETS: readonly BorderPreset[] = [
  'all',
  'outside',
  'inside',
  'top',
  'bottom',
  'left',
  'right',
  'diagonalDown',
  'diagonalUp',
  'none',
];

/** The line a preset draws. */
export interface BorderLine {
  readonly color: string;
  readonly lineStyle: BorderLineStyle;
  readonly width: BorderWidth;
  /** A finer line style; `lineStyle` is the nearest to it. */
  readonly dash?: BorderDash;
}

const lineOf = ({ color, lineStyle, width, dash }: BorderLine): BorderSideValue => ({
  color,
  lineStyle,
  width,
  ...(dash ? { dash } : {}),
});

/** A range's bounds, inclusive. */
interface Bounds {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
}

/**
 * The sides `preset` draws on the cell at (`row`, `col`) of `range`. The lines
 * between two cells are drawn once, on the right and bottom sides of the cell
 * before them, so a double line is never stacked on itself.
 */
function presetSides(preset: BorderPreset, range: Bounds, row: number, col: number): BorderSide[] {
  const top = row === range.top;
  const bottom = row === range.bottom;
  const left = col === range.left;
  const right = col === range.right;
  switch (preset) {
    case 'all':
    case 'none':
      return [...BORDER_SIDES];
    case 'outside':
      return BORDER_SIDES.filter(
        (side) =>
          (side === 'borderTop' && top) ||
          (side === 'borderBottom' && bottom) ||
          (side === 'borderLeft' && left) ||
          (side === 'borderRight' && right),
      );
    case 'inside':
      return [...(right ? [] : (['borderRight'] as const)), ...(bottom ? [] : (['borderBottom'] as const))];
    case 'top':
      return top ? ['borderTop'] : [];
    case 'bottom':
      return bottom ? ['borderBottom'] : [];
    case 'left':
      return left ? ['borderLeft'] : [];
    case 'right':
      return right ? ['borderRight'] : [];
    case 'diagonalDown':
    case 'diagonalUp':
      return [];
  }
}

/**
 * The style patch `preset` applies to one cell of `range`, or null when it
 * leaves that cell alone. Drawing presets add their sides and keep the
 * cell's other borders, `diagonal` the other of its two diagonal lines;
 * `none` clears them all.
 */
export function borderPresetPatch(
  preset: BorderPreset,
  line: BorderLine,
  range: Bounds,
  row: number,
  col: number,
  diagonal?: DiagonalLines,
): CellStylePatch | null {
  if (preset === 'diagonalDown' || preset === 'diagonalUp') {
    const lines = preset === 'diagonalUp' ? 'up' : 'down';
    const both = diagonal !== undefined && diagonal !== lines;
    return { borderDiagonal: { ...lineOf(line), lines: both ? 'both' : lines } };
  }
  const sides = presetSides(preset, range, row, col);
  if (sides.length === 0) {
    return null;
  }
  const patch: CellStylePatch = preset === 'none' ? { borderDiagonal: null } : {};
  for (const side of sides) {
    if (preset === 'none') {
      patch[side] = null;
    } else {
      patch[side] = line.color;
      patch[BORDER_STYLE_KEY[side]] = line.lineStyle;
      patch[BORDER_WIDTH_KEY[side]] = line.width;
      if (line.dash) patch[BORDER_DASH_KEY[side]] = line.dash;
    }
  }
  return patch;
}
