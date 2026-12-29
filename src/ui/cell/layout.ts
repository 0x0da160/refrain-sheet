// SPDX-License-Identifier: MIT
/**
 * How the text of a cell stands in it, on the sheet and in a print: turned,
 * drawn smaller, repeated or stretched as its look says, and a number that
 * does not fit never cut. The rules are in `src/styles/cell-text.css`.
 */
import type { FormulaValue } from '../../core/formula/value';
import { countVisualLines, type WrapMeasure } from '../../core/text-wrap';
import { isNoDate, shownParts } from '../../core/workbook/cell/number-format';
import type { CellStyle } from '../../core/workbook/cell/style';
import { wrapsText } from '../../core/workbook/cell/tall-text';
import {
  INDENT_WIDTH,
  largestSize,
  MAX_CELL_LINES,
  numberInRoom,
  signsInRoom,
  turnedBox,
  typedLines,
} from '../../core/workbook/cell/text-fit';
import type { TextRotation } from '../../core/workbook/cell/text-layout';
import type { ShownStyle } from '../../core/workbook/conditional/shown';
import type { CellMeasurer } from '../../app/cell-measure';
import { el } from '../dom';

/** What the text of a cell has to do with. */
export interface CellBox {
  /** The width for the text, px. */
  room: number;
  /** The height for it, px; null when the row is as high as its text. */
  height: number | null;
  /** The height of a line in the font of the cell, px. */
  line: number;
  /** The height of a line in the usual font, px. */
  usual?: number;
  /** The height of its row, with the room around the text, when that is not a usual one; else null. */
  row?: number | null;
  /** Whether the sheet wraps text. */
  wraps: boolean;
  /** What measures text; null where nothing can (jsdom). */
  measurer: Pick<CellMeasurer, 'for' | 'size'> | null;
  /** How much larger than its own size the sheet is drawn. */
  zoom: number;
}

/** The classes these functions may give a cell. */
export const LAID_CLASSES: readonly string[] = [
  'cell-wrap',
  'cell-nowrap',
  'cell-shrunk',
  'cell-over',
  'cell-turned',
  'cell-slanted',
  'under-text',
  'indent-start',
  'indent-end',
  'has-icon',
];

/** What a cell has beside its text. */
const NOT_TEXT = 'button, svg, .sheet-object';

/** Put the text of a cell into one element of its own. */
function gatherText(cell: HTMLElement, className: string): HTMLElement {
  const text = [...cell.childNodes].filter((node) => !(node instanceof Element && node.matches(NOT_TEXT)));
  const inner = el('span', { className }, text);
  cell.prepend(inner);
  return inner;
}

/** Text with its letters under each other, a line of it beside the one before. */
function stackedText(text: string): HTMLElement {
  const lines = typedLines(text).map((line) =>
    el(
      'span',
      { className: 'cell-stack' },
      [...line].map((letter) => el('span', { text: letter })),
    ),
  );
  return el('span', { className: 'cell-stacks' }, lines);
}

/** Lay out the text of `cell` as its look asks for, whatever the text. */
export function layAsLooked(cell: HTMLElement, style: ShownStyle, shown: string, box: CellBox): void {
  const { rotation, spread, indent, wrap } = style;
  cell.classList.toggle('has-icon', style.icon !== undefined);
  if (indent) {
    cell.classList.add(cell.style.textAlign === 'right' ? 'indent-end' : 'indent-start');
    // In a cell narrower than its indent the text starts where the cell ends.
    const over = box.measurer ? Math.min(0, box.room / box.zoom) : 0;
    cell.style.setProperty('--cell-indent', `${Math.max(0, indent * INDENT_WIDTH + over)}px`);
  }
  if (rotation !== undefined) {
    turn(cell, style, rotation, shown, box);
    return;
  }
  if (wrapsText(style, false)) {
    cell.classList.add('cell-wrap');
    // The first line stays in sight when they do not all fit.
    cell.style.alignItems &&= `safe ${cell.style.alignItems}`;
    if (box.measurer && style.fontSize) {
      cell.style.lineHeight = `${box.line}px`;
    }
  } else if (wrap === false) {
    cell.classList.add('cell-nowrap');
  }
  if (spread === 'justify' || spread === 'distributed') {
    gatherText(cell, `cell-spread-text ${spread}`);
  } else if (spread === 'fill' && box.measurer) {
    const times = Math.floor(box.room / Math.max(1, box.measurer.for(style)(shown)));
    // The copies are drawn by the stylesheet, so they are no part of the cell's text.
    if (times > 1) gatherText(cell, 'cell-fill-text').dataset.fill = shown.repeat(times - 1);
  }
}

