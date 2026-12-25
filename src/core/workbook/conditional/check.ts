// SPDX-License-Identifier: MIT
/** Whether a conditional-formatting rule, which can come from an untrusted file, is one the app can show. */
import { isFormula } from '../../formula';
import { normalizeHexColor } from '../cell/style';
import { hasValidAreas } from '../rules/area';
import { isNumberOrFormula, isOperand, takesTwo } from '../rules/operand';
import { ICON_SETS, isIconSet } from './icons';
import {
  type CellConditionalFormat,
  type ConditionalFormatRule,
  type ConditionalStyle,
  type IconSetRule,
  type Limit,
  MAX_DEVIATIONS,
  MAX_RANK,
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
  return hasValidAreas(candidate, rowCount, columnCount) && isRule(candidate.rule) ? candidate : null;
}
