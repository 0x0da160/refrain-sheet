// SPDX-License-Identifier: MIT
/** A worksheet's conditional formats and data validation, as `rules-read.ts` reads them back. */
import { cellLabel } from '../../formula';
import { dateTextSerial } from '../../workbook/cell-number-format';
import type { CellConditionalFormat, CellValueRule } from '../../workbook/conditional-format';
import type { CellValidation, ValidationRule } from '../../workbook/data-validation';
import { type Area, LAST_ROW } from './area';
import { NO_BOUND } from './rules-read';
import { areaLabel } from './sheet-write';
import { argb, type StyleTable } from './styles-write';
import { attrs, escapeXml, tag } from './xml';

/** Longest text a formula, and a list written out in a rule, may hold. */
const MAX_LITERAL = 255;

/** Text as a formula writes it. */
const quoted = (text: string): string => `"${text.replace(/"/g, '""')}"`;

// ----- Conditional formats -----

/**
 * The worksheet's conditional formats. In the app the last matching rule
 * alone colors a cell; in the format the first does, by priority, and the
 * ones after it are only left out when it says to stop.
 */
export function conditionalFormatting(
  rules: readonly CellConditionalFormat[],
  styles: StyleTable,
  lost: (area: Area) => void,
): string {
  return rules
    .map((cf, i) => {
      const rule = cfRule(cf, rules.length - i, styles);
      if (rule === null) {
        lost(cf);
        return '';
      }
      return tag('conditionalFormatting', { sqref: areaLabel(cf) }, rule);
    })
    .reverse()
    .join('');
}

function cfRule(cf: CellConditionalFormat, priority: number, styles: StyleTable): string | null {
  const { rule } = cf;
  if (rule.kind === 'colorScale') {
    return tag(
      'cfRule',
      { type: 'colorScale', priority },
      '<colorScale><cfvo type="min"/><cfvo type="max"/>' +
        `${tag('color', { rgb: argb(rule.minColor) })}${tag('color', { rgb: argb(rule.maxColor) })}</colorScale>`,
    );
  }
  const common = { dxfId: styles.differentialIndex(rule.style), priority, stopIfTrue: true };
  if (rule.kind === 'duplicate') {
    return tag('cfRule', { type: 'duplicateValues', ...common });
  }
  const cell = cellLabel(cf.top, cf.left);
  if (rule.operator === 'textContains') {
    // SEARCH reads `*`, `?` and `~` as a pattern.
    const pattern = quoted(rule.value1.replace(/[~*?]/g, '~$&'));
    return pattern.length > MAX_LITERAL
      ? null
      : tag(
          'cfRule',
          { type: 'containsText', ...common, operator: 'containsText', text: rule.value1 },
          `<formula>${escapeXml(`NOT(ISERROR(SEARCH(${pattern},${cell})))`)}</formula>`,
        );
  }
  // A comparison of the format also takes in text and blanks, which the app's leave alone.
  const formula = `AND(ISNUMBER(${cell}),${comparison(rule, cell)})`;
  return tag('cfRule', { type: 'expression', ...common }, `<formula>${escapeXml(formula)}</formula>`);
}

function comparison(rule: CellValueRule, cell: string): string {
  const first = Number(rule.value1);
  switch (rule.operator) {
    case 'lessThan':
      return `${cell}<${first}`;
    case 'equal':
      return `${cell}=${first}`;
    case 'between': {
      const second = Number(rule.value2);
      const [low, high] = [Math.min(first, second), Math.max(first, second)];
      const bounds = [
        ...(low <= -NO_BOUND ? [] : [`${cell}>=${low}`]),
        ...(high >= NO_BOUND ? [] : [`${cell}<=${high}`]),
      ];
      return bounds.join(',') || 'TRUE';
    }
    default:
      return `${cell}>${first}`;
  }
}

// ----- Data validation -----

/**
 * The worksheet's data validation. Where two rules cover a cell the app goes
 * by the later one, and the format allows only one, so an earlier rule
 * leaves out the cells of the later ones.
 */
export function dataValidations(rules: readonly CellValidation[], lost: (area: Area) => void): string {
  const out: string[] = [];
  rules.forEach((validation, i) => {
    const { rule, required, toEnd } = validation;
    let areas: Area[] = [{ ...validation, bottom: toEnd ? LAST_ROW : validation.bottom }];
    for (const later of rules.slice(i + 1)) {
      areas = areas.flatMap((area) =>
        without(area, { ...later, bottom: later.toEnd ? LAST_ROW : later.bottom }),
      );
    }
    if (areas.length === 0) {
      return;
    }
    const written = validationRule(rule);
    if (!written) {
      lost(validation);
      return;
    }
    const { type, operator, formulas } = written;
    out.push(
      tag(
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
      ),
    );
  });
  return out.length === 0
    ? ''
    : `<dataValidations${attrs({ count: out.length })}>${out.join('')}</dataValidations>`;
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
