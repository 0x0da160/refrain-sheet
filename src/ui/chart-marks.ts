// SPDX-License-Identifier: MIT
/** The lines of a chart, straight or curved, and what stands at their values (`chart-plot.ts`). */
import { type ChartLine, LINE_WIDTH } from '../core/workbook/chart-lines';
import { SURFACE } from './chart-parts';
import { svgNode } from './svg';

export type Point = readonly [x: number, y: number];

/** How long the dashes of a line and the gaps between them are, each times its width. */
const DASHES = { dash: [4, 3], dot: [1, 2], dashDot: [4, 3, 1, 3] } as const;

/** The path through `points`, or a curve through them. */
export function pathThrough(points: readonly Point[], smooth = false): string {
  const at = (point: Point): string => point.join(',');
  if (!smooth || points.length < 3) {
    return points.map((point, i) => `${i === 0 ? 'M' : 'L'}${at(point)}`).join(' ');
  }
  // At each point the curve goes in the direction from the one before to the one after.
  const handle = (i: number, side: 1 | -1): string => {
    const [before, after] = [points[Math.max(i - 1, 0)], points[Math.min(i + 1, points.length - 1)]];
    const [x, y] = points[i];
    return `${x + (side * (after[0] - before[0])) / 6},${y + (side * (after[1] - before[1])) / 6}`;
  };
  return points
    .map((point, i) => (i === 0 ? `M${at(point)}` : `C${handle(i - 1, 1)} ${handle(i, -1)} ${at(point)}`))
    .join(' ');
}

/** A line along the path `d`; nothing when it is not to be drawn. */
export function lineNode(
  d: string,
  { dash, width = LINE_WIDTH }: ChartLine,
  color: string,
  z: number,
): Node[] {
  if (dash === 'none' || d === '') {
    return [];
  }
  // A point is 4/3 of a pixel.
  const wide = ((width * 4) / 3) * z;
  const gaps = dash && { 'stroke-dasharray': DASHES[dash].map((length) => length * wide).join(' ') };
  const look = { 'stroke-linejoin': 'round', 'stroke-linecap': dash ? 'butt' : 'round', ...gaps };
  return [svgNode('path', { d, fill: 'none', stroke: color, 'stroke-width': wide, ...look })];
}

/** The outlines of the marks around 0, those of the filled ones closed. */
const SHAPES = {
  square: 'M-3.5,-3.5 H3.5 V3.5 H-3.5 Z',
  diamond: 'M0,-5 L5,0 L0,5 L-5,0 Z',
  triangle: 'M0,-4.5 L4.5,3.5 L-4.5,3.5 Z',
  dash: 'M-5,-1.5 H5 V1.5 H-5 Z',
  dot: 'M-2.5,-1.5 H2.5 V1.5 H-2.5 Z',
  x: 'M-3.5,-3.5 L3.5,3.5 M3.5,-3.5 L-3.5,3.5',
  plus: 'M0,-4.5 V4.5 M-4.5,0 H4.5',
  star: 'M0,-4.5 V4.5 M-4,-2.25 L4,2.25 M4,-2.25 L-4,2.25',
} as const;

/** What stands at the point `at` of a line: a circle, unless another mark or none is set. */
export function markNode(marker: ChartLine['marker'], [cx, cy]: Point, color: string, z: number): SVGElement {
  const ringed = { fill: color, stroke: SURFACE, 'stroke-width': 2 * z };
  if (marker === undefined) {
    return svgNode('circle', { cx, cy, r: 4 * z, ...ringed });
  }
  if (marker === 'none') {
    return svgNode('circle', { cx, cy, r: 8 * z, fill: 'transparent' });
  }
  const d = SHAPES[marker];
  const look: Record<string, string | number> = d.endsWith('Z')
    ? { fill: color, stroke: SURFACE, 'stroke-width': 1.5, 'paint-order': 'stroke' }
    : { fill: 'none', stroke: color, 'stroke-width': 1.75 };
  return svgNode('path', { d, transform: `translate(${cx} ${cy}) scale(${z})`, ...look });
}