/** Turn the text, in a box as large as it is then, which the cell's alignment places. */
function turn(
  cell: HTMLElement,
  style: CellStyle,
  rotation: TextRotation,
  shown: string,
  { room, height, line, wraps: sheetWraps, measurer }: CellBox,
): void {
  const inner = gatherText(cell, 'cell-turned-text');
  cell.classList.add('cell-turned');
  if (rotation === 'stacked') {
    inner.replaceWith(stackedText(shown));
    if (!style.horizontalAlign) {
      cell.style.justifyContent = 'center';
      cell.style.textAlign = 'center';
    }
    return;
  }
  const box = el('span', { className: 'cell-turned-box' });
  inner.replaceWith(box);
  box.append(inner);
  inner.style.rotate = `${-rotation}deg`;
  const slanted = Math.abs(rotation) < 90;
  cell.classList.toggle('cell-slanted', slanted);
  if (!measurer) {
    return;
  }
  const measure = measurer.for(style);
  const typed = typedLines(shown);
  const wraps = !slanted && height !== null && wrapsText(style, sheetWraps);
  const along = wraps ? height : Math.ceil(Math.max(...typed.map(measure)));
  const lines = wraps ? countVisualLines(shown, measure, height, MAX_CELL_LINES) : typed.length;
  const size = turnedBox(rotation, along, lines * line);
  box.style.width = `${size.width}px`;
  box.style.height = `${size.height}px`;
  inner.style.width = `${along}px`;
  inner.style.lineHeight = `${line}px`;
  inner.classList.toggle('wrapping', wraps);
  if (slanted && size.width > room) {
    // It leans over the cell beside it, and starts, or ends, in its own.
    cell.style.justifyContent = rotation > 0 ? 'flex-start' : 'flex-end';
  }
}

/** The room over the text of a cell, and under it, px; `.vcell` in grid.css has the same. */
const ROOM_OVER = 3;
/** The least height of a line among others, for each px of the font. */
const TIGHT_LINE = 1.15;

/** The most texts whose lines are kept for a font. */
const MAX_COUNTED = 4000;
const counted = new WeakMap<WrapMeasure, Map<string, { room: number; row: number; lines: number }>>();

/** The most lines a row has all the room for that they ask, and the least that have none left to share out. */
interface LinesIn {
  row: number;
  roomy: number;
  full: number;
}

/**
 * The lines of wrapped text as far as they matter in its row: at most `full`,
 * and `roomy` or fewer may be a line too many. They are kept, as a cell in
 * view is drawn again at every step of a scroll.
 */
function wrappedLines(
  shown: string,
  measure: WrapMeasure,
  room: number,
  { row, roomy, full }: LinesIn,
): number {
  let known = counted.get(measure);
  if (!known || known.size >= MAX_COUNTED) {
    known = new Map();
    counted.set(measure, known);
  }
  const last = known.get(shown);
  if (last?.room === room && last.row === row) {
    return last.lines;
  }
  const { widest } = measure;
  let lines = widest ? countVisualLines(shown, widest, room, roomy + 1) : Infinity;
  if (lines > roomy) {
    lines = countVisualLines(shown, measure, room, full);
  }
  known.set(shown, { room, row, lines });
  return lines;
}

/** How high `lines` lines are in a row, and the room over them and under them, px. */
function shareOut(row: number, line: number, zoom: number, lines = 1, least = 0) {
  const inner = row - 1; // the line under the cell
  const high = Math.min(line, lines > 1 ? Math.max(least, inner / lines) : inner);
  return { high, over: Math.min(ROOM_OVER * zoom, Math.max(0, (inner - lines * high) / 2)) };
}

