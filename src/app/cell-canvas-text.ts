// SPDX-License-Identifier: MIT
/**
 * Draws the text of a cell on a canvas as the sheet shows it, for "Copy
 * Image" (`./screenshot-export.ts`). What CSS does for the sheet is done by
 * hand here; what fits a cell, and what becomes of a text that does not, is
 * decided by the functions the sheet uses too (`core/workbook/cell/`).
 */
import type { CellVisualStyle } from '../core/screenshot-layout';
import { type WrapMeasure, wrapVisualLines } from '../core/text-wrap';
import { isNoDate } from '../core/workbook/cell/number-format';
import type { CellStyle, HorizontalAlign, VerticalAlign } from '../core/workbook/cell/style';
import { wrapsText } from '../core/workbook/cell/tall-text';
import {
  besideText,
  INDENT_WIDTH,
  MAX_CELL_LINES,
  numberInRoom,
  signsInRoom,
  STACKED_STEP,
  turnedBox,
  typedLines,
} from '../core/workbook/cell/text-fit';
import { isMovedText, SCRIPT_SIZE } from '../core/workbook/cell/text-layout';
import type { Box } from './cell-canvas';
import { canvasFont, type CellMeasurer } from './cell-measure';

/** What the texts of a picture are drawn with. */
export interface TextPen {
  ctx: CanvasRenderingContext2D;
  measurer: CellMeasurer;
  zoom: number;
  /** The width at each side of a cell, and the height above and below, that are not for its text, px. */
  side: number;
  above: number;
  /** Whether the sheet wraps text, and the most lines it wraps it on. */
  wraps: boolean;
  maxLines: number;
}

/** A text and where it is to be drawn. */
export interface CellText {
  text: string;
  style: CellVisualStyle;
  /** The color of text that has none of its own. */
  color: string;
  /** The cell, with the blank ones beside it that the text goes on over. */
  box: Box;
  align: HorizontalAlign;
  /** The height of a line, px. */
  line: number;
  /** Whether a line without room ends with an ellipsis; if not, it goes on out of sight, away from its side. */
  cuts: boolean;
}

/** How far raised and lowered text is from the line, of the size of the text around it. */
const SCRIPT = { super: -0.33, sub: 0.2 };
/** The space between two columns of stacked text, for a font of size 1. */
const STACKED_GAP = 0.2;

/** A part of a text that has one format. */
interface Piece {
  text: string;
  format: CellStyle;
}

/** Characters `from` up to `to` (not included) of a text. */
interface Span {
  from: number;
  to: number;
}

/** The text of one cell in the fonts and colors of its parts. */
class Ink {
  readonly whole: Span;

  constructor(
    private readonly pen: TextPen,
    private readonly pieces: readonly Piece[],
    private readonly color: string,
    /** How large it is drawn, of its own size. */
    private readonly scale = 1,
  ) {
    this.whole = { from: 0, to: pieces.reduce((sum, { text }) => sum + text.length, 0) };
  }

  /** The same text at another size. */
  scaled(scale: number): Ink {
    return new Ink(this.pen, this.pieces, this.color, scale);
  }

  private cut({ from, to }: Span): Piece[] {
    let at = 0;
    return this.pieces.flatMap(({ text, format }) => {
      const part = text.slice(Math.max(0, from - at), Math.max(0, to - at));
      at += text.length;
      return part === '' ? [] : [{ text: part, format }];
    });
  }

  private widthOf({ text, format }: Piece): number {
    return this.pen.measurer.for(format)(text) * this.scale * (isMovedText(format.script) ? SCRIPT_SIZE : 1);
  }

  width(span: Span = this.whole): number {
    return this.cut(span).reduce((sum, piece) => sum + this.widthOf(piece), 0);
  }

  /** Draw a part of the text from `x` on in a line whose middle is at `y`. */
  draw(span: Span, x: number, y: number): void {
    const { ctx, measurer } = this.pen;
    const parts = this.cut(span).map((piece) => {
      const font = measurer.fontOf(piece.format);
      return { ...piece, font: { ...font, size: font.size * this.scale } };
    });
    let base = 0;
    for (const { font } of parts) {
      ctx.font = canvasFont(font);
      const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ctx.measureText('');
      base = Math.max(base, (Math.round(up) - Math.round(down)) / 2);
    }
    let at = x;
    for (const { text, format, font } of parts) {
      const { script } = format;
      const small = isMovedText(script) ? { size: SCRIPT_SIZE, by: SCRIPT[script] } : { size: 1, by: 0 };
      const size = font.size * small.size;
      const width = this.widthOf({ text, format });
      // Letters stand on whole pixels, as those of the sheet do.
      const lineY = Math.floor(y + base + font.size * small.by);
      ctx.font = canvasFont({ ...font, size });
      ctx.letterSpacing = `${font.spacing * small.size}px`;
      ctx.fillStyle = ctx.strokeStyle = format.textColor ?? this.color;
      ctx.fillText(text, at, lineY);
      this.strokeLines(format, at, lineY, width, size);
      at += width;
    }
  }

