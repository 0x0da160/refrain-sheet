// SPDX-License-Identifier: MIT
/**
 * Draws the fill and the lines of a cell on a canvas as the sheet shows
 * them, for "Copy Image" (`./screenshot-export.ts`). Its text is drawn by
 * `./cell-canvas-text.ts`.
 */
import type { CellVisualStyle } from '../core/screenshot-layout';
import { type FillGradient, type FillPattern, patternTile } from '../core/workbook/cell/fill';
import { dashPattern } from '../core/workbook/cell/line-dash';
import type { LineJoint } from '../core/workbook/cell/line-joint';
import { ICON_BOX, iconDrawing } from '../core/workbook/conditional/icons';
import { dotSize, lineWidth, SPARKLINE_INSET } from '../core/workbook/sparkline/picture';
import { BAR_INSET, type CellBar, FADED } from '../core/workbook/conditional/scale';
import { BORDER_WIDTH_PX, type BorderSideValue, diagonalValue } from '../core/workbook/cell/style';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The color of a pattern that names none. */
const PATTERN_COLOR = '#000000';

// ----- Fills -----

function linearGradient(ctx: CanvasRenderingContext2D, angle: number, { x, y, w, h }: Box): CanvasGradient {
  const turn = (angle * Math.PI) / 180;
  const [dx, dy] = [Math.cos(turn), Math.sin(turn)];
  // As long as CSS makes it: the ends are level with the corners.
  const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
  const [cx, cy] = [x + w / 2, y + h / 2];
  return ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
}

function paintGradient(ctx: CanvasRenderingContext2D, fill: FillGradient, box: Box): void {
  const { x, y, w, h } = box;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  let gradient: CanvasGradient;
  if (fill.center) {
    // A circle in a space stretched so that it is the ellipse through the farthest corner.
    const [cx, cy] = [fill.center.x * w, fill.center.y * h];
    ctx.translate(x + cx, y + cy);
    ctx.scale(Math.max(cx, w - cx) * Math.SQRT2, Math.max(cy, h - cy) * Math.SQRT2);
    gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  } else {
    gradient = linearGradient(ctx, fill.angle ?? 0, box);
  }
  for (const { at, color } of fill.stops) gradient.addColorStop(at, color);
  ctx.fillStyle = gradient;
  if (fill.center) {
    ctx.fillRect(-2, -2, 4, 4);
  } else {
    ctx.fillRect(x, y, w, h);
  }
  ctx.restore();
}

function paintPattern(ctx: CanvasRenderingContext2D, name: FillPattern, color: string, box: Box): void {
  const tile = patternTile(name);
  const canvas = ctx.canvas.ownerDocument.createElement('canvas');
  canvas.width = tile.width;
  canvas.height = tile.height;
  const dots = canvas.getContext('2d');
  if (!dots) {
    return;
  }
  dots.fillStyle = color;
  for (const { x, y, width } of tile.pieces) dots.fillRect(x, y, width, 1);
  const pattern = ctx.createPattern(canvas, 'repeat');
  if (!pattern) {
    return;
  }
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.translate(box.x, box.y);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, box.w, box.h);
  ctx.restore();
}

function paintBar(ctx: CanvasRenderingContext2D, bar: CellBar, box: Box, textColor: string): void {
  const [left, room] = [box.x + BAR_INSET, box.w - 2 * BAR_INSET];
  const [from, to] = [bar.from, bar.to].map((part) => left + room * part);
  const [x, y] = [Math.min(from, to), box.y + BAR_INSET];
  const [w, h] = [Math.abs(to - from), box.h - 2 * BAR_INSET];
  ctx.save();
  if (w > 0) {
    let fill: string | CanvasGradient = bar.color;
    if (bar.gradient) {
      fill = ctx.createLinearGradient(from, 0, to, 0);
      fill.addColorStop(0, bar.color);
      fill.addColorStop(1, `${bar.color}${FADED}`);
    }
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
    if (bar.border !== undefined) {
      ctx.strokeStyle = bar.border;
      ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), h - 1);
    }
  }
  if (bar.axis) {
    const at = left + room * bar.axis.at + 0.5;
    ctx.strokeStyle = bar.axis.color ?? textColor;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(at, box.y);
    ctx.lineTo(at, box.y + box.h);
    ctx.stroke();
  }
  ctx.restore();
}

