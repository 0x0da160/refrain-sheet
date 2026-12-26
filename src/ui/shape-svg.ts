// SPDX-License-Identifier: MIT
/**
 * The drawing of one shape or line (`src/core/workbook/sheet/objects.ts`) as
 * SVG: its figure, its fill, and its line with the dashes and heads it has.
 * Colors come only from validated `#rrggbb` values, and path data only from
 * the figures the app knows or from outlines checked when they were read.
 */
import type { FillGradient } from '../core/workbook/cell/fill';
import {
  drawShape,
  isLineForm,
  isShapeForm,
  type PartFill,
  type Route,
  routeLine,
  scaleOutline,
  type ShapeDrawing,
  type TextArea,
} from '../core/workbook/shape';
import { isLineKind, type LineHead, objectDefaults, type SheetObject } from '../core/workbook/sheet/objects';
import { controlTextArea } from '../core/workbook/sheet/controls';
import { controlNodes } from './control-svg';
import { svgNode } from './svg';

type Spot = readonly [x: number, y: number];

/** How long the dashes of a line and the gaps between them are, each times its width. */
const DASHES = { dash: [4, 3], dot: [1, 2], dashDot: [4, 3, 1, 3] } as const;

/** What a part of a figure is mixed with, and how much of that: light from above, shade on the far sides. */
const SHADES: Readonly<Record<Exclude<PartFill, 'none'>, readonly [toward: number, share: number]>> = {
  lighten: [255, 0.4],
  lightenLess: [255, 0.2],
  darken: [0, 0.4],
  darkenLess: [0, 0.2],
};

function shaded(color: string, fill: PartFill | undefined): string {
  if (fill === undefined || color === 'none') {
    return color;
  }
  if (fill === 'none') {
    return 'none';
  }
  const [toward, share] = SHADES[fill];
  const channel = (at: number): string => {
    const own = parseInt(color.slice(at, at + 2), 16);
    return Math.round(own + (toward - own) * share)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

/** A line or arrow's start and end points inside its box (see `SheetObject.flipH`). */
export function lineEnds(
  o: SheetObject,
  w: number,
  h: number,
): { x1: number; y1: number; x2: number; y2: number } {
  const x1 = o.flipH ? w : 0;
  const y1 = o.flipV ? h : 0;
  return { x1, y1, x2: w - x1, y2: h - y1 };
}

/** The figure of a shape that is not a plain rectangle or ellipse, before mirroring. */
function figureOf(o: SheetObject, w: number, h: number): ShapeDrawing | null {
  if (o.outline) {
    return scaleOutline(o.outline, w, h);
  }
  return isShapeForm(o.shape) ? drawShape(o.shape, w, h, o.handles) : null;
}

/** Where a shape's text goes in its box of `w` by `h` pixels. */
export function textAreaOf(o: SheetObject, w: number, h: number): TextArea {
  if (o.control) {
    return controlTextArea(o.control, w, h);
  }
  // An ellipse's text stays in the largest box that fits inside.
  const [dx, dy] = o.kind === 'ellipse' ? [w, h].map((size) => (size / 2) * (1 - Math.SQRT1_2)) : [0, 0];
  const [left, top, right, bottom] = figureOf(o, w, h)?.text ?? [dx, dy, w - dx, h - dy];
  const [a, b] = o.flipH ? [w - right, w - left] : [left, right];
  const [c, d] = o.flipV ? [h - bottom, h - top] : [top, bottom];
  return [a, c, b, d];
}

/** How far a shape or a line of its own size goes: over its box where its handles do, such as the tip of a balloon. */
export function reachOf(o: SheetObject): [left: number, top: number, right: number, bottom: number] {
  const { width: w, height: h } = o;
  let points: Spot[] = [];
  if (isLineForm(o.shape)) {
    points = routeLine(o.shape, w, h, o.handles).pieces.flat() as Spot[];
  } else if (isShapeForm(o.shape)) {
    // Each command ends with the point it goes to.
    points = drawShape(o.shape, w, h, o.handles).parts.flatMap(({ d }) =>
      [...d.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)(?=[A-Z]|$)/g)].map((own): Spot => [
        Number(own[1]),
        Number(own[2]),
      ]),
    );
  }
  const [xs, ys] = [0, 1].map((i) => [0, i === 0 ? w : h, ...points.map((point) => point[i])]);
  const [left, top, right, bottom] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  return [
    o.flipH ? w - right : left,
    o.flipV ? h - bottom : top,
    o.flipH ? w - left : right,
    o.flipV ? h - top : bottom,
  ];
}