  /** The lines under and through a text whose letters stand at `y`. */
  private strokeLines(format: CellStyle, x: number, y: number, width: number, size: number): void {
    const { ctx } = this.pen;
    const under = Math.round(y + size * 0.12) + 0.5;
    const rows = [
      ...(format.underline ? [under] : []),
      ...(format.underline && format.doubleUnderline ? [under + 2] : []),
      ...(format.strike ? [Math.round(y - size * 0.28) + 0.5] : []),
    ];
    ctx.lineWidth = Math.max(1, Math.round(size / 16));
    for (const row of rows) {
      ctx.beginPath();
      ctx.moveTo(x, row);
      ctx.lineTo(x + width, row);
      ctx.stroke();
    }
  }
}

/** The text of a cell in parts of one format each: what a part says itself over what the cell says. */
function piecesOf(text: string, { look, runs, textColor }: CellVisualStyle): Piece[] {
  const { textColor: own, ...cell } = look ?? {};
  // The color of a conditional format wins over that of a part.
  const computed = textColor !== null && textColor !== own;
  return (
    runs?.map(({ text: part, ...format }) => {
      const merged = { ...cell, ...format, ...(computed ? { textColor } : {}) };
      return {
        text: part,
        format:
          format.underline === undefined ? merged : { ...merged, doubleUnderline: format.doubleUnderline },
      };
    }) ?? [{ text, format: cell }]
  );
}

/** Where lines taken from a text are in it. */
function spansOf(text: string, lines: readonly string[]): Span[] {
  let at = 0;
  return lines.map((line) => {
    const from = Math.max(at, text.indexOf(line, at));
    at = from + line.length;
    return { from, to: at };
  });
}

/** How far from the left something `width` wide starts in `room`. */
const startIn = (room: number, width: number, align: HorizontalAlign): number =>
  align === 'left' ? 0 : Math.max(0, room - width) / (align === 'center' ? 2 : 1);

/** How far from the top something `height` high starts in `room`; the start of what does not fit is shown. */
const downIn = (room: number, height: number, align: VerticalAlign): number =>
  align === 'top' ? 0 : Math.max(0, room - height) / (align === 'middle' ? 2 : 1);

/** Draw a line cut to `room` pixels, with an ellipsis for what is left out. */
function drawCut(ink: Ink, x: number, y: number, room: number, ellipsis: Ink): void {
  const dots = ellipsis.width();
  let [length, end] = [0, ink.whole.to];
  while (length < end) {
    const middle = Math.ceil((length + end) / 2);
    if (ink.width({ from: 0, to: middle }) + dots <= room) length = middle;
    else end = middle - 1;
  }
  if (length > 0) {
    ink.draw({ from: 0, to: length }, x, y);
    ellipsis.draw(ellipsis.whole, x + ink.width({ from: 0, to: length }), y);
  }
}

/** What a line is stretched between: its words, and the characters of Chinese, Japanese or Korean text. */
const STRETCHED =
  /[\u2e80-\ud7af\uf900-\uffef\u{20000}-\u{3ffff}]|[^ \u2e80-\ud7af\uf900-\uffef\u{20000}-\u{3ffff}]+/gu;

/** Draw a line as wide as `room`. */
function drawStretched(ink: Ink, line: string, from: number, x: number, y: number, room: number): void {
  const parts = [...line.matchAll(STRETCHED)].map((part) => ({
    from: from + part.index,
    to: from + part.index + part[0].length,
  }));
  const free = room - ink.width({ from, to: from + line.trimEnd().length });
  const gap = Math.max(0, free) / Math.max(1, parts.length - 1);
  parts.forEach((part, i) => ink.draw(part, x + ink.width({ from, to: part.from }) + gap * i, y));
}

/** Draw a text with its letters under each other. */
function drawStacked(pen: TextPen, ink: Ink, { text, style, box, align }: CellText): void {
  const size = pen.measurer.size(style.look);
  const step = size * STACKED_STEP;
  const columns = spansOf(text, typedLines(text)).map(({ from, to }) => {
    let at = from;
    const letters = [...text.slice(from, to)].map((letter) => ({ from: at, to: (at += letter.length) }));
    return { letters, width: Math.max(0, ...letters.map((letter) => ink.width(letter))) };
  });
  const gap = size * STACKED_GAP;
  const width = columns.reduce((sum, column) => sum + column.width + gap, -gap);
  const height = Math.max(...columns.map(({ letters }) => letters.length)) * step;
  const top = box.y + downIn(box.h, height, style.verticalAlign ?? 'middle');
  let x = box.x + startIn(box.w, width, style.look?.horizontalAlign ? align : 'center');
  for (const column of columns) {
    column.letters.forEach((letter, i) => {
      ink.draw(letter, x + (column.width - ink.width(letter)) / 2, top + step * (i + 0.5));
    });
    x += column.width + gap;
  }
}

