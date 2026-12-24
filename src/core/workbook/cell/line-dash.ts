// SPDX-License-Identifier: MIT
/** The dashes of the lines around and through a cell. */
import { BORDER_WIDTH_PX, type BorderSideValue } from './style';

/** Drawn and left out in turn, for a line as thick as 1. */
const DASHES: Readonly<Record<string, readonly number[]>> = {
  dashed: [4, 3],
  dotted: [1, 1],
  dashDot: [8, 3, 3, 3],
  dashDotDot: [8, 3, 3, 3, 3, 3],
  slantDashDot: [8, 2, 4, 2],
  hair: [1, 2],
};

/** The lengths a line is drawn and left out for in turn, in pixels; none for a solid one. */
export function dashPattern({ lineStyle, dash, width }: BorderSideValue): number[] {
  const px = BORDER_WIDTH_PX[width];
  // Dashes as long as those of a thin line would be squares on a thick one.
  const scale = lineStyle === 'dotted' && !dash ? px : (px + 1) / 2;
  return (DASHES[dash ?? lineStyle] ?? []).map((length) => length * scale);
}