let gradients = 0;

/** A gradient over a box of `w` by `h`, and the paint that refers to it. */
function gradientPaint(
  { angle, center, stops }: FillGradient,
  w: number,
  h: number,
): { node: SVGElement; paint: string } {
  gradients += 1;
  const id = `shape-fill-${gradients}`;
  const place = { id, gradientUnits: 'userSpaceOnUse' };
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
  return { node, paint: `url(#${id})` };
}

const dashes = (o: SheetObject, width: number): Record<string, string> =>
  o.dash
    ? {
        'stroke-dasharray': DASHES[o.dash].map((length) => length * width).join(' '),
        'stroke-linecap': 'butt',
      }
    : {};

/** The parts of a rectangle, an ellipse or another figure, inside the box by half its line. */
function bodyNodes(o: SheetObject, w: number, h: number, stroke: string, width: number): SVGElement[] {
  const fill = o.fill ?? objectDefaults(o.kind).fill;
  const inset = stroke === 'none' ? 0 : width / 2;
  const [iw, ih] = [Math.max(0, w - 2 * inset), Math.max(0, h - 2 * inset)];
  const gradient = o.fillGradient && fill !== 'none' ? gradientPaint(o.fillGradient, w, h) : null;
  const line = { stroke, 'stroke-width': stroke === 'none' ? 0 : width, ...dashes(o, width) };
  const defs = gradient ? [svgNode('defs', {})] : [];
  if (gradient) defs[0].append(gradient.node);
  const paint = { fill: gradient?.paint ?? fill, ...line };
  const figure = figureOf(o, iw, ih);
  if (!figure) {
    const node =
      o.kind === 'ellipse'
        ? svgNode('ellipse', { cx: w / 2, cy: h / 2, rx: iw / 2, ry: ih / 2, ...paint })
        : svgNode('rect', { x: inset, y: inset, width: iw, height: ih, ...paint });
    return [...defs, node];
  }
  const [flipX, flipY] = [o.flipH ? -1 : 1, o.flipV ? -1 : 1];
  const group = svgNode('g', {
    transform:
      `translate(${o.flipH ? w - inset : inset} ${o.flipV ? h - inset : inset})` +
      (o.flipH || o.flipV ? ` scale(${flipX} ${flipY})` : ''),
  });
  for (const part of figure.parts) {
    group.append(
      svgNode('path', {
        d: part.d,
        ...line,
        fill: part.fill === undefined ? paint.fill : shaded(fill, part.fill),
        ...(part.stroke === false ? { stroke: 'none' } : {}),
        'stroke-linejoin': 'round',
        'fill-rule': 'evenodd',
      }),
    );
  }
  return [...defs, group];
}

/** The head at `tip` of a line that comes from `from`, and how much shorter the line is for it. */
function headAt(
  head: LineHead,
  tip: Spot,
  from: Spot,
  { color, width, size }: { color: string; width: number; size: number },
): { node: SVGElement; cut: number } {
  const length = Math.hypot(tip[0] - from[0], tip[1] - from[1]) || 1;
  const [ux, uy] = [(tip[0] - from[0]) / length, (tip[1] - from[1]) / length];
  /** A point `back` from the tip along the line and `aside` from it. */
  const at = (back: number, aside: number): string =>
    `${tip[0] - ux * back - uy * aside},${tip[1] - uy * back + ux * aside}`;
  const side = size * 0.45;
  const filled = (...points: string[]): SVGElement =>
    svgNode('polygon', { points: points.join(' '), fill: color });
  switch (head) {
    case 'open':
      return {
        node: svgNode('polyline', {
          points: [at(size, side), at(0, 0), at(size, -side)].join(' '),
          fill: 'none',
          stroke: color,
          'stroke-width': width,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        }),
        cut: 0,
      };
    case 'stealth':
      return { node: filled(at(0, 0), at(size, side), at(size * 0.65, 0), at(size, -side)), cut: size * 0.5 };
    case 'diamond':
      return { node: filled(at(-side, 0), at(0, side), at(side, 0), at(0, -side)), cut: 0 };
    case 'oval':
      return { node: svgNode('circle', { cx: tip[0], cy: tip[1], r: side, fill: color }), cut: 0 };
    default:
      return { node: filled(at(0, 0), at(size, side), at(size, -side)), cut: size * 0.6 };
  }
}

