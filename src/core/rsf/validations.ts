// SPDX-License-Identifier: MIT
/**
 * A grid worksheet's data-validation rules in `.rsf`, in the order they were
 * applied (knowledge/formats/rsf/json-document.md#validations).
 *
 * The first releases knew lists, and limits from a smallest to a largest
 * value. When that is all there is, the rules are in `validations`, as they
 * wrote them; otherwise they are all in `validationRules`, which those
 * releases pass over. A rule there whose kind, or one of whose words, this
 * release does not know is left out and the file opens.
 */
import { validateValidation } from '../workbook/validation/check';
import {
  type CellValidation,
  isMeasured,
  MAX_VALIDATION_LIST_VALUES,
  MAX_VALIDATION_RULES,
  MEASURED_KINDS,
  type MeasuredKind,
  type Message,
  REACTIONS,
  type ValidationRule,
} from '../workbook/validation/rule';
import { sameValue } from '../workbook/rules/area';
import { COMPARISONS, isNumberOrFormula, type Operand, takesTwo } from '../workbook/rules/operand';
import {
  compact,
  type Fail,
  isObject,
  type Json,
  type JsonObject,
  placesToJson,
  RuleReader,
  Unknown,
} from './rule-reader';

/** The most rules the first releases read. */
const MAX_FIRST_RULES = 64;
/** The longest text a limit of the first releases was for. */
const MAX_FIRST_LENGTH = 1_000_000;
/** A date as the first releases wrote it. */
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

// ----- Writing -----

/** The keys of a rule as the first releases wrote it, or null when they had none for it. */
function firstRule(rule: ValidationRule): { [key: string]: Json } | null {
  if (rule.kind === 'list') {
    return { list: rule.values.slice() };
  }
  if (!isMeasured(rule) || rule.kind === 'time') {
    return null;
  }
  const { kind, operator, value1, value2 } = rule;
  const limit = (text: Operand | undefined): string | number | undefined =>
    text === undefined || kind === 'date' ? text : Number(text);
  const limits =
    operator === undefined
      ? {}
      : operator === 'between'
        ? { min: limit(value1), max: limit(value2) }
        : operator === 'greaterThanOrEqual'
          ? { min: limit(value1) }
          : operator === 'lessThanOrEqual'
            ? { max: limit(value1) }
            : null;
  return (
    limits && {
      ...(kind === 'number' || kind === 'integer' ? {} : { type: kind }),
      ...compact(limits),
      ...(kind === 'integer' ? { integer: true } : {}),
    }
  );
}

/** A rule as the first releases wrote it, or null for one that is more than they knew. */
function firstForm(own: CellValidation): { [key: string]: Json } | null {
  const { rule, required, areas, toEnd, top, left, bottom, right } = own;
  const keys = areas ? null : firstRule(rule);
  if (!keys) {
    return null;
  }
  const flags = { ...(required ? { required } : {}), ...(toEnd ? { toEnd } : {}) };
  const out = { ...placesToJson({ top, left, bottom, right }), ...keys, ...flags };
  // Read back, it has to be the same rule: not without its message, nor with 1,000 for a limit of 1000.
  const read = new ValidationReader(() => {
    throw new Unknown();
  });
  try {
    return sameValue(read.first(out), own) ? out : null;
  } catch {
    return null;
  }
}

const ruleToJson = ({
  rule,
  required,
  reaction,
  error,
  prompt,
  hidesList,
  ...places
}: CellValidation): Json => ({
  ...placesToJson(places),
  ...compact({ required, reaction, error, prompt, hidesList }),
  rule: compact(rule),
});

/** The worksheet's rules as the keys of its JSON object. */
export function validationsToJson(rules: readonly CellValidation[]): { [key: string]: Json } {
  const first = rules.map(firstForm);
  return rules.length <= MAX_FIRST_RULES && first.every((own) => own !== null)
    ? { validations: first }
    : { validationRules: rules.map(ruleToJson) };
}

// ----- Reading -----

class ValidationReader extends RuleReader {
  entry(raw: JsonObject, rule: JsonObject): CellValidation {
    const reaction = raw.reaction === undefined ? undefined : this.word(raw.reaction, REACTIONS);
    return this.placed(raw, {
      rule: this.rule(rule),
      ...this.set(raw, 'required'),
      ...(reaction ? { reaction } : {}),
      ...this.message(raw, 'error'),
      ...this.message(raw, 'prompt'),
      ...this.set(raw, 'hidesList'),
    });
  }

  /** A rule as the first releases wrote it. */
  first(raw: JsonObject): CellValidation {
    return this.placed(
      { ...raw, areas: undefined },
      { rule: this.firstRule(raw), ...this.set(raw, 'required'), ...this.set(raw, 'toEnd') },
    );
  }

