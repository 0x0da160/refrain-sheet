// SPDX-License-Identifier: MIT
/**
 * Values that stand for a picture in a cell, which `PICTURE` gives.
 *
 * The value itself is the picture's alternative text, a text like any other,
 * so everything that reads values has something to read. Which picture it
 * stands for is kept beside it, as `linked-value.ts` keeps where one leads: a
 * function that hands the value on (`IF`, `XLOOKUP`) hands on the picture, and
 * one that makes a new value of it does not.
 */
import type { FormulaValue } from './value';

const pictures = new WeakMap<FormulaValue, string>();

/** The value of the picture `id` of the workbook, described by `alt`. */
export function pictureValue(id: string, alt: string): FormulaValue {
  const value: FormulaValue = { type: 'string', value: alt };
  pictures.set(value, id);
  return value;
}

/** The id of the picture a value stands for, or null when it stands for none. */
export const valuePicture = (value: FormulaValue): string | null =>
  (value.type === 'string' && pictures.get(value)) || null;

/** A picture in a formula: `PICTURE` with the id as a text of its own, and its alternative text. */
const PICTURE_FORMULA = /^=\s*PICTURE\s*\(\s*"([A-Za-z0-9_-]+)"\s*(?:,\s*"((?:[^"]|"")*)"\s*)?\)\s*$/i;
const PICTURE_CALLS = /\bPICTURE\s*\(\s*"([A-Za-z0-9_-]+)"/gi;

/** The longest alternative text a picture in a cell keeps. */
const MAX_ALT_LENGTH = 1000;

/** An alternative text of a file as a formula can hold it: one line, and not endless. */
export const pictureText = (alt: string): string =>
  alt
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, MAX_ALT_LENGTH);

/** The input of a cell that holds the picture `id`; `alt` is a {@link pictureText}. */
export const pictureInput = (id: string, alt: string): string =>
  alt === '' ? `=PICTURE("${id}")` : `=PICTURE("${id}", "${alt.replace(/"/g, '""')}")`;

/** The picture a cell holds, by its input: null for any other, also for a formula that chooses among pictures. */
export function pictureOfInput(input: string): { id: string; alt: string } | null {
  const match = input.startsWith('=') ? PICTURE_FORMULA.exec(input) : null;
  return match && { id: match[1], alt: (match[2] ?? '').replace(/""/g, '"') };
}

/** The ids of every picture a formula names. */
export const picturesInFormula = (input: string): string[] =>
  input.startsWith('=') ? [...input.matchAll(PICTURE_CALLS)].map((match) => match[1]) : [];