/** The small chart in a cell. */
export function paintSparkline(
  ctx: CanvasRenderingContext2D,
  { look }: CellVisualStyle,
  { x, y, w, h }: Box,
  zoom: number,
): void {
  const picture = look?.sparkline?.();
  if (!picture) {
    return;
  }
  const inset = SPARKLINE_INSET * zoom;
  const room = { w: Math.max(0, w - 2 * inset), h: Math.max(0, h - 2 * inset) };
  const place = ([px, py]: readonly [number, number]): [number, number] => [
    x + inset + px * room.w,
    y + inset + py * room.h,
  ];
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const stroke = (points: ReadonlyArray<readonly [number, number]>, color: string, width: number): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width * zoom;
    ctx.beginPath();
    points.forEach((point, i) => (i === 0 ? ctx.moveTo(...place(point)) : ctx.lineTo(...place(point))));
    ctx.stroke();
  };
  for (const { x: left, y: top, width, height, color } of picture.bars) {
    ctx.fillStyle = color;
    ctx.fillRect(...place([left, top]), width * room.w, height * room.h);
  }
  const { axis } = picture;
  if (axis) {
    stroke(
      [
        [0, axis.y],
        [1, axis.y],
      ],
      axis.color,
      1,
    );
  }
  for (const line of picture.lines) stroke(line, picture.color, lineWidth(picture));
  for (const { x: px, y: py, color } of picture.dots) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(...place([px, py]), (dotSize(picture) * zoom) / 2, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
}

/** The picture in a cell, as large as fits, placed as its text would be. */
export function paintPicture(
  ctx: CanvasRenderingContext2D,
  { look }: CellVisualStyle,
  { x, y, w, h }: Box,
  image: HTMLImageElement,
): void {
  const { naturalWidth: wide, naturalHeight: high } = image;
  const scale = wide > 0 && high > 0 ? Math.min(w / wide, h / high) : 0;
  const part = { left: 0, top: 0, center: 0.5, middle: 0.5, right: 1, bottom: 1 };
  const dx = (w - wide * scale) * part[look?.horizontalAlign ?? 'center'];
  const dy = (h - high * scale) * part[look?.verticalAlign ?? 'middle'];
  ctx.drawImage(image, x + dx, y + dy, wide * scale, high * scale);
}

/** The icon of a conditional format, `size` px large, `side` px from the edge of its cell. */
export function paintIcon(
  ctx: CanvasRenderingContext2D,
  { look }: CellVisualStyle,
  { x, y, w, h }: Box,
  size: number,
  side: number,
): void {
  if (!look?.icon) {
    return;
  }
  const align = look.hidesValue ? (look.horizontalAlign ?? 'left') : 'left';
  const free = w - size;
  const across = { left: side, center: free / 2, right: free - side }[align];
  const down = { top: side, middle: (h - size) / 2, bottom: h - size - side }[look.verticalAlign ?? 'middle'];
  ctx.save();
  ctx.translate(x + across, y + down);
  ctx.scale(size / ICON_BOX, size / ICON_BOX);
  for (const { path, fill, stroke, width = 1 } of iconDrawing(look.icon)) {
    const shape = new Path2D(path);
    if (fill !== undefined) {
      ctx.fillStyle = fill;
      ctx.fill(shape);
    }
    if (stroke !== undefined) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.stroke(shape);
    }
  }
  ctx.restore();
}

/** The fill of a cell, and the bar of a conditional format in it. */
export function paintFill(
  ctx: CanvasRenderingContext2D,
  { backgroundColor, look }: CellVisualStyle,
  box: Box,
  textColor: string,
): void {
  if (backgroundColor) {
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(box.x, box.y, box.w, box.h);
  }
  if (look?.fillGradient) {
    paintGradient(ctx, look.fillGradient, box);
  } else if (look?.fillPattern) {
    paintPattern(ctx, look.fillPattern, look.patternColor ?? PATTERN_COLOR, box);
  }
  if (look?.bar) {
    paintBar(ctx, look.bar, box, textColor);
  }
}

// ----- Lines -----