  /** `{ [key]: true }` when `raw` says so; a rule that does not has no such key. */
  private set<K extends string>(raw: JsonObject, key: K): { [key in K]?: true } {
    const value = raw[key];
    return value === undefined
      ? {}
      : value === true
        ? ({ [key]: true } as { [key in K]?: true })
        : this.fail();
  }

  private message<K extends string>(raw: JsonObject, key: K): { [key in K]?: Message } {
    const own = raw[key];
    if (own === undefined) {
      return {};
    }
    const { title, text } = isObject(own) ? own : this.fail();
    const message = {
      ...(title === undefined ? {} : { title: this.text(title) }),
      ...(text === undefined ? {} : { text: this.text(text) }),
    };
    return { [key]: message } as { [key in K]?: Message };
  }

  private rule(raw: JsonObject): ValidationRule {
    const kind = this.word(raw.kind, ['any', 'list', 'source', 'formula', ...MEASURED_KINDS] as const);
    switch (kind) {
      case 'any':
        return { kind };
      case 'list':
        return { kind, values: this.values(raw.values) };
      case 'source':
      case 'formula':
        return { kind, formula: this.text(raw.formula) };
      default: {
        if (raw.operator === undefined) {
          return { kind };
        }
        const operator = this.word(raw.operator, COMPARISONS);
        const value1 = this.text(raw.value1);
        return { kind, operator, value1, ...(takesTwo(operator) ? { value2: this.text(raw.value2) } : {}) };
      }
    }
  }

  private values(value: unknown): string[] {
    if (!Array.isArray(value)) {
      return this.fail();
    }
    return value.length > MAX_VALIDATION_LIST_VALUES
      ? this.fail('too-large')
      : value.map((item: unknown) => this.text(item));
  }

  private firstRule(raw: JsonObject): ValidationRule {
    const { list, type, min, max } = raw;
    if (list !== undefined) {
      const others = ['type', 'min', 'max', 'integer'].some((key) => raw[key] !== undefined);
      return others ? this.fail() : { kind: 'list', values: this.values(list) };
    }
    const integer = this.flag(raw, 'integer');
    if (type !== undefined && ((type !== 'textLength' && type !== 'date') || integer !== undefined)) {
      return this.fail();
    }
    const kind: MeasuredKind = type ?? (integer ? 'integer' : 'number');
    const limit = (value: unknown): Operand =>
      kind === 'date' ? this.day(value) : kind === 'textLength' ? this.length(value) : this.number(value);
    if (min !== undefined && max !== undefined && (min as number | string) > (max as number | string)) {
      return this.fail();
    }
    if (min === undefined && max === undefined) {
      return kind === 'textLength' ? this.fail() : { kind };
    }
    return min === undefined
      ? { kind, operator: 'lessThanOrEqual', value1: limit(max) }
      : max === undefined
        ? { kind, operator: 'greaterThanOrEqual', value1: limit(min) }
        : { kind, operator: 'between', value1: limit(min), value2: limit(max) };
  }

  private number(value: unknown): Operand {
    return typeof value === 'number' && Number.isFinite(value) ? String(value) : this.fail();
  }

  private length(value: unknown): Operand {
    return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= MAX_FIRST_LENGTH
      ? String(value)
      : this.fail();
  }

  /** A day; the ones before the first that is a date in a cell are all before every other. */
  private day(value: unknown): Operand {
    const day = this.text(value);
    return !ISO_DAY.test(day) || !isDay(day) ? this.fail() : isNumberOrFormula(day) ? day : '0';
  }
}

/** Whether `YYYY-MM-DD` names a day there is. */
function isDay(text: string): boolean {
  const [year, month, day] = text.split('-').map(Number);
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Reads `validations`, the rules as the first releases wrote them. */
export function firstValidationsFromJson(
  value: unknown,
  rowCount: number,
  columnCount: number,
  fail: Fail,
): CellValidation[] {
  const read = new ValidationReader(fail);
  return read.rules(value, MAX_FIRST_RULES, (raw) =>
    validateValidation(read.first(raw), rowCount, columnCount),
  );
}

/** Reads `validationRules`. */
export function validationRulesFromJson(
  value: unknown,
  rowCount: number,
  columnCount: number,
  fail: Fail,
): CellValidation[] {
  const read = new ValidationReader(fail);
  return read.rules(
    value,
    MAX_VALIDATION_RULES,
    (raw) => isObject(raw.rule) && validateValidation(read.entry(raw, raw.rule), rowCount, columnCount),
  );
}
