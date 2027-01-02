// SPDX-License-Identifier: MIT
/**
 * Text that is wider than its cell goes on over the blank cells beside it.
 * Only where it does is worked out here; the sheet, a print and a picture
 * draw it.
 */
import type { CellStyle, HorizontalAlign } from './style';
import { wrapsText } from './tall-text';
import { largestSize } from './text-fit';

/** The columns a text covers, its own among them. */
export interface Spill {
  col: number;
  from: number;
  to: number;
  align: HorizontalAlign;
}

/** One row, as far as its texts need to know it. */
export interface SpillRow {
  /** Whether text may go over a cell: a blank one on the sheet that is no merged cell. */
  blank(col: number): boolean;
  /** The look of a cell; null for one that takes no part. */
  look(col: number): CellStyle | null;
  /** The text of a cell and the side it is at; null for a number, another value or a cell that takes no part. */
  text(col: number): { shown: string; align: HorizontalAlign } | null;
  /** The width of a column, px. */
  width(col: number): number;
  /** How wide a text is with the look of a cell, px. */
  measure(text: string, style: CellStyle | null): number;
  /** The size of the font of a cell or of a part of it, px: no character is wider. */
  size(style: CellStyle | null): number;
  /** The width of a cell that is not for its text, px. */
  chrome(style: CellStyle | null): number;
  /** Whether the sheet wraps text. */
  wraps: boolean;
}

/** The most columns a text goes over on one side. */
const MAX_REACH = 256;

/** How far from `col` blank cells go on in the direction of `step`, until they give `room` pixels. */
function reach(row: SpillRow, col: number, step: 1 | -1, room: number): number {
  let last = col;
  for (let got = 0; got < room && Math.abs(last - col) < MAX_REACH && row.blank(last + step);) {
    last += step;
    got += row.width(last);
  }
  return last;
}

/** Whether long text in a cell with `style` does something else than cover the blank cells beside it. */
const staysInCell = (style: CellStyle | null, wraps: boolean): boolean =>
  Boolean(style?.spread || style?.shrink || style?.ellipsis) ||
  style?.rotation !== undefined ||
  wrapsText(style, wraps);

/** The cells the text of `col` covers, or null when that is its own alone. */
function spillAt(row: SpillRow, col: number): Spill | null {
  if (row.blank(col)) {
    return null;
  }
  const style = row.look(col);
  if (style?.spread === 'across') {
    let to = col;
    while (row.blank(to + 1) && row.look(to + 1)?.spread === 'across') to += 1;
    return to > col ? { col, from: col, to, align: 'center' } : null;
  }
  if (staysInCell(style, row.wraps)) {
    return null;
  }
  const before = row.blank(col - 1);
  const after = row.blank(col + 1);
  const text = before || after ? row.text(col) : null;
  if (!text || (text.align === 'left' && !after) || (text.align === 'right' && !before)) {
    return null;
  }
  const { shown, align } = text;
  const room = row.width(col) - row.chrome(style);
  if (shown.length * largestSize(style, (format) => row.size(format)) <= room || /[\r\n]/.test(shown)) {
    return null;
  }
  const missing = row.measure(shown, style) - room;
  if (missing <= 0) {
    return null;
  }
  const side = align === 'center' ? missing / 2 : missing;
  const from = align === 'left' ? col : reach(row, col, -1, side);
  const to = align === 'right' ? col : reach(row, col, 1, side);
  return from === to ? null : { col, from, to, align };
}

/** The columns that lie between a text and the window `from` up to `to` (not included) and are looked over for it. */
const MAX_AWAY = 64;

/** The texts that cover cells of the columns `from` up to `to` (not included), also those that start outside them. */
export function spillsIn(row: SpillRow, from: number, to: number): Spill[] {
  const spills: Spill[] = [];
  const add = (col: number): void => {
    const spill = spillAt(row, col);
    if (spill && spill.to >= from && spill.from < to) spills.push(spill);
  };
  let before = from - 1;
  while (row.blank(before) && from - before < MAX_AWAY) before -= 1;
  if (before >= 0) add(before);
  for (let col = from; col < to; col++) {
    if (!row.blank(col)) add(col);
  }
  let after = to;
  while (row.blank(after) && after - to < MAX_AWAY) after += 1;
  add(after);
  return spills;
}
