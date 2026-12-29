// SPDX-License-Identifier: MIT
/**
 * Fills of more than one color (`src/core/workbook/shape/fills.ts`) as SVG:
 * the node that says how one looks, and the paint that refers to it. Colors
 * come only from validated `#rrggbb` values.
 */
import type { FillGradient } from '../core/workbook/cell/fill';
import { DRAWN_TILE, type DrawnFill, drawnPieces, isPatternFill } from '../core/workbook/shape/fills';
import { svgNode } from './svg';

/** What is to be put in the drawing, and what fills something with it. */
interface Paint {
  node: SVGElement;
  paint: string;
}

let known = 0;

/** A name no other node of the page has. */
function named(node: SVGElement): Paint {
  known += 1;
  node.id = `fill-${known}`;
  return { node, paint: `url(#${node.id})` };
}

/** A gradient over a box of `w` by `h`; without a size, over whatever it fills. */
function gradientPaint({ angle, center, stops }: FillGradient, size?: readonly [number, number]): Paint {
  const [w, h] = size ?? [1, 1];
  const place = { gradientUnits: size ? 'userSpaceOnUse' : 'objectBoundingBox' };
  let node: SVGElement;
  if (center) {
    const [cx, cy] = [center.x * w, center.y * h];
    const [rx, ry] = [Math.max(cx, w - cx) * Math.SQRT2, Math.max(cy, h - cy) * Math.SQRT2];
    node = svgNode('radialGradient', {
      ...place,
      cx: 0,
      cy: 0,
      r: 1,
      gradientTransform: `translate(${cx} ${cy}) scale(${rx || 1} ${ry || 1})`,
    });
  } else {
    const turn = ((angle ?? 0) * Math.PI) / 180;
    const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
    // The ends are level with the corners, as in a cell.
    const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
    node = svgNode('linearGradient', {
      ...place,
      x1: w / 2 - dx * half,
      y1: h / 2 - dy * half,
      x2: w / 2 + dx * half,
      y2: h / 2 + dy * half,
    });
  }
  node.append(...stops.map(({ at, color }) => svgNode('stop', { offset: at, 'stop-color': color })));
  return named(node);
}

/** What `fill` looks like on something of the color `color` and, for a gradient, of the size `size`, at `zoom`. */
export function fillPaint(
  fill: DrawnFill,
  color: string,
  zoom: number,
  size?: readonly [width: number, height: number],
): Paint {
  if (!isPatternFill(fill)) {
    return gradientPaint(fill, size);
  }
  const side = { width: DRAWN_TILE, height: DRAWN_TILE };
  const node = svgNode('pattern', {
    ...side,
    patternUnits: 'userSpaceOnUse',
    patternTransform: `scale(${zoom})`,
    'shape-rendering': 'crispEdges',
  });
  const d = drawnPieces(fill.pattern)
    .map(({ x, y, width }) => `M${x},${y}h${width}v1h-${width}z`)
    .join('');
  node.append(svgNode('rect', { ...side, fill: fill.back }), svgNode('path', { d, fill: color }));
  return named(node);
}
