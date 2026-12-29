// SPDX-License-Identifier: MIT
/**
 * Text and numbers that do not fit their cell, apart from any screen: what
 * measures a text is handed in, so the sheet, a print and a picture do the
 * same.
 */
import { generalNumber } from '../../formula/format-draw';
import { numberToText } from '../../formula/value';
import { countVisualLines, type WrapMeasure, wrapVisualLines } from '../../text-wrap';
import type { CellStyle } from './style';
import { wrapsText } from './tall-text';

/** What a cell keeps free at each side of its text, px (`--cell-side` in the stylesheets). */
export const CELL_SIDE = 6;
/** What a column has to be wide for a letter of the usual font and the line beside it, px. */
const ONE_LETTER = 16;
/** The same in a column `width` px wide: a narrow one leaves the room to its text. */
export const sideInColumn = (width: number): number =>
  Math.min(CELL_SIDE, Math.max(0, (width - ONE_LETTER) / 2));

/** How far one step of indent moves text (px). */
export const INDENT_WIDTH = 9;
/** The size of an icon beside a number, and the room it takes, for a font of size 1. */
export const ICON_SIZE = 1.2;
const ICON_ROOM = 1.5;
/** The most lines a cell whose own look wraps its text has: as many as the tallest row of a file. */
export const MAX_CELL_LINES = 30;
/** The height of a line, for a font of size 1. */
const LINE_PER_SIZE = 1.35;
/** How far a letter stands under the one before it in stacked text, for a font of size 1. */
export const STACKED_STEP = 1.2;
/** The tallest a row gets for the text in it, px: the 409 points a file can say. */
const MAX_TEXT_HEIGHT = 545;

/** The width in a cell that something beside its text takes, px: its indent and a rule's icon. */
export const besideText = (
  look: { indent?: number; icon?: unknown } | null,
  size: number,
  zoom: number,
): number => (look?.indent ?? 0) * INDENT_WIDTH * zoom + (look?.icon ? ICON_ROOM * size : 0);

/** The longest a number is tried, in characters. */
const LONGEST = 11;

/**
 * What a cell with `room` pixels for its text shows of a number, or null for
 * `shown`, the whole of it. A number is never cut, as that would be another
 * number: one without a format is rounded, and any other makes way for `#`s.
 */
export function numberInRoom(
  value: number,
  shown: string,
  room: number,
  measure: WrapMeasure,
): string | null {
  if (measure(shown) <= room) {
    return null;
  }
  if (shown === numberToText(value)) {
    const sign = value < 0 ? '-' : '';
    for (let width = LONGEST; width > 0; width--) {
      const text = sign + generalNumber(Math.abs(value), width);
      if (measure(text) <= room) {
        return text;
      }
    }
  }
  return signsInRoom(room, measure);
}

/** The `#`s that fill a cell with `room` pixels for its text, in place of what it cannot show. */
export const signsInRoom = (room: number, measure: WrapMeasure): string =>
  '#'.repeat(Math.max(1, Math.floor(room / Math.max(1, measure('#')))));

/** The box that text `along` pixels long and `across` high takes up once it is turned by `angle` degrees. */
export function turnedBox(angle: number, along: number, across: number): { width: number; height: number } {
  const turn = (Math.abs(angle) * Math.PI) / 180;
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  // The cosine of a right angle is not quite 0.
  const whole = (length: number): number => Math.ceil(length - 1e-6);
  return { width: whole(cos * along + sin * across), height: whole(sin * along + cos * across) };
}

/** The lines a person typed, of a text that does not wrap. */
export const typedLines = (text: string): string[] => text.split(/\r\n|\r|\n/);

/** What a sheet knows of a cell whose row is to be as tall as its text. */
export interface TextRoom {
  /** The width for the text, px. */
  width: number;
  /** The height of a line in the font of the cell, px, and of a usual one. */
  line: number;
  usualLine: number;
  /** The height of a cell that is not for its text, px. */
  pad: number;
  /** Whether the sheet wraps text, and the most lines it wraps it on. */
  wraps: boolean;
  maxLines: number;
  measure: WrapMeasure;
  /** The size of the font of the cell, px. */
  size: number;
  /** How much larger than its own size the sheet is drawn. */
  zoom: number;
  /** Whether the text is a number, which never goes on in the next line. */
  isNumber: () => boolean;
}

/** The height a cell needs for `text` with a look of its own, or 0 when a row of the usual height is enough. */
export function heightForText(text: string, style: CellStyle, room: TextRoom): number {
  if (text === '') {
    return 0;
  }
  const { line, pad, measure } = room;
  const most = Math.round(MAX_TEXT_HEIGHT * room.zoom);
  if (style.rotation !== undefined) {
    const lines = typedLines(text);
    const along =
      style.rotation === 'stacked'
        ? Math.max(...lines.map((typed) => [...typed].length)) * room.size * STACKED_STEP
        : turnedBox(style.rotation, Math.max(...lines.map(measure)), lines.length * line).height;
    return Math.min(most, Math.ceil(along) + pad);
  }
  let lines = 1;
  if (wrapsText(style, room.wraps)) {
    lines = countVisualLines(text, measure, room.width, style.wrap ? MAX_CELL_LINES : room.maxLines);
    if (lines > 1 && room.isNumber()) lines = 1;
  }
  return lines > 1 || line > room.usualLine ? Math.min(most, lines * line + pad) : 0;
}

/** The size of the largest font of a cell's text, by what `size` says of one format. */
export const largestSize = (style: CellStyle | null, size: (format: CellStyle | null) => number): number =>
  Math.max(size(style), ...(style?.runs ?? []).map(size));

/** The height of a line of text in a cell with this look, px: more than `usual` for a large font. */
export const lineHeightOf = (
  style: CellStyle,
  usual: number,
  size: (format: CellStyle | null) => number,
): number => Math.max(usual, Math.round(largestSize(style, size) * LINE_PER_SIZE));

/** The width a cell needs for `text` with its look, px; one that wraps its text gets no wider than it is. */
export function widthForText(
  text: string,
  style: CellStyle,
  { width, line, measure, size }: Pick<TextRoom, 'width' | 'line' | 'measure' | 'size'>,
): number {
  const typed = typedLines(text);
  const { rotation } = style;
  if (rotation === 'stacked') {
    return typed.length * size * STACKED_STEP;
  }
  if (rotation !== undefined) {
    return turnedBox(rotation, Math.max(...typed.map(measure)), typed.length * line).width;
  }
  const lines = wrapsText(style, false) ? wrapVisualLines(text, measure, width, MAX_CELL_LINES) : typed;
  return Math.max(...lines.map(measure));
}
