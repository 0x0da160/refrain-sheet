// SPDX-License-Identifier: MIT
/**
 * A worksheet's data validation, as
 * `src/core/interchange/xlsx/read/validations.ts` reads it back.
 */
import { dateTextSerial } from '../../../workbook/cell/number-format';
import type { CellValidation, ValidationRule } from '../../../workbook/data-validation';
import { type Area, areaLabel, LAST_ROW } from '../area';
import { NO_BOUND } from '../read/validations';
import { attrs, escapeXml, tag } from '../xml';

/** Longest text a formula, and a list written out in a rule, may hold. */
const MAX_LITERAL = 255;

/** Text as a formula writes it. */
const quoted = (text: string): string => `"${text.replace(/"/g, '""')}"`;

/** The worksheet's data validation. */
export function dataValidations(rules: readonly CellValidation[], lost: (area: Area) => void): string {
  const areas = ownAreas(rules.map(validatedArea));
  const out = rules.flatMap((validation, i) => {
    const written = areas[i].length === 0 ? '' : dataValidation(validation, areas[i]);
    if (written === null) {
      lost(validation);
    }
    return written || [];
  });
  return out.length === 0
    ? ''
    : `<dataValidations${attrs({ count: out.length })}>${out.join('')}</dataValidations>`;
}

/** The cells a rule is for, those the worksheet does not have yet included. */
export const validatedArea = ({ top, left, bottom, right, toEnd }: CellValidation): Area => ({
  top,
  left,
  bottom: toEnd ? LAST_ROW : bottom,
  right,
});

/**
 * What is left of each of `areas` to its rule. Where two rules cover a cell
 * the app goes by the later one, and the format allows only one, so an
 * earlier rule leaves out the cells of the later ones.
 */
export const ownAreas = (areas: readonly Area[]): Area[][] =>
  areas.map((area, i) => areas.slice(i + 1).reduce((left, later) => outside(left, later), [area]));

/** The parts of `areas` outside `hole`. */
export const outside = (areas: readonly Area[], hole: Area): Area[] =>
  areas.flatMap((area) => without(area, hole));

/** A rule for the cells in `areas`, or null when the format does not have it. */
export function dataValidation({ rule, required }: CellValidation, areas: readonly Area[]): string | null {
  const written = validationRule(rule);
  if (!written) {
    return null;
  }
  const { type, operator, formulas } = written;
  return tag(
    'dataValidation',
    {
      type,
      operator,
      allowBlank: required !== true,
      showInputMessage: true,
      showErrorMessage: true,
      sqref: areas.map(areaLabel).join(' '),
    },
    formulas.map((formula, n) => `<formula${n + 1}>${escapeXml(formula)}</formula${n + 1}>`).join(''),
  );
}

/** The parts of `area` outside `hole`, at most four. */
function without(area: Area, hole: Area): Area[] {
  const top = Math.max(area.top, hole.top);
  const bottom = Math.min(area.bottom, hole.bottom);
  if (top > bottom || hole.left > area.right || hole.right < area.left) {
    return [area];
  }
  return [
    { ...pick(area), bottom: top - 1 },
    { ...pick(area), top: bottom + 1 },
    { top, bottom, left: area.left, right: hole.left - 1 },
    { top, bottom, left: hole.right + 1, right: area.right },
  ].filter((part) => part.top <= part.bottom && part.left <= part.right);
}

const pick = ({ top, left, bottom, right }: Area): Area => ({ top, left, bottom, right });

interface WrittenRule {
  type: 'list' | 'whole' | 'decimal' | 'textLength' | 'date';
  operator?: string;
  formulas: string[];
}

function validationRule(rule: ValidationRule): WrittenRule | null {
  switch (rule.kind) {
    case 'list': {
      const list = rule.values.join(',');
      // A comma always parts two choices, and spaces around one are dropped.
      const exact = rule.values.every(
        (value) => !value.includes(',') && value === value.trim() && value !== '',
      );
      return exact && list.length <= MAX_LITERAL ? { type: 'list', formulas: [quoted(list)] } : null;
    }
    case 'number':
      return { type: rule.integer ? 'whole' : 'decimal', ...bounds(rule.min, rule.max, -NO_BOUND) };
    case 'textLength':
      return { type: 'textLength', ...bounds(rule.min, rule.max, 0) };
    case 'date': {
      const serial = (text: string | null): number | null => (text === null ? null : dateTextSerial(text));
      return { type: 'date', ...bounds(serial(rule.min), serial(rule.max), 1) };
    }
  }
}

/** The operator and operands for a lowest and a highest value; with neither, anything from `least` up. */
function bounds(
  min: number | null,
  max: number | null,
  least: number,
): { operator?: string; formulas: string[] } {
  if (min !== null && max !== null) {
    return { formulas: [String(min), String(max)] }; // `between`, the operator left out
  }
  return max !== null
    ? { operator: 'lessThanOrEqual', formulas: [String(max)] }
    : { operator: 'greaterThanOrEqual', formulas: [String(min ?? least)] };
}