/** Draw a text turned by `angle` degrees. */
function drawTurned(pen: TextPen, ink: Ink, cell: CellText, angle: number, measure: WrapMeasure): void {
  const { text, style, box, align, line } = cell;
  const { ctx } = pen;
  const slanted = Math.abs(angle) < 90;
  const wraps = !slanted && wrapsText(style.look, pen.wraps);
  const lines = spansOf(
    text,
    wraps ? wrapVisualLines(text, measure, box.h, MAX_CELL_LINES) : typedLines(text),
  );
  const along = Math.max(...lines.map((span) => ink.width(span)));
  const size = turnedBox(angle, along, lines.length * line);
  // A text on a slant that does not fit leans over the cell beside it.
  const left =
    slanted && size.width > box.w ? (angle > 0 ? 0 : box.w - size.width) : startIn(box.w, size.width, align);
  const top = downIn(box.h, size.height, style.verticalAlign ?? 'middle');
  ctx.save();
  ctx.translate(box.x + left + size.width / 2, box.y + top + size.height / 2);
  ctx.rotate((-angle * Math.PI) / 180);
  lines.forEach((span, i) => ink.draw(span, -along / 2, (i - (lines.length - 1) / 2) * line));
  ctx.restore();
}

/** Draw the lines of an upright text under each other. */
function drawLines(pen: TextPen, ink: Ink, cell: CellText, wraps: boolean, measure: WrapMeasure): void {
  const { text, style, box, align, line, color } = cell;
  const { look } = style;
  const most = look?.wrap ? MAX_CELL_LINES : pen.maxLines;
  const lines = spansOf(text, wraps ? wrapVisualLines(text, measure, box.w, most) : typedLines(text));
  const height = lines.length * line;
  const usual = pen.wraps && !wrapsText(look, false) ? 'top' : 'middle';
  // One line stands in the middle of a row that is not higher than it.
  const down =
    lines.length === 1 && height > box.h
      ? (box.h - height) / 2
      : downIn(box.h, height, style.verticalAlign ?? usual);
  lines.forEach((span, i) => {
    const y = box.y + down + line * (i + 0.5);
    const free = box.w - ink.width(span);
    const ends = span.to >= text.length || /[\r\n]/.test(text[span.to]);
    if (look?.spread === 'distributed' || (look?.spread === 'justify' && !ends)) {
      drawStretched(ink, text.slice(span.from, span.to), span.from, box.x, y, box.w);
    } else if (free < -0.5 && !wraps && cell.cuts) {
      drawCut(ink, box.x, y, box.w, new Ink(pen, [{ text: '…', format: look ?? {} }], color));
    } else {
      ink.draw(span, box.x + (align === 'left' ? 0 : align === 'right' ? free : free / 2), y);
    }
  });
}

/** What a cell shows of its text when that is a number without room, or has something that fills the cell. */
function shownIn(room: number, text: string, style: CellVisualStyle, measure: WrapMeasure): string {
  const { filler, look, value } = style;
  const width = measure(text);
  if (look?.spread === 'fill') {
    return text.repeat(Math.max(1, Math.floor(room / Math.max(1, width))));
  }
  if (value.type === 'number' && isNoDate(value.value, look?.numberFormat)) {
    return signsInRoom(room, measure);
  }
  if (value.type === 'number' && width > room && !look?.shrink) {
    return numberInRoom(value.value, text, room, measure) ?? text;
  }
  if (!filler) {
    return text;
  }
  const times = Math.max(0, Math.floor((room - width) / Math.max(1, measure(filler.text))));
  return text.slice(0, filler.at) + filler.text.repeat(times) + text.slice(filler.at);
}

export function paintText(pen: TextPen, cell: CellText): void {
  const { style, box, align, color } = cell;
  const { look, value } = style;
  if (cell.text === '' && !style.filler) {
    return;
  }
  const { ctx, measurer } = pen;
  const indent = (look?.indent ?? 0) * INDENT_WIDTH * pen.zoom;
  const beside = besideText(look, measurer.size(look), pen.zoom);
  const inner: Box = {
    x: box.x + pen.side + (align === 'right' ? beside - indent : beside),
    y: box.y + pen.above,
    w: box.w - 2 * pen.side - 1 - beside, // the lines at its right and its bottom are a pixel of their own
    h: box.h - 2 * pen.above - 1,
  };
  const measure = measurer.for(look);
  const rotation = look?.rotation;
  const text = rotation === undefined ? shownIn(inner.w, cell.text, style, measure) : cell.text;
  const ink = new Ink(pen, piecesOf(text, text === cell.text ? style : { ...style, runs: null }), color);
  const inside: CellText = { ...cell, text, box: inner };
  ctx.save();
  if (typeof rotation !== 'number' || Math.abs(rotation) === 90) {
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();
  }
  if (rotation === 'stacked') {
    drawStacked(pen, ink, inside);
  } else if (rotation !== undefined) {
    drawTurned(pen, ink, inside, rotation, measure);
  } else {
    const wraps = wrapsText(look, pen.wraps) && value.type !== 'number';
    const scale = look?.shrink && !wraps ? Math.min(1, inner.w / Math.max(1, ink.width())) : 1;
    drawLines(pen, ink.scaled(scale), inside, wraps, measure);
  }
  ctx.restore();
}
