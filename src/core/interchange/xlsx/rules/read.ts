// SPDX-License-Identifier: MIT
/**
 * What reading the rules for ranges of an `.xlsx` worksheet, conditional
 * formats and data validation, has in common: their formulas, which are the
 * ones for the first cell of the range around all of a rule's, and which of
 * its cells the worksheet of the app has.
 */
import { type AstNode, type ParseResult, partsOf } from '../../../formula';
import { lookupFunction } from '../../../formula/functions';
import type { FormulaValue } from '../../../formula/value';
import type { RangedRule } from '../../../workbook/rules/area';
import { type Operand, operandOf } from '../../../workbook/rules/operand';
import type { RulePlaces } from '../../../workbook/rules/places';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, boxAround, clipArea } from '../area';
import { constantOf } from '../cell-reader';
import { operandFrom1904 } from '../days-1904';
import { type FormulaScope, parseTranslated, translateFormula } from '../read/formula';

export class OperandReader {
  /** The rule has something that the app cannot do all of. */
  changed = false;

  constructor(
    /** The range around all of the rule's. */
    protected readonly box: Area,
    private readonly scope: FormulaScope,
    /** Whether the numbers the rule compares its cells with are days as a file counts them that begins in 1904. */
    protected readonly isOfDays = false,
  ) {}

  /** A formula as {@link formula} gives it, read. */
  protected parsed(src: string): ParseResult {
    return parseTranslated(src, this.scope);
  }

  /** A formula of the file as the app writes it, or null for one that reads another file or cannot be written. */
  formula(text: string | undefined): string | null {
    const source = (text ?? '').trim().replace(/^=/, '');
    const { top, left } = this.box;
    const translated = source === '' ? null : translateFormula(source, this.scope, top, left);
    if (!translated?.ok) {
      return null;
    }
    const parsed = this.parsed(translated.src);
    this.changed ||= !parsed.ok || !isComputed(parsed.ast);
    return translated.src;
  }

  /** What a value of a rule stands for: a constant, or a formula. `isShare` says that it is no value of a cell. */
  operand(text: string | undefined, isShare = false): Operand | null {
    const src = this.formula(text);
    const parsed = src === null ? null : this.parsed(src);
    const constant = parsed?.ok ? constantOf(parsed.ast) : null;
    return constant ? (isShare ? operandOf(constant) : this.ofCells(constant)) : src;
  }

  /** The operand that stands for a value of the rule's cells. */
  protected ofCells(value: FormulaValue): Operand | null {
    return this.isOfDays && value.type === 'number' ? operandFrom1904(value.value) : operandOf(value);
  }
}

/** Most ranges a rule of a file can have. */
const MAX_AREAS = 1000;

/** Whether the app has every function of a formula. */
const isComputed = (ast: AstNode): boolean =>
  (ast.kind !== 'call' || lookupFunction(ast.name) !== null) && partsOf(ast).every(isComputed);

/** A rule of the file for `areas` on `sheet`, or null when it has none of their cells, or too many areas. */
export function placedRule<T extends RangedRule>(
  places: RulePlaces<T>,
  rule: Omit<T, keyof RangedRule>,
  areas: readonly Area[],
  sheet: Worksheet,
): T | null {
  if (areas.length > MAX_AREAS) {
    return null;
  }
  const { rowCount, columnCount } = sheet;
  const box = boxAround(areas);
  const toEnd = rowCount > 1 && box.bottom >= rowCount ? { toEnd: true } : {};
  // The range the first cell was in can be one of those that are not there.
  return places.onAreas(
    { ...rule, ...box, ...toEnd } as unknown as T,
    areas.flatMap((area) => clipArea(area, rowCount, columnCount) ?? []),
  );
}