/**
 * Make a line of the usual font fit a row that is too low for it and the room
 * around it. The row says so once for all of its cells, as a style of each
 * cell takes time at every step of a scroll.
 */
export function fitRow(row: HTMLElement, height: number, usual: number, zoom: number): void {
  const { high, over } = shareOut(height, usual, zoom);
  const isLow = over < ROOM_OVER * zoom;
  if (row.classList.toggle('low', isLow)) {
    row.style.setProperty('--grid-wrap-line', `${high}px`);
    row.style.setProperty('--cell-over', `${over}px`);
  } else {
    row.style.removeProperty('--grid-wrap-line');
    row.style.removeProperty('--cell-over');
  }
}

/**
 * Keep the letters of a cell whole in a row that is not a usual one: a line
 * is as high as its font asks, and where the row is too low for that, the room
 * around the text goes first, and then what is between the lines. What the
 * stylesheet and {@link fitRow} have right already is left to them.
 */
export function fitLines(cell: HTMLElement, style: CellStyle | null, shown: string, box: CellBox): void {
  const { row, line, usual = line, wraps, zoom, room, measurer } = box;
  if (!row) {
    return;
  }
  const least = measurer ? largestSize(style, (format) => measurer.size(format)) * TIGHT_LINE : 0;
  const lines =
    measurer && wrapsText(style, wraps)
      ? wrappedLines(shown, measurer.for(style), room, {
          row,
          roomy: Math.floor((row - 1 - 2 * ROOM_OVER * zoom) / line),
          full: Math.min(MAX_CELL_LINES, Math.max(2, Math.ceil(row / least))),
        })
      : typedLines(shown).length;
  const { high, over } = shareOut(row, line, zoom, lines, least);
  const given = shareOut(row, usual, zoom);
  if (high !== given.high || cell.style.lineHeight !== '') {
    cell.style.lineHeight = `${high}px`;
  }
  if (over !== given.over) {
    cell.style.paddingBlock = `${over}px`;
  }
}

/** Whether the number in a cell with a date format is no date. */
function hasNoDate(style: CellStyle | null, value: () => FormulaValue): boolean {
  const { date, time } = shownParts(style?.numberFormat);
  const what = date || time ? value() : null;
  return what?.type === 'number' && isNoDate(what.value, style?.numberFormat);
}

/**
 * Draw text that is to shrink as small as its cell needs, and a number that
 * does not fit, or is not the date it is to show, rounded or as `#`s. Returns
 * the whole of a number that shows only a part of, or null.
 */
export function fitText(
  cell: HTMLElement,
  style: CellStyle | null,
  shown: string,
  value: () => FormulaValue,
  { room, wraps, zoom, measurer }: CellBox,
): string | null {
  if (!measurer || room <= 0) {
    return null;
  }
  if (style?.numberFormat && shown !== '' && hasNoDate(style, value)) {
    gatherText(cell, '').replaceWith(signsInRoom(room, measurer.for(style)));
    return shown;
  }
  if (shown.length * measurer.size(style) <= room) {
    return null;
  }
  const measure = measurer.for(style);
  if (style?.shrink && !wrapsText(style, wraps)) {
    const width = measure(shown);
    if (width > room) {
      const size = (measurer.size(style) * room) / width / zoom;
      cell.classList.add('cell-shrunk');
      cell.style.fontSize = `calc(${Math.max(1, Math.floor(size * 10) / 10)}px * var(--sheet-zoom, 1))`;
    }
    return null;
  }
  const what = value();
  const number = what.type === 'number' ? numberInRoom(what.value, shown, room, measure) : null;
  if (number === null) {
    return null;
  }
  gatherText(cell, '').replaceWith(number);
  return shown;
}

/** Lay text that is longer than its cell over the blank ones beside it: `width` px from `before` px before the cell. */
export function layOver(
  cell: HTMLElement,
  { before, width, align }: { before: number; width: number; align: string },
): void {
  const inner = gatherText(cell, 'cell-over-text');
  cell.classList.add('cell-over');
  inner.style.marginInlineStart = `${-before}px`;
  inner.style.width = `${width}px`;
  inner.style.textAlign = align;
}
