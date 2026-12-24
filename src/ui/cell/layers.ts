// SPDX-License-Identifier: MIT
/**
 * What CSS has no property for, of a cell's fill and lines: patterns and
 * gradients, lines of dashes and dots, and lines from corner to corner. The
 * first three are layers of the cell's background, made of CSS gradients;
 * the last is a drawing over the cell.
 */
import { type FillGradient, patternTile } from '../../core/workbook/cell/fill';
import { dashPattern } from '../../core/workbook/cell/line-dash';
import {
  BORDER_WIDTH_PX,
  type BorderSide,
  type BorderSideValue,
  type CellStyle,
  diagonalValue,
} from '../../core/workbook/cell/style';
import { svgNode } from '../svg';

/** One layer of a background, each part as CSS writes it. */
export interface Layer {
  image: string;
  position: string;
  size: string;
  repeat: 'repeat' | 'no-repeat';
}

/** The color of a pattern that names none. */
const PATTERN_COLOR = '#000000';

function gradientImage({ angle, center, stops }: FillGradient): string {
  const colors = stops.map(({ at, color }) => `${color} ${at * 100}%`).join(', ');
  return center
    ? `radial-gradient(farthest-corner at ${center.x * 100}% ${center.y * 100}%, ${colors})`
    : `linear-gradient(${(angle ?? 0) + 90}deg, ${colors})`;
}

/** The layers of a fill that is more than one color. */
export function fillLayers(style: CellStyle | null): Layer[] {
  if (style?.fillGradient) {
    const image = gradientImage(style.fillGradient);
    return [{ image, position: '0 0', size: '100% 100%', repeat: 'no-repeat' }];
  }
  if (!style?.fillPattern) {
    return [];
  }
  const color = style.patternColor ?? PATTERN_COLOR;
  const { width, height, pieces } = patternTile(style.fillPattern);
  // Each piece is the quarter of a turn up and to the left of its right bottom corner.
  return pieces.map(({ x, y, width: length }) => ({
    image: `conic-gradient(from 270deg at ${length}px 1px, ${color} 90deg, transparent 0)`,
    position: `${x}px ${y}px`,
    size: `${width}px ${height}px`,
    repeat: 'repeat',
  }));
}

/** Where the line of a side is in the cell, and the way it runs. */
const EDGES: Record<BorderSide, { position: string; along: boolean }> = {
  borderTop: { position: '0 0', along: true },
  borderBottom: { position: '0 100%', along: true },
  borderLeft: { position: '0 0', along: false },
  borderRight: { position: '100% 0', along: false },
};

/** The layer of a line of dashes and dots, under a border that is see-through. */
export function dashLayer(side: BorderSide, line: BorderSideValue): Layer {
  const { position, along } = EDGES[side];
  const px = BORDER_WIDTH_PX[line.width];
  const slanted = line.dash === 'slantDashDot';
  // Along a slanted direction the same lengths of the line are shorter.
  const scale = slanted ? Math.SQRT1_2 : 1;
  let at = 0;
  const stops = dashPattern(line).map((length, i) => {
    const from = at;
    at += length * scale;
    return `${i % 2 === 0 ? line.color : 'transparent'} ${from}px ${at}px`;
  });
  const direction = along ? (slanted ? 135 : 90) : slanted ? 135 : 180;
  return {
    image: `repeating-linear-gradient(${direction}deg, ${stops.join(', ')})`,
    position,
    size: along ? `100% ${px}px` : `${px}px 100%`,
    repeat: 'no-repeat',
  };
}

/** Give a cell these layers, the first on top, or none. */
export function paintLayers(cell: HTMLElement, layers: readonly Layer[]): void {
  const list = (part: keyof Layer): string => layers.map((layer) => layer[part]).join(', ');
  const { style } = cell;
  style.backgroundImage = list('image');
  style.backgroundPosition = list('position');
  style.backgroundSize = list('size');
  style.backgroundRepeat = list('repeat');
  // The lines of the borders are layers too, so they start at its outer edge.
  style.backgroundOrigin = layers.length > 0 ? 'border-box' : '';
}

/** The drawing of the lines through a cell from corner to corner, or null when it has none. */
export function diagonalNode(style: CellStyle | null): SVGElement | null {
  const line = diagonalValue(style);
  if (!line) {
    return null;
  }
  const { color, lines, lineStyle, width } = line;
  const px = BORDER_WIDTH_PX[width];
  const double = lineStyle === 'double' && !line.dash;
  const svg = svgNode('svg', { class: 'cell-diagonal', 'aria-hidden': 'true', focusable: 'false' });
  const draw = (up: boolean): void => {
    for (const shift of double ? [-px, px] : [0]) {
      svg.append(
        svgNode('line', {
          x1: '0',
          y1: up ? '100%' : '0',
          x2: '100%',
          y2: up ? '0' : '100%',
          stroke: color,
          'stroke-width': double ? 1 : px,
          ...(shift ? { transform: `translate(0 ${shift})` } : {}),
          ...(double || lineStyle === 'solid' ? {} : { 'stroke-dasharray': dashPattern(line).join(' ') }),
        }),
      );
    }
  };
  if (lines !== 'down') draw(true);
  if (lines !== 'up') draw(false);
  return svg;
}
