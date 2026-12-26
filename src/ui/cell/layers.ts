// SPDX-License-Identifier: MIT
/**
 * What CSS has no property for, of a cell's fill and lines: patterns and
 * gradients, the bars of conditional formats, lines of dashes and dots, lines
 * from corner to corner, icons, small charts and pictures. All but the lines
 * from corner to corner and what follows them are layers of the cell's
 * background, made of CSS gradients; those are drawings in the cell.
 */
import { t } from '../../app/i18n';
import { imageDataUrl } from '../../app/picture-image';
import { type FillGradient, patternTile } from '../../core/workbook/cell/fill';
import { dashPattern } from '../../core/workbook/cell/line-dash';
import {
  BORDER_WIDTH_PX,
  type BorderSide,
  type BorderSideValue,
  type CellStyle,
  diagonalValue,
} from '../../core/workbook/cell/style';
import { ICON_BOX, iconDrawing } from '../../core/workbook/conditional/icons';
import { BAR_INSET, type CellBar, FADED } from '../../core/workbook/conditional/scale';
import type { IconChoice } from '../../core/workbook/conditional/rule';
import type { CellPicture, ShownStyle } from '../../core/workbook/conditional/shown';
import { el } from '../dom';
import { svgNode } from '../svg';
import { sparklineNode } from './sparkline';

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

/** What is painted in a cell over its one color: a bar, then the rest of its fill. */
export const fillLayers = (style: ShownStyle | null): Layer[] =>
  style?.bar ? [...barLayers(style.bar), ...ownLayers(style)] : ownLayers(style);

/** The layers of a fill that is more than one color. */
function ownLayers(style: CellStyle | null): Layer[] {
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

const round = (n: number): number => Math.round(n * 1000) / 1000;

/** Along an axis of the cell: the part `size` of the room for a bar, from the part `from` of it on. */
function along(from: number, size: number): { position: string; size: string } {
  const free = 1 - size;
  // A percentage of a position counts from what the layer leaves free.
  const part = free > 0 ? from / free : 0;
  return {
    position: `calc(${round(part * 100)}% + ${round(BAR_INSET * (1 - 2 * part))}px)`,
    size: `calc(${round(size * 100)}% - ${round(2 * BAR_INSET * size)}px)`,
  };
}

/** A line across the cell at the part `at` of the room for a bar, `shift` px further on. */
const lineAt = (at: number, shift: number): string =>
  `calc(${round(at * 100)}% + ${round(BAR_INSET + shift - at * (2 * BAR_INSET - 1))}px)`;

function barLayers({ from, to, color, gradient, border, axis }: CellBar): Layer[] {
  const plain = (own: string): string => `linear-gradient(${own}, ${own})`;
  const layers: Layer[] = [];
  const add = (image: string, x: string, y: string, w: string, h: string): void => {
    layers.push({ image, position: `${x} ${y}`, size: `${w} ${h}`, repeat: 'no-repeat' });
  };
  if (axis) {
    const own = axis.color ?? 'currentcolor';
    const dashes = `repeating-linear-gradient(180deg, ${own} 0 2px, transparent 2px 4px)`;
    add(dashes, lineAt(axis.at, 0), '0', '1px', '100%');
  }
  const [start, end] = [Math.min(from, to), Math.max(from, to)];
  if (end <= start) {
    return layers;
  }
  const x = along(start, end - start);
  const height = `calc(100% - ${2 * BAR_INSET}px)`;
  if (border !== undefined) {
    const line = plain(border);
    add(line, x.position, `${BAR_INSET}px`, x.size, '1px');
    add(line, x.position, `calc(100% - ${BAR_INSET}px)`, x.size, '1px');
    add(line, lineAt(start, 0), '50%', '1px', height);
    add(line, lineAt(end, -1), '50%', '1px', height);
  }
  const image = gradient
    ? `linear-gradient(${from < to ? 90 : 270}deg, ${color}, ${color}${FADED})`
    : plain(color);
  add(image, x.position, '50%', x.size, height);
  return layers;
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

/** What is drawn in a cell over its background: a picture, the lines through it, and the icon of a conditional format. */
export const drawings = (style: ShownStyle | null): Array<SVGElement | HTMLElement> =>
  [
    sparklineOf(style),
    style?.picture ? pictureNode(style, style.picture) : null,
    diagonalNode(style),
    style?.icon ? iconNode(style, style.icon) : null,
  ].filter((node) => node !== null);

/** A picture in place of the cell's value, as large as fits, placed as the cell's text would be. */
function pictureNode(style: ShownStyle, { image, alt }: CellPicture): HTMLElement {
  const node = el('img', {
    className: 'cell-picture',
    attrs: { src: imageDataUrl(image), alt: alt || t('object.kind.image'), draggable: 'false' },
  });
  const across = { left: 'left', center: 'center', right: 'right' }[style.horizontalAlign ?? 'center'];
  const down = { top: 'top', middle: 'center', bottom: 'bottom' }[style.verticalAlign ?? 'middle'];
  node.style.objectPosition = `${across} ${down}`;
  return node;
}

function sparklineOf(style: ShownStyle | null): SVGElement | null {
  const picture = style?.sparkline?.();
  return picture ? sparklineNode(picture) : null;
}

/** An icon as large as the text of its cell, at the start of it, or in place of the text where that would be. */
function iconNode(style: ShownStyle, icon: IconChoice): SVGElement {
  const place = style.hidesValue ? (style.horizontalAlign ?? 'left') : 'left';
  return iconPicture(icon, `cell-icon at-${place} at-${style.verticalAlign ?? 'middle'}`);
}

/** The drawing of an icon. */
export function iconPicture(icon: IconChoice, className = ''): SVGElement {
  const svg = svgNode('svg', {
    class: className,
    viewBox: `0 0 ${ICON_BOX} ${ICON_BOX}`,
    'aria-hidden': 'true',
    focusable: 'false',
  });
  for (const { path, fill, stroke, width } of iconDrawing(icon)) {
    const node = svgNode('path', { d: path, fill: fill ?? 'none' });
    if (stroke !== undefined) {
      node.setAttribute('stroke', stroke);
      node.setAttribute('stroke-width', String(width ?? 1));
    }
    svg.append(node);
  }
  return svg;
}

/** The drawing of the lines through a cell from corner to corner, or null when it has none. */
function diagonalNode(style: CellStyle | null): SVGElement | null {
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
