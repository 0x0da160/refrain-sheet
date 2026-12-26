// SPDX-License-Identifier: MIT
/**
 * The drawing of a part of a form (`src/core/workbook/sheet/controls.ts`),
 * all but its label: as light as paper in every theme, as shapes are.
 */
import { halfWidths } from '../core/interchange/xlsx/sizes';
import {
  ARROW_WIDTH,
  controlTextArea,
  GROUP_TOP,
  MARK_LEFT,
  MARK_SIZE,
  type ObjectControl,
} from '../core/workbook/sheet/controls';
import type { SheetObject } from '../core/workbook/sheet/objects';
import { svgNode } from './svg';

const FACE = '#f0f0f0';
const EDGE = '#8c8c8c';
const INK = '#404040';

/** The size of a label without one, in points, and how many pixels one is. */
const LABEL_SIZE = 9;
const PX_PER_POINT = 96 / 72;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The parts of `o`, whose control is `control`, in a box of `w` by `h` pixels at `zoom`. */
export function controlNodes(
  o: SheetObject,
  control: ObjectControl,
  w: number,
  h: number,
  zoom: number,
): SVGElement[] {
  const all = { x: 0, y: 0, w, h };
  const fill = o.fill ?? 'none';
  const stroke = o.stroke ?? 'none';
  const line = (o.strokeWidth ?? 1) * zoom;
  const body = (own: Box, radius: number): SVGElement[] => {
    const inset = stroke === 'none' ? 0 : line / 2;
    return fill === 'none' && stroke === 'none'
      ? []
      : [box(own, inset, { fill, stroke, 'stroke-width': stroke === 'none' ? 0 : line, rx: radius * zoom })];
  };
  switch (control.type) {
    case 'button':
      return body(all, 3);
    case 'checkbox':
    case 'radio':
      return [...body(all, 0), ...markNodes(o, control, h, zoom)];
    case 'group':
      return [groupFrame(o, w, h, zoom)];
    case 'dropdown': {
      const width = Math.min(w, ARROW_WIDTH * zoom);
      return [...body(all, 2), ...arrowButton({ x: w - width, y: 0, w: width, h }, 'down', zoom)];
    }
    case 'spinner':
      return [
        ...arrowButton({ ...all, h: h / 2 }, 'up', zoom),
        ...arrowButton({ ...all, y: h / 2, h: h / 2 }, 'down', zoom),
      ];
    case 'scrollbar':
      return scrollNodes(w, h, zoom);
    default:
      return body(all, 0);
  }
}

/** A rectangle inside of `own` by `inset`. */
const box = ({ x, y, w, h }: Box, inset: number, attrs: Record<string, string | number>): SVGElement =>
  svgNode('rect', {
    x: x + inset,
    y: y + inset,
    width: Math.max(0, w - 2 * inset),
    height: Math.max(0, h - 2 * inset),
    ...attrs,
  });

/** The box of a checkbox or the ring of a radio button, level with the label, and what says that it is chosen. */
function markNodes(
  { valign }: SheetObject,
  { type, state }: ObjectControl,
  h: number,
  zoom: number,
): SVGElement[] {
  const size = Math.min(MARK_SIZE * zoom, h);
  const room = Math.max(0, h - size);
  const x = MARK_LEFT * zoom;
  const y = valign === 'top' ? Math.min(room, 2 * zoom) : valign === 'bottom' ? room : room / 2;
  const [cx, cy] = [x + size / 2, y + size / 2];
  const edge = { stroke: INK, 'stroke-width': zoom };
  if (type === 'radio') {
    const ring = svgNode('circle', { cx, cy, r: Math.max(0, (size - zoom) / 2), fill: '#ffffff', ...edge });
    return state ? [ring, svgNode('circle', { cx, cy, r: size * 0.24, fill: INK })] : [ring];
  }
  const square = (fill: string): SVGElement =>
    box({ x, y, w: size, h: size }, zoom / 2, { fill, rx: 1.5 * zoom, ...edge });
  if (state === 'mixed') {
    return [square('#ffffff'), box({ x, y, w: size, h: size }, size * 0.28, { fill: INK })];
  }
  const at = (dx: number, dy: number): string => `${x + size * dx} ${y + size * dy}`;
  const tick = svgNode('path', {
    ...{ d: `M${at(0.24, 0.52)}L${at(0.43, 0.71)}L${at(0.77, 0.3)}`, fill: 'none', stroke: INK },
    ...{ 'stroke-width': 1.8 * zoom, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
  });
  return state ? [square('#ffffff'), tick] : [square('#ffffff')];
}

/** The frame of a group, open at the top where its label is. */
function groupFrame(o: SheetObject, w: number, h: number, zoom: number): SVGElement {
  const half = zoom / 2;
  const top = Math.min(h - half, GROUP_TOP * zoom);
  const letters = halfWidths(o.text ?? '') * (o.fontSize ?? LABEL_SIZE) * PX_PER_POINT * 0.5;
  const [start] = controlTextArea({ type: 'group' }, w / zoom, h / zoom);
  const from = Math.min(w - half, start * zoom);
  const to = letters === 0 ? from : Math.min(w - half, from + (letters + 6) * zoom);
  return svgNode('path', {
    d: `M${from} ${top}L${half} ${top}L${half} ${h - half}L${w - half} ${h - half}L${w - half} ${top}L${to} ${top}`,
    ...{ fill: 'none', stroke: o.stroke ?? EDGE, 'stroke-width': zoom },
  });
}

type Way = 'up' | 'down' | 'left' | 'right';

function arrowButton(own: Box, way: Way, zoom: number): SVGElement[] {
  const [cx, cy] = [own.x + own.w / 2, own.y + own.h / 2];
  const size = Math.min(4 * zoom, own.w / 3, own.h / 3);
  // Drawn for the one that points down, and turned.
  const turned = ([dx, dy]: readonly [number, number]): string => {
    const [x, y] =
      way === 'down' ? [dx, dy] : way === 'up' ? [-dx, -dy] : way === 'left' ? [-dy, dx] : [dy, -dx];
    return `${cx + x * size} ${cy + y * size}`;
  };
  const corners = [[-1, -0.5] as const, [1, -0.5] as const, [0, 0.6] as const].map(turned);
  return [
    box(own, zoom / 2, { fill: FACE, stroke: EDGE, 'stroke-width': zoom, rx: 2 * zoom }),
    svgNode('path', { d: `M${corners.join('L')}Z`, fill: INK }),
  ];
}

/** A bar with an arrow at each end, across or down as its box is, and its slider at the start. */
function scrollNodes(w: number, h: number, zoom: number): SVGElement[] {
  const isAcross = w > h;
  const [length, breadth] = isAcross ? [w, h] : [h, w];
  const end = Math.min(length / 2, breadth);
  const part = (from: number, size: number): Box =>
    isAcross ? { x: from, y: 0, w: size, h } : { x: 0, y: from, w, h: size };
  const slider = Math.max(0, Math.min(length - 2 * end, breadth));
  return [
    box({ x: 0, y: 0, w, h }, zoom / 2, { fill: '#ffffff', stroke: EDGE, 'stroke-width': zoom }),
    ...arrowButton(part(0, end), isAcross ? 'left' : 'up', zoom),
    box(part(end, slider), zoom / 2, { fill: FACE, stroke: EDGE, 'stroke-width': zoom }),
    ...arrowButton(part(length - end, end), isAcross ? 'right' : 'down', zoom),
  ];
}
