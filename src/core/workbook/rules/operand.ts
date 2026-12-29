// SPDX-License-Identifier: MIT
/**
 * What a rule compares with (`Operand`): text as a person types it, or a
 * formula, which is worked out for each cell the rule is for.
 */
import { type AstNode, isFormula, parseFormula, shiftFormulaRefs } from '../../formula';
import { serialToParts } from '../../formula/date';
import { momentFromText, numberFromText } from '../../formula/text-number';
import { type FormulaValue, literalToValue, MAX_FORMULA_LENGTH } from '../../formula/value';
import type { Worksheet } from '../worksheet';

/**
 * A value a rule compares with, as a person types it into a cell: a number,
 * a date, text, or a formula that begins with `=`. The references of a
 * formula are the ones for the first cell of the rule, the left top one of
 * its ranges taken together, and move along with the others.
 */
export type Operand = string;

/** Longest value or text a rule can hold; a formula can be as long as one in a cell. */
export const MAX_OPERAND_LENGTH = 2000;

export const COMPARISONS = [
  'greaterThan',
  'greaterThanOrEqual',
  'lessThan',
  'lessThanOrEqual',
  'equal',
  'notEqual',
  'between',
  'notBetween',
] as const;
export type Comparison = (typeof COMPARISONS)[number];

/** Whether a comparison has a second value. */
export const takesTwo = (operator: Comparison): boolean =>
  operator === 'between' || operator === 'notBetween';

/** The value typed text stands for: a number (`1,000`, `50%`), a date, TRUE or FALSE, or the text itself. */
export function operandValue(operand: Operand): FormulaValue {
  const value = literalToValue(operand);
  if (value.type !== 'string') {
    return value;
  }
  const truth = operand.trim().toUpperCase();
  if (truth === 'TRUE' || truth === 'FALSE') {
    return { type: 'boolean', value: truth === 'TRUE' };
  }
  const number = numberFromText(operand) ?? momentFromText(operand);
  return number === null ? value : { type: 'number', value: number };
}

/**
 * Whether an operand is something, of an allowed length. A formula need not be
 * one the app can read, as in a cell: a later release may have more functions.
 */
export const isOperand = (operand: Operand | undefined): operand is Operand =>
  operand !== undefined &&
  operand.trim() !== '' &&
  operand.length <= (isFormula(operand) ? MAX_FORMULA_LENGTH : MAX_OPERAND_LENGTH);

export const isNumberOrFormula = (operand: Operand | undefined): boolean =>
  isOperand(operand) && (isFormula(operand) || operandValue(operand).type === 'number');

/** Text as a formula writes it. */
const quoted = (text: string): string => `"${text.replace(/"/g, '""')}"`;

/** Text that stands for `text` alone in an operand of a rule about text. */
export const textOperand = (text: string): Operand =>
  isFormula(text) || text.trim() === '' ? `=${quoted(text)}` : text;

/** The operand that stands for `value`; an error or a blank has none. */
export function operandOf(value: FormulaValue): Operand | null {
  switch (value.type) {
    case 'number':
      return String(value.value);
    case 'boolean':
      return value.value ? 'TRUE' : 'FALSE';
    case 'string':
      return operandValue(value.value).type === 'string'
        ? textOperand(value.value)
        : `=${quoted(value.value)}`;
    default:
      return null;
  }
}

const two = (n: number): string => String(n).padStart(2, '0');

/** The operand that names the date or the time `serial` is (`2026-01-05`, `09:30`), or its number when none is exactly it. */
export function momentOperand(kind: 'date' | 'time', serial: number): Operand {
  const parts = serialToParts(serial);
  const number = String(serial);
  if (!parts) {
    return number;
  }
  const { year, month, day, hours, minutes, seconds } = parts;
  const time = `${two(hours)}:${two(minutes)}${seconds === 0 ? '' : `:${two(seconds)}`}`;
  const date = `${year}-${two(month)}-${two(day)}`;
  const texts = kind === 'time' ? [time] : [date, `${date} ${time}`];
  return texts.find((text) => momentFromText(text) === serial) ?? number;
}

/** What the rules for ranges ask of the workbook about the names in their formulas. */
export interface NamedFormulas {
  /** `ast`, `rows` rows further down at `row`, `col`, with what its defined names stand for in their place. */
  withNames(sheet: Worksheet, ast: AstNode, rows: number, row: number, col: number): AstNode;
}

/** Parsed formulas by their text, one for each column they were moved to. */
const parsed = new Map<string, Map<number, AstNode | null>>();
/** Formulas kept at most before the parsed ones are dropped: more than the rules of any real workbook. */
const MAX_KEPT = 5000;

/**
 * The formula `src` of a rule as it is `cols` columns to the right of the
 * rule's first cell, or null when it cannot be read. How many rows it moves
 * is for the evaluation to say (`evaluateAst`), and what its names stand for.
 */
export function movedAst(src: string, cols: number): AstNode | null {
  let byColumn = parsed.get(src);
  if (!byColumn) {
    if (parsed.size >= MAX_KEPT) {
      parsed.clear();
    }
    byColumn = new Map();
    parsed.set(src, byColumn);
  }
  let ast = byColumn.get(cols);
  if (ast === undefined) {
    const result = parseFormula(cols === 0 ? src : shiftFormulaRefs(src, 0, cols), () => true);
    ast = result.ok ? result.ast : null;
    byColumn.set(cols, ast);
  }
  return ast;
}
