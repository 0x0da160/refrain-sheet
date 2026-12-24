// SPDX-License-Identifier: MIT
/**
 * Draws the fill and the lines of a cell on a canvas as the sheet shows
 * them, for "Copy Image" (`./screenshot-export.ts`). Its text is drawn by
 * `./cell-canvas-text.ts`.
 */
import type { CellVisualStyle } from '../core/screenshot-layout';
import { type FillGradient, type FillPattern, patternTile } from '../core/workbook/cell/fill';
import { dashPattern } from '../core/workbook/cell/line-dash';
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

/** The fill of a cell. */
export function paintFill(
  ctx: CanvasRenderingContext2D,
  { backgroundColor, look }: CellVisualStyle,
  box: Box,
): void {
  if (backgroundColor) {
    ctx.fillStyle = backgroundColor;
    ctx.fillRect(box.x, box.y, box.w, box.h);
  }
  if (backgroundColor !== (look?.backgroundColor ?? null)) {
    return; // the color of a conditional format, over any other fill
  }
  if (look?.fillGradient) {
    paintGradient(ctx, look.fillGradient, box);
  } else if (look?.fillPattern) {
    paintPattern(ctx, look.fillPattern, look.patternColor ?? PATTERN_COLOR, box);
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
