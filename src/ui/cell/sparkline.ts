// SPDX-License-Identifier: MIT
/** The small chart in a cell as SVG, as large as the cell whatever its size: on the grid, in a print and in a panel. */
import { dotSize, lineWidth, type SparklinePicture } from '../../core/workbook/sparkline/picture';
import { svgNode } from '../svg';

/** The drawing's own units for points of a line, which SVG cannot place by percent. */
const SPAN = 1000;

const percent = (part: number): string => `${Number((part * 100).toFixed(3))}%`;

/** A line whose width follows the zoom, not the size of the cell. */
function stroked(node: SVGElement, color: string, width: number): SVGElement {
  node.setAttribute('stroke', color);
  node.style.strokeWidth = `calc(${width}px * var(--sheet-zoom, 1))`;
  return node;
}

export function sparklineNode(picture: SparklinePicture): SVGElement {
  const svg = svgNode('svg', { class: 'cell-sparkline', 'aria-hidden': 'true', focusable: 'false' });
  for (const { x, y, width, height, color } of picture.bars) {
    const [left, top] = [percent(x), percent(y)];
    svg.append(
      svgNode('rect', { x: left, y: top, width: percent(width), height: percent(height), fill: color }),
    );
  }
  if (picture.axis) {
    const y = percent(picture.axis.y);
    svg.append(stroked(svgNode('line', { x1: '0', y1: y, x2: '100%', y2: y }), picture.axis.color, 1));
  }
  if (picture.lines.length > 0) {
    const plane = svgNode('svg', {
      width: '100%',
      height: '100%',
      viewBox: `0 0 ${SPAN} ${SPAN}`,
      preserveAspectRatio: 'none',
    });
    for (const line of picture.lines) {
      const points = line.map(([x, y]) => `${Math.round(x * SPAN)},${Math.round(y * SPAN)}`).join(' ');
      const node = svgNode('polyline', { points, fill: 'none', 'vector-effect': 'non-scaling-stroke' });
      plane.append(stroked(node, picture.color, lineWidth(picture)));
    }
    svg.append(plane);
  }
  for (const { x, y, color } of picture.dots) {
    // A line that goes nowhere, with round ends: its width is a size that follows the zoom.
    const [cx, cy] = [percent(x), percent(y)];
    svg.append(stroked(svgNode('line', { x1: cx, y1: cy, x2: cx, y2: cy }), color, dotSize(picture)));
  }
  return svg;
}
