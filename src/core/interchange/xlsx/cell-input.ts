// SPDX-License-Identifier: MIT
/**
 * A cell value as the text the app stores for it, and back.
 *
 * The app has one kind of literal: text, read as a number when it looks like
 * one. A file's cell has a type of its own, so text made of digits (`00123`,
 * a product code), a boolean and an error value are stored as a formula that
 * is only that literal (`="00123"`, `=TRUE`, `=#N/A`). The export recognizes
 * those formulas and writes the plain typed cell again.
 */
import { MAX_FORMULA_LENGTH, parseFormula } from '../../formula';
import { pictureInput, valuePicture } from '../../formula/picture-value';
import { type FormulaValue, parseNumericText } from '../../formula/value';

/** Whether the app would not read `text`, typed as it is, as this same text. */
export function needsQuoting(text: string): boolean {
  return text.startsWith('=') || parseNumericText(text) !== null;
}

/** `="…"`: a formula whose result is `text` itself. */
function quotedText(text: string): string {
  return `="${text.replace(/"/g, '""')}"`;
}

/**
 * A number as the app shows it: the shortest text that reads back as the
 * same number, except that rounding noise beyond the 15 digits a spreadsheet
 * keeps is dropped (`0.30000000000000004`, the stored result of 0.1 + 0.2,
 * is 0.3).
 */
function numberInput(value: number): string {
  const exact = String(value);
  if (exact.length < 17) {
    return exact;
  }
  const rounded = String(Number(value.toPrecision(15)));
  // Noise leaves a number of clearly fewer digits; a number that really has 16 or 17 loses one or two.
  return rounded.length + 5 <= exact.length ? rounded : exact;
}

/** The input of a cell holding `value`. */
export function inputOf(value: FormulaValue): string {
  switch (value.type) {
    case 'empty':
      return '';
    case 'number':
      return numberInput(value.value);
    case 'boolean':
      return value.value ? '=TRUE' : '=FALSE';
    case 'error':
      return `=${value.code}`;
    case 'string': {
      const picture = valuePicture(value);
      if (picture !== null) {
        return pictureInput(picture, value.value);
      }
      if (!needsQuoting(value.value)) {
        return value.value;
      }
      const quoted = quotedText(value.value);
      // Too long to be a formula: a space in front still keeps it from being read as one.
      return quoted.length <= MAX_FORMULA_LENGTH ? quoted : ` ${value.value}`;
    }
  }
}

/** A string that is a number as anyone writes one, with no more digits than a cell shows (15). */
export const PLAIN_NUMBER = /^-?(?=(?:\d\.?){1,15}$)(?:0|[1-9]\d*)(?:\.\d+)?$/;

/**
 * The input of a cell for a value of a table in a file. A code that a cell
 * would show as another number (`007`, `1e3`, a whole number of 16 digits)
 * stays the text it is. Anything else is entered as it is written.
 */
export function tableInput(text: string): string {
  return parseNumericText(text) === null || PLAIN_NUMBER.test(text.trim()) ? text : quotedText(text);
}

const LITERAL_START = /^=\s*(?:"|TRUE\b|FALSE\b|#)/i;

/** The value of a formula that is only a text, boolean or error literal, or null for any other input. */
export function literalFormulaValue(input: string): FormulaValue | null {
  // Text made of digits is most of what is quoted, and needs no parser.
  if (input.startsWith('="') && input.indexOf('"', 2) === input.length - 1) {
    return input.length <= MAX_FORMULA_LENGTH ? { type: 'string', value: input.slice(2, -1) } : null;
  }
  if (!LITERAL_START.test(input)) {
    return null;
  }
  const parsed = parseFormula(input);
  if (!parsed.ok) {
    return null;
  }
  const { ast } = parsed;
  switch (ast.kind) {
    case 'string':
      return { type: 'string', value: ast.value };
    case 'boolean':
      return { type: 'boolean', value: ast.value };
    case 'error':
      return { type: 'error', code: ast.code };
    default:
      return null;
  }
}

/**
 * A cell counts as a plain number only when its text is the exact canonical
 * decimal form it would be shown in again (no leading zeros, no plus sign, no
 * exponent). Anything else (formatted numbers, leading zeros, dates) is kept
 * as text so the visible characters never change on export.
 */
const CANONICAL_NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?$/;

export function isCanonicalNumber(text: string): boolean {
  return CANONICAL_NUMBER.test(text) && Number.isFinite(Number(text)) && String(Number(text)) === text;
}
