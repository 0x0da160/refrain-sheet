// SPDX-License-Identifier: MIT
/** Figures that are none of the named ones: outlines kept as they were drawn, in shares of the box. */
import type { PartFill, ShapeDrawing, ShapePart } from './pen';

/** More handles than any figure has. */
export const MAX_HANDLES = 16;
const MAX_PARTS = 100;
/** The longest outline, in characters: some thousands of curves. */
const MAX_LENGTH = 200_000;
const FILLS: readonly PartFill[] = ['none', 'lighten', 'lightenLess', 'darken', 'darkenLess'];
const NUMBER = String.raw`-?\d{1,4}(?:\.\d{1,6})?`;
const PAIR = `${NUMBER} ${NUMBER}`;
/** Moves, lines and curves, each with its points in full, so that it can be stretched by its numbers alone. */
const DATA = new RegExp(`^(?:[ML]${PAIR}|C${PAIR} ${PAIR} ${PAIR}|Z)+$`);

/** A part whose path data has the box's corners at 0 and 1. */
export type OutlinePart = ShapePart;

/** Whether `outline` can be drawn, for one out of a file. */
export const outlineValid = (outline: readonly OutlinePart[]): boolean =>
  Array.isArray(outline) &&
  outline.length > 0 &&
  outline.length <= MAX_PARTS &&
  outline.reduce((length, { d }) => length + (typeof d === 'string' ? d.length : Infinity), 0) <=
    MAX_LENGTH &&
  outline.every(
    ({ d, fill, stroke }) =>
      d.startsWith('M') &&
      DATA.test(d) &&
      (fill === undefined || FILLS.includes(fill)) &&
      (stroke === undefined || stroke === false),
  );

/** `outline` in a box of `w` by `h` pixels. */
export const scaleOutline = (outline: readonly OutlinePart[], w: number, h: number): ShapeDrawing => ({
  parts: outline.map((part) => ({
    ...part,
    d: part.d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, x: string, y: string) => {
      const at = (share: string, size: number): number => Math.round(Number(share) * size * 1000) / 1000;
      return `${at(x, w)} ${at(y, h)}`;
    }),
  })),
});
