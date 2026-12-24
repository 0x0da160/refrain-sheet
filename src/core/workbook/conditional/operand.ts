// SPDX-License-Identifier: MIT
/**
 * What a rule compares with (`Operand`): text as a person types it, or a
 * formula, which is worked out for each cell the rule is for.
 */
import { type AstNode, isFormula, parseFormula, shiftFormulaRefs } from '../../formula';
import { momentFromText, numberFromText } from '../../formula/text-number';
import { type FormulaValue, literalToValue } from '../../formula/value';
import type { Operand } from './rule';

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

/** Parsed formulas by their text, one for each column they were moved to. */
const parsed = new Map<string, Map<number, AstNode | null>>();
/** Formulas kept at most before the parsed ones are dropped: more than the rules of any real workbook. */
const MAX_KEPT = 5000;

/**
 * The formula `src` of a rule as it is `cols` columns to the right of the
 * rule's first cell, or null when it cannot be read. How many rows it moves
 * is for the evaluation to say (`evaluateAst`).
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
    const result = parseFormula(cols === 0 ? src : shiftFormulaRefs(src, 0, cols));
    ast = result.ok ? result.ast : null;
    byColumn.set(cols, ast);
  }
  return ast;
}