/** A line from one point to another, drawn as CSS draws a border like it. */
function strokeLine(
  ctx: CanvasRenderingContext2D,
  line: BorderSideValue,
  [x1, y1, x2, y2]: readonly [number, number, number, number],
): void {
  const px = BORDER_WIDTH_PX[line.width];
  const double = line.lineStyle === 'double' && !line.dash;
  const length = Math.hypot(x2 - x1, y2 - y1) || 1;
  const [nx, ny] = [(y1 - y2) / length, (x2 - x1) / length];
  ctx.save();
  ctx.strokeStyle = line.color;
  ctx.lineWidth = double ? 1 : px;
  ctx.setLineDash(dashPattern(double ? { ...line, lineStyle: 'solid' } : line));
  for (const shift of double ? [-1, 1] : [0]) {
    ctx.beginPath();
    ctx.moveTo(x1 + nx * shift, y1 + ny * shift);
    ctx.lineTo(x2 + nx * shift, y2 + ny * shift);
    ctx.stroke();
  }
  ctx.restore();
}

/** What joins lines (`lineJoints`): its right edge is at `right`, its left one `length` px and its width before that, and it goes `height` px down from `y`. */
export function paintJoint(
  ctx: CanvasRenderingContext2D,
  { width, height, color, double }: LineJoint,
  { right, y, length }: { right: number; y: number; length: number },
): void {
  const x = right - width - length;
  ctx.fillStyle = color;
  if (double.length === 0) {
    ctx.fillRect(x, y, width + length, height);
    return;
  }
  // The outer one of the two lines on each side, and what is left of the inner ones.
  const [down, across] = [double.find((side) => side === 'borderLeft' || side === 'borderRight'), double[0]];
  const [outerX, innerX] = down === 'borderLeft' ? [x, right - 1] : [right - 1, x];
  const [outerY, innerY] = across === 'borderTop' ? [y, y + height - 1] : [y + height - 1, y];
  if (double.length === 2) {
    ctx.fillRect(x, outerY, width, 1);
    ctx.fillRect(outerX, y, 1, height);
    ctx.fillRect(innerX, innerY, 1, 1);
  } else if (down) {
    for (const at of [outerX, innerX]) ctx.fillRect(at, y, 1, height);
  } else {
    for (const at of [outerY, innerY]) ctx.fillRect(x, at, width + length, 1);
  }
}

/**
 * The lines around and through a cell. Top/left borders only ever come from
 * an explicit cell style (mirroring the live grid, where every other top/left
 * edge is really the neighboring cell's already-painted bottom/right edge).
 * Right/bottom fall back to the theme's thin default gridline, which a border
 * of the cell replaces, but not where text goes on over the line (`open`).
 */
export function paintLines(
  ctx: CanvasRenderingContext2D,
  style: CellVisualStyle,
  gridLine: string,
  { x, y, w, h }: Box,
  open: boolean,
): void {
  const usual = (color: string): BorderSideValue => ({ color, lineStyle: 'solid', width: 'thin' });
  const { borderTop, borderLeft, look } = style;
  const right = style.borderRight ?? (open ? null : usual(style.lineRight ?? gridLine));
  const bottom = style.borderBottom ?? usual(style.lineBottom ?? gridLine);
  // Inside the cell at its edge, as a border of CSS is.
  const inset = (line: BorderSideValue): number => BORDER_WIDTH_PX[line.width] / 2;
  if (borderTop) strokeLine(ctx, borderTop, [x, y + inset(borderTop), x + w, y + inset(borderTop)]);
  if (borderLeft) strokeLine(ctx, borderLeft, [x + inset(borderLeft), y, x + inset(borderLeft), y + h]);
  if (right) strokeLine(ctx, right, [x + w - inset(right), y, x + w - inset(right), y + h]);
  strokeLine(ctx, bottom, [x, y + h - inset(bottom), x + w, y + h - inset(bottom)]);
  const diagonal = diagonalValue(look);
  if (diagonal) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    if (diagonal.lines !== 'down') strokeLine(ctx, diagonal, [x, y + h, x + w, y]);
    if (diagonal.lines !== 'up') strokeLine(ctx, diagonal, [x, y, x + w, y + h]);
    ctx.restore();
  }
}
