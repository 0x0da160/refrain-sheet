// SPDX-License-Identifier: MIT
/** What writing the rules for ranges of a worksheet, conditional formats and data validation, has in common. */
import { type AstNode, isFormula, parseFormula, partsOf, sheetNameKey } from '../../../formula';
import type { FormulaValue } from '../../../formula/value';
import { areasOf, type RangedRule } from '../../../workbook/rules/area';
import { type Operand, operandValue } from '../../../workbook/rules/operand';
import { type Area, LAST_ROW } from '../area';
import { MAX_LITERAL_LENGTH } from '../write/formula';

/** The cells a rule is for, those the worksheet does not have yet included. */
export const areasInFile = (own: RangedRule): Area[] =>
  areasOf(own).map(({ top, left, bottom, right }) => ({
    top,
    left,
    bottom: own.toEnd && bottom === own.bottom ? LAST_ROW : bottom,
    right,
  }));

/** A value or a formula of a rule that the format does not allow in one. */
export class Unwritable extends Error {}

/** What `write` gives back, or null when it comes upon something {@link Unwritable}. */
export function unlessUnwritable<T>(write: () => T): T | null {
  try {
    return write();
  } catch (err) {
    if (err instanceof Unwritable) {
      return null;
    }
    throw err;
  }
}

/** Text as a formula writes it. */
export function quoted(text: string): string {
  if (text.length > MAX_LITERAL_LENGTH) {
    throw new Unwritable();
  }
  return `"${text.replace(/"/g, '""')}"`;
}

function constant(value: FormulaValue): string {
  switch (value.type) {
    case 'number':
      return String(value.value).toUpperCase();
    case 'boolean':
      return value.value ? 'TRUE' : 'FALSE';
    case 'string':
      return quoted(value.value);
    default:
      throw new Unwritable();
  }
}

/** What applications refuse in the formula of a rule, though they allow it in a cell. */
const REFUSED: ReadonlySet<AstNode['kind']> = new Set<AstNode['kind']>([
  ...(['array', 'union', 'intersection', 'spill', 'sheets'] as const),
]);
const isAllowed = (ast: AstNode): boolean => !REFUSED.has(ast.kind) && partsOf(ast).every(isAllowed);

/** Whether a formula names cells of another worksheet than the one with the name `key`. */
const namesOther = (ast: AstNode, key: string): boolean =>
  ('sheet' in ast && ast.sheet !== undefined && sheetNameKey(ast.sheet) !== key) ||
  partsOf(ast).some((part) => namesOther(part, key));

/** What writing the formulas of a rule takes of the file it goes into. */
export interface FormulaTarget {
  /** A formula as the file stores it, or null when it cannot hold it. */
  stored(formula: string): string | null;
  /** The name of the worksheet the rule is on. */
  sheet: string;
}

/** Writes the values and formulas of one rule. */
export class OperandWriter {
  /** One of them names cells of another worksheet. */
  reaches = false;

  constructor(private readonly target: FormulaTarget) {}

  operand(operand: Operand): string {
    return isFormula(operand) ? this.formula(operand) : constant(operandValue(operand));
  }

  formula(formula: string): string {
    const parsed = parseFormula(formula);
    const stored = parsed.ok && isAllowed(parsed.ast) ? this.target.stored(formula) : null;
    if (!parsed.ok || stored === null) {
      throw new Unwritable();
    }
    this.reaches ||= namesOther(parsed.ast, sheetNameKey(this.target.sheet));
    return stored;
  }
}
