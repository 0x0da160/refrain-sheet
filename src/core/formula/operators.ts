// SPDX-License-Identifier: MIT
/**
 * The operators of a formula on single values. Ranges and arrays are taken
 * apart by the evaluator, which calls these once per cell.
 */
import { power, sameNumber } from './functions/helpers';
import { momentFromText, toNumber } from './text-number';
import {
  booleanValue,
  coerceToText,
  compareValues,
  errorValue,
  firstError,
  type FormulaValue,
  MAX_TEXT_LENGTH,
  numberValue,
} from './value';

export function applyUnary(op: string, operand: FormulaValue): FormulaValue {
  if (operand.type === 'error') {
    return operand;
  }
  const n = toNumber(operand);
  if (n === null) {
    return errorValue('#VALUE!');
  }
  return numberValue(op === '-' ? -n : op === '%' ? n / 100 : n);
}

/**
 * The addition or subtraction a formula ends with. When it takes a number from
 * one that is the same to 15 digits, only what binary numbers cannot hold is
 * left, and the result is 0: `=0.1+0.2-0.3` is 0 and not 5.6E-17.
 */
export function applyLast(op: string, left: FormulaValue, right: FormulaValue): FormulaValue {
  const result = applyBinary(op, left, right);
  if (result.type !== 'number' || result.value === 0) {
    return result;
  }
  const taken = toNumber(right) ?? 0;
  return sameNumber(toNumber(left) ?? 0, op === '-' ? taken : -taken) ? numberValue(0) : result;
}

const COMPARISON_OPS: readonly string[] = ['=', '<>', '<', '>', '<=', '>='];

export function applyBinary(op: string, left: FormulaValue, right: FormulaValue): FormulaValue {
  const err = firstError(left, right);
  if (err) {
    return err;
  }
  if (COMPARISON_OPS.includes(op)) {
    return evalComparison(op, left, right);
  }
  if (op === '&') {
    // Each side as CONCAT would write it; errors were handled above.
    const text = (coerceToText(left) ?? '') + (coerceToText(right) ?? '');
    return text.length > MAX_TEXT_LENGTH ? errorValue('#VALUE!') : { type: 'string', value: text };
  }
  const a = toNumber(left);
  const b = toNumber(right);
  if (a === null || b === null) {
    return errorValue('#VALUE!');
  }
  switch (op) {
    case '+':
      return numberValue(a + b);
    case '-':
      return numberValue(a - b);
    case '*':
      return numberValue(a * b);
    case '/':
      if (b === 0) {
        return errorValue('#DIV/0!');
      }
      return numberValue(a / b);
    case '^':
      return power(a, b);
    default:
      return errorValue('#ERROR!');
  }
}

/**
 * `=`, `<` and the others: every number is before every text, and every text
 * before `FALSE` and `TRUE`, so any two values have an order. Text compares
 * without regard to case, and numbers to 15 digits, so `0.1+0.2=0.3` is `TRUE`.
 */
function evalComparison(op: string, left: FormulaValue, right: FormulaValue): FormulaValue {
  const [a, b] = [beside(left, right), beside(right, left)];
  const same = a.type === 'number' && b.type === 'number' && sameNumber(a.value, b.value);
  const order = same ? 0 : compareValues(a, b);
  switch (op) {
    case '=':
      return booleanValue(order === 0);
    case '<>':
      return booleanValue(order !== 0);
    case '<':
      return booleanValue(order < 0);
    case '>':
      return booleanValue(order > 0);
    case '<=':
      return booleanValue(order <= 0);
    case '>=':
      return booleanValue(order >= 0);
    default:
      return errorValue('#ERROR!');
  }
}

/**
 * `value` as it compares with `other`: a blank is the 0, the empty text or the
 * `FALSE` of the other's kind, and text that is a date or a time is that one
 * beside a number, because a date typed into a cell is kept as text here.
 */
function beside(value: FormulaValue, other: FormulaValue): FormulaValue {
  if (value.type === 'empty') {
    return other.type === 'string'
      ? { type: 'string', value: '' }
      : other.type === 'boolean'
        ? booleanValue(false)
        : numberValue(0);
  }
  const moment = value.type === 'string' && other.type === 'number' ? momentFromText(value.value) : null;
  return moment === null ? value : numberValue(moment);
}
