// SPDX-License-Identifier: MIT
/** What writing the rules for ranges of a worksheet, conditional formats and data validation, has in common. */
import { type AstNode, isFormula, parseFormula, partsOf, sheetNameKey } from '../../../formula';
import type { FormulaValue } from '../../../formula/value';
import { areasOf, type RangedRule } from '../../../workbook/rules/area';
import { type Operand, operandValue } from '../../../workbook/rules/operand';
import { type Area, LAST_ROW } from '../area';
import { FIRST_DAY } from '../days-1904';
import { type FileNames, MAX_LITERAL_LENGTH, storedFormula } from '../write/formula';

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
  /** What its formulas may refer to there. */
  names: FileNames;
  /** The name of the worksheet the rule is on. */
  sheet: string;
  /** Only for a file that counts its days from 1904: whether the numbers in the cells of a range stand for days. */
  daysIn?: (area: Area) => boolean;
}

/** Writes the values and formulas of one rule. */
export class OperandWriter {
  /** One of them names cells of another worksheet. */
  reaches = false;

  constructor(
    private readonly target: FormulaTarget,
    /** Whether the values of the rule are days, in a file that counts them from 1904. */
    private readonly isOfDays = false,
  ) {}

  /** `isShare` says that the operand is no value of a cell, but a part of them. */
  operand(operand: Operand, isShare = false): string {
    return isFormula(operand)
      ? this.formula(operand)
      : constant(isShare ? operandValue(operand) : this.valueOf(operand));
  }

  /** What `operand`, which is no formula, stands for in the file. */
  protected valueOf(operand: Operand): FormulaValue {
    const value = operandValue(operand);
    // Unlike a cell, a rule can name a day before the file's first one.
    return this.isOfDays && value.type === 'number'
      ? { type: 'number', value: value.value - FIRST_DAY }
      : value;
  }

  formula(formula: string): string {
    const { names } = this.target;
    const parsed = parseFormula(formula, names.isName);
    const stored = parsed.ok && isAllowed(parsed.ast) ? storedFormula(formula, names) : null;
    if (!parsed.ok || stored === null) {
      throw new Unwritable();
    }
    this.reaches ||= namesOther(parsed.ast, sheetNameKey(this.target.sheet));
    return stored;
  }
}
