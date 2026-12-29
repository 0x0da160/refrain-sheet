// SPDX-License-Identifier: MIT
/**
 * A worksheet's data validation, as
 * `src/core/interchange/xlsx/read/validations.ts` reads it back.
 */
import { outside } from '../../../workbook/rules/area';
import { takesTwo } from '../../../workbook/rules/operand';
import {
  type CellValidation,
  type MeasuredKind,
  validationPlaces,
  type ValidationRule,
} from '../../../workbook/validation/rule';
import { type Area, areaLabel, boxAround, overlaps } from '../area';
import { NO_LIMIT } from '../read/validations';
import {
  areasInFile,
  type FormulaTarget,
  OperandWriter,
  quoted,
  unlessUnwritable,
  Unwritable,
} from '../rules/write';
import { attrs, encodeXString, escapeXml, escapeXString, tag } from '../xml';
import { MAX_LITERAL_LENGTH } from './formula';

/** The worksheet's data validation. */
export function dataValidations(
  rules: readonly CellValidation[],
  target: FormulaTarget,
  lost: (area: Area) => void,
): string {
  const areas = ownAreas(rules.map(areasInFile));
  const out = rules.flatMap((own, i) => {
    const written = areas[i].length === 0 ? '' : dataValidation(own, areas[i], target);
    if (written === null) {
      lost(own);
    }
    return written || [];
  });
  return out.length === 0
    ? ''
    : `<dataValidations${attrs({ count: out.length })}>${out.join('')}</dataValidations>`;
}

/**
 * What is left to each rule of its ranges in `all`. Where two rules cover a
 * cell the app goes by the later one, and the format allows only one, so an
 * earlier rule leaves out the cells of the later ones.
 */
export function ownAreas(all: ReadonlyArray<readonly Area[]>): Array<readonly Area[]> {
  const boxes = all.map((areas) => (areas.length === 0 ? null : boxAround(areas)));
  return all.map((areas, i) =>
    all.slice(i + 1).reduce((left, later, n) => {
      const [box, other] = [boxes[i], boxes[i + 1 + n]];
      return box && other && overlaps(box, other) ? later.reduce(outside, left as Area[]) : left;
    }, areas),
  );
}

/** A rule for the cells in `areas`, some of its own, or null when the format does not have it. */
export const dataValidation = (
  rule: CellValidation,
  areas: readonly Area[],
  target: FormulaTarget,
): string | null =>
  unlessUnwritable(() => {
    // Its formulas are the ones for the first of its cells, which can be another one now.
    const own = validationPlaces.onAreas(rule, areas) ?? rule;
    const { required, reaction, error, prompt, hidesList } = own;
    const { type, operator, formulas, list } = writtenRule(
      own.rule,
      new OperandWriter(target, own.rule.kind === 'date' && target.daysIn !== undefined),
    );
    const written = formulas
      .map((formula, n) => `<formula${n + 1}>${escapeXml(formula)}</formula${n + 1}>`)
      .join('');
    const text = (words: string | undefined): string | undefined => words && encodeXString(words);
    return tag(
      'dataValidation',
      {
        type,
        errorStyle: reaction === 'none' ? undefined : reaction,
        operator: operator === 'between' ? undefined : operator,
        allowBlank: !required,
        showDropDown: hidesList,
        showInputMessage: true,
        showErrorMessage: reaction !== 'none',
        errorTitle: text(error?.title),
        error: text(error?.text),
        promptTitle: text(prompt?.title),
        prompt: text(prompt?.text),
        sqref: areas.map(areaLabel).join(' '),
      },
      list === undefined ? written : withList(list, written),
    );
  });

interface WrittenRule {
  type: string;
  operator?: string;
  formulas: string[];
  /** The values of a list again, where the formula cannot tell one with a comma from two. */
  list?: string;
}

/**
 * A list with a comma in one of its values, in the element that later
 * versions of the format have for it. Applications without it read `formula`.
 */
const withList = (list: string, formula: string): string =>
  '<mc:AlternateContent xmlns:x12ac="http://schemas.microsoft.com/office/spreadsheetml/2011/1/ac"' +
  ' xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
  `<mc:Choice Requires="x12ac"><x12ac:list>${escapeXString(list)}</x12ac:list></mc:Choice>` +
  `<mc:Fallback>${formula}</mc:Fallback></mc:AlternateContent>`;

const listed = (value: string): string => (/[",]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

const TYPES: Readonly<Record<MeasuredKind, string>> = {
  number: 'decimal',
  integer: 'whole',
  textLength: 'textLength',
  date: 'date',
  time: 'time',
};

function writtenRule(rule: ValidationRule, writer: OperandWriter): WrittenRule {
  /** Applications refuse a file with a longer formula in a rule. */
  const short = (formula: string): string => {
    if (formula.length > MAX_LITERAL_LENGTH) {
      throw new Unwritable();
    }
    return formula;
  };
  switch (rule.kind) {
    case 'any':
      return { type: 'none', formulas: [] };
    case 'list': {
      // Spaces around a value are dropped.
      if (rule.values.some((value) => value !== value.trim())) {
        throw new Unwritable();
      }
      const formulas = [quoted(rule.values.join(','))];
      return rule.values.some((value) => value.includes(','))
        ? { type: 'list', formulas, list: rule.values.map(listed).join(',') }
        : { type: 'list', formulas };
    }
    case 'source':
      return { type: 'list', formulas: [short(writer.formula(rule.formula))] };
    case 'formula':
      return { type: 'custom', formulas: [short(writer.formula(rule.formula))] };
    default: {
      const { kind, operator, value1 = '', value2 = '' } = rule;
      const type = TYPES[kind];
      if (operator === undefined) {
        const least = String(NO_LIMIT[kind] ?? 0).toUpperCase();
        return { type, operator: 'greaterThanOrEqual', formulas: [least] };
      }
      const values = takesTwo(operator) ? [value1, value2] : [value1];
      return { type, operator, formulas: values.map((value) => short(writer.operand(value))) };
    }
  }
}
