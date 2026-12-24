// SPDX-License-Identifier: MIT
/** Whether a conditional-formatting rule, which can come from an untrusted file, is one the app can show. */
import { isFormula } from '../../formula';
import { MAX_FORMULA_LENGTH } from '../../formula/value';
import type { PrintArea } from '../../print-layout';
import { normalizeHexColor } from '../cell/style';
import { ICON_SETS, isIconSet } from './icons';
import { operandValue } from './operand';
import {
  areasOf,
  type CellConditionalFormat,
  type ConditionalFormatRule,
  type ConditionalStyle,
  type IconSetRule,
  type Limit,
  MAX_CONDITIONAL_FORMAT_VALUE_LENGTH,
  MAX_DEVIATIONS,
  MAX_RANK,
  MAX_RULE_AREAS,
  type Operand,
  takesTwo,
} from './rule';

const isColor = (color: string | undefined): boolean =>
  color === undefined || normalizeHexColor(color) !== null;

/** Whether a style names only colors the app reads; one that sets nothing is fine, since a rule can also just stop. */
const isStyle = (style: ConditionalStyle): boolean =>
  [
    ...[style.textColor, style.backgroundColor, style.patternColor],
    ...[style.borderTop, style.borderRight, style.borderBottom, style.borderLeft],
    ...(style.fillGradient?.stops ?? []).map(({ color }) => color),
  ].every(isColor);

/**
 * Whether an operand is something, of an allowed length. A formula need not be
 * one the app can read, as in a cell: a later release may have more functions.
 * The rule then matches nothing.
 */
const isOperand = (operand: Operand | undefined): operand is Operand =>
  operand !== undefined &&
  operand.trim() !== '' &&
  operand.length <= (isFormula(operand) ? MAX_FORMULA_LENGTH : MAX_CONDITIONAL_FORMAT_VALUE_LENGTH);

const isNumberOrFormula = (operand: Operand | undefined): boolean =>
  isOperand(operand) && (isFormula(operand) || operandValue(operand).type === 'number');

function isLimit({ type, value }: Limit): boolean {
  switch (type) {
    case 'min':
    case 'max':
    case 'auto':
      return true;
    case 'formula':
      return isOperand(value) && isFormula(value);
    default:
      return isNumberOrFormula(value);
  }
}

const isPart = (part: number | undefined): boolean => part === undefined || (part >= 0 && part <= 100);

function isIconRule({ set, limits, icons }: IconSetRule): boolean {
  return (
    isIconSet(set) &&
    limits.length === ICON_SETS[set].length - 1 &&
    limits.every((limit) => limit.type !== 'auto' && isLimit(limit)) &&
    (icons === undefined ||
      (icons.length === limits.length + 1 &&
        icons.every(
          (icon) => icon === null || (isIconSet(icon.set) && ICON_SETS[icon.set][icon.index] !== undefined),
        )))
  );
}

function isRule(rule: ConditionalFormatRule): boolean {
  if ('style' in rule && !isStyle(rule.style)) {
    return false;
  }
  switch (rule.kind) {
    case 'compare': {
      const values = takesTwo(rule.operator) ? [rule.value1, rule.value2] : [rule.value1];
      return values.every(rule.numbersOnly ? isNumberOrFormula : isOperand);
    }
    case 'text':
      return isOperand(rule.text);
    case 'formula':
      return isOperand(rule.formula) && isFormula(rule.formula);
    case 'rank':
      return Number.isInteger(rule.count) && rule.count >= 1 && rule.count <= (rule.percent ? 100 : MAX_RANK);
    case 'average':
      return rule.deviations === undefined || (rule.deviations > 0 && rule.deviations <= MAX_DEVIATIONS);
    case 'colorScale':
      return (
        (rule.stops.length === 2 || rule.stops.length === 3) &&
        rule.stops.every((stop) => stop.type !== 'auto' && isLimit(stop) && isColor(stop.color))
      );
    case 'dataBar':
      return (
        isLimit(rule.min) &&
        isLimit(rule.max) &&
        [rule.color, rule.border, rule.negativeColor, rule.negativeBorder, rule.axisColor].every(isColor) &&
        isPart(rule.shortest) &&
        isPart(rule.longest) &&
        (rule.shortest ?? 0) <= (rule.longest ?? 100)
      );
    case 'iconSet':
      return isIconRule(rule);
    default:
      return true;
  }
}

/**
 * Structural validation of a (possibly untrusted) rule against the size of
 * its worksheet and the documented bounds: the rule when all of it is fine,
 * otherwise null.
 */
export function validateConditionalFormat(
  candidate: CellConditionalFormat,
  rowCount: number,
  columnCount: number,
): CellConditionalFormat | null {
  const areas = areasOf(candidate);
  const isInside = ({ top, left, bottom, right }: PrintArea): boolean =>
    [top, left, bottom, right].every((n) => Number.isInteger(n) && n >= 0) &&
    top <= bottom &&
    left <= right &&
    bottom < rowCount &&
    right < columnCount;
  return areas.length > 0 &&
    areas.length <= MAX_RULE_AREAS &&
    areas.every(isInside) &&
    isInside(candidate) &&
    isRule(candidate.rule)
    ? candidate
    : null;
}