/** The way of a line from the start to the end of the box, mirrored as it is. */
function routeOf(o: SheetObject, w: number, h: number): Route {
  if (!isLineForm(o.shape)) {
    const { x1, y1, x2, y2 } = lineEnds(o, w, h);
    return { start: [x1, y1], pieces: [[[x2, y2]]] };
  }
  const { start, pieces } = routeLine(o.shape, w, h, o.handles);
  const seen = ([x, y]: Spot): Spot => [o.flipH ? w - x : x, o.flipV ? h - y : y];
  return { start: seen(start), pieces: pieces.map((piece) => piece.map(seen)) };
}

/** `tip` moved by `cut` toward `from`, but not past it. */
function pulled(tip: Spot, from: Spot, cut: number): Spot {
  const length = Math.hypot(tip[0] - from[0], tip[1] - from[1]);
  const share = length === 0 ? 0 : Math.min(1, cut / length);
  return [tip[0] + (from[0] - tip[0]) * share, tip[1] + (from[1] - tip[1]) * share];
}

const pathOf = ({ start, pieces }: Route): string => {
  const at = (points: readonly Spot[]): string => points.map(([x, y]) => `${x} ${y}`).join(' ');
  return `M${at([start])}${pieces.map((piece) => (piece.length === 1 ? 'L' : 'C') + at(piece)).join('')}`;
};

function lineNodes(
  o: SheetObject,
  w: number,
  h: number,
  stroke: string,
  width: number,
  zoom: number,
): SVGElement[] {
  const color = stroke === 'none' ? 'transparent' : stroke;
  const route = routeOf(o, w, h);
  const points = [route.start, ...route.pieces.flat()];
  const last = points.length - 1;
  // Where a line starts and ends in place, as one turning at once does, its direction is that of the next point.
  const before = [...points]
    .reverse()
    .find((p) => Math.hypot(p[0] - points[last][0], p[1] - points[last][1]) > 0.01);
  const after = points.find((p) => Math.hypot(p[0] - points[0][0], p[1] - points[0][1]) > 0.01);
  const look = { color, width, size: Math.max(8 * zoom, width * 3.5) };
  const end =
    o.kind === 'arrow' && o.endHead !== 'none'
      ? headAt(o.endHead ?? 'triangle', points[last], before ?? points[0], look)
      : null;
  const start =
    o.kind === 'arrow' && o.startHead ? headAt(o.startHead, points[0], after ?? points[last], look) : null;
  // The line stops inside a head, so its end does not poke through the tip.
  const pieces = route.pieces.map((piece) => [...piece]);
  if (end && before) {
    const piece = pieces[pieces.length - 1];
    piece[piece.length - 1] = pulled(points[last], before, end.cut);
  }
  const drawn: Route = {
    start: start && after ? pulled(points[0], after, start.cut) : route.start,
    pieces,
  };
  return [
    // A wide invisible stroke underneath, so a thin line is easy to pick.
    svgNode('path', {
      d: pathOf(route),
      class: 'sheet-object-hit',
      fill: 'none',
      stroke: 'transparent',
      'stroke-width': 12,
    }),
    ...[start, end].flatMap((head) => (head ? [head.node] : [])),
    svgNode('path', {
      d: pathOf(drawn),
      fill: 'none',
      stroke: color,
      'stroke-width': width,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      ...dashes(o, width),
    }),
  ];
}

/** The shape's SVG, `w` × `h` pixels, drawn at `zoom`. */
export function shapeSvg(o: SheetObject, w: number, h: number, zoom: number): SVGElement {
  const d = objectDefaults(o.kind);
  const stroke = o.stroke ?? d.stroke;
  const width = (o.strokeWidth ?? d.strokeWidth) * zoom;
  const svg = svgNode('svg', {
    class: 'sheet-object-shape',
    width: Math.max(w, 1),
    height: Math.max(h, 1),
    'aria-hidden': 'true',
  });
  svg.append(
    ...(o.control
      ? controlNodes(o, o.control, w, h, zoom)
      : isLineKind(o.kind)
        ? lineNodes(o, w, h, stroke, width, zoom)
        : bodyNodes(o, w, h, stroke, width)),
  );
  return svg;
}
