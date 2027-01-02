// SPDX-License-Identifier: MIT
/**
 * A grid worksheet's `conditionalFormats` key in `.rsf`
 * (knowledge/formats/rsf/json-document.md#conditional-formats): its
 * conditional-formatting rules in the order they were applied,
 * `[{ "range": "B2:B20", "stop": false, "rule": { "kind": "formula", … } }]`.
 *
 * Like every key in the codec, a known value with the wrong shape fails the
 * whole file. One thing is lenient on purpose: a rule whose `kind`, or one of
 * whose named choices (an operator, a set of icons), this release does not
 * know is skipped and the file opens, so a later release can add kinds of
 * rule without a new document version, the way an unknown filter condition
 * drops only the filter.
 *
 * The first releases knew three kinds: `cellValue`, `duplicate` and
 * `colorScale`. A rule that is exactly one of those is still written so.
 */
import { isFormula } from '../formula';
import { compileWildcard, unescapeWildcard } from '../formula/criteria';
import { type CellStyle, normalizeHexColor } from '../workbook/cell/style';
import { validateConditionalFormat } from '../workbook/conditional/check';
import { isIconSet } from '../workbook/conditional/icons';
import {
  type CellConditionalFormat,
  type ConditionalFormatRule,
  type ConditionalStyle,
  CONTENT_TESTS,
  type DataBarRule,
  type IconChoice,
  type IconLimit,
  type IconSetRule,
  type Limit,
  LIMIT_TYPES,
  MAX_CONDITIONAL_FORMAT_RULES,
  PERIODS,
  TEXT_TESTS,
} from '../workbook/conditional/rule';
import { COMPARISONS, takesTwo, textOperand } from '../workbook/rules/operand';
import { styleFromJson, styleToJson } from './cell-style';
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

/** What a rule can take away from a cell's look, which a cell's own style has no word for. */
const FLAGS = ['bold', 'italic', 'underline', 'strike'] as const;

// ----- Writing -----

function ruleStyleToJson(style: ConditionalStyle): { [key: string]: Json } {
  // The two colors first and in lower case, as the first releases wrote them.
  const colors = compact({
    backgroundColor: style.backgroundColor?.toLowerCase(),
    textColor: style.textColor?.toLowerCase(),
  });
  const out: { [key: string]: Json } = { ...colors, ...styleToJson({ ...style, ...colors }, '') };
  FLAGS.filter((flag) => style[flag] === false).forEach((flag) => (out[flag] = false));
  return out;
}

const limitToJson = ({ type, value }: Limit): { [key: string]: Json } => ({
  type,
  ...(value === undefined ? {} : { value }),
});

/** The comparisons the first releases knew. */
const FIRST_COMPARISONS = ['greaterThan', 'lessThan', 'between', 'equal'] as const;
type FirstComparison = (typeof FIRST_COMPARISONS)[number];
const isFirst = (operator: string): operator is FirstComparison =>
  (FIRST_COMPARISONS as readonly string[]).includes(operator);

const escapeWildcards = (text: string): string => text.replace(/[~*?]/g, '~$&');

/** A rule as the first releases wrote it, or null for one that is more than they knew. */
function firstForm(rule: ConditionalFormatRule): { [key: string]: Json } | null {
  if (rule.kind === 'colorScale') {
    const [low, high, ...others] = rule.stops;
    return low.type === 'min' && high.type === 'max' && others.length === 0
      ? { kind: 'colorScale', minColor: low.color.toLowerCase(), maxColor: high.color.toLowerCase() }
      : null;
  }
  // They refuse a file with a style that names no color.
  if (!('style' in rule) || (!rule.style.backgroundColor && !rule.style.textColor)) {
    return null;
  }
  const style = ruleStyleToJson(rule.style);
  if (rule.kind === 'repeat' && rule.which === 'duplicate') {
    return { kind: 'duplicate', style };
  }
  if (rule.kind === 'text' && rule.operator === 'contains' && !isFormula(rule.text)) {
    const value1 = unescapeWildcard(rule.text);
    return compileWildcard(rule.text) === null && textOperand(escapeWildcards(value1)) === rule.text
      ? { kind: 'cellValue', operator: 'textContains', value1, style }
      : null;
  }
  if (rule.kind !== 'compare' || !rule.numbersOnly || !isFirst(rule.operator)) {
    return null;
  }
  const { operator, value1, value2 } = rule;
  const values: { [key: string]: string } = takesTwo(operator)
    ? { value1, value2: value2 ?? '' }
    : { value1 };
  return Object.values(values).every((value) => value.trim() !== '' && Number.isFinite(Number(value)))
    ? { kind: 'cellValue', operator, ...values, style }
    : null;
}

function ruleToJson(rule: ConditionalFormatRule): { [key: string]: Json } {
  if (rule.kind === 'colorScale') {
    const stops = rule.stops.map((stop) => ({ ...limitToJson(stop), color: stop.color.toLowerCase() }));
    return { kind: 'scale', stops };
  }
  if (rule.kind === 'dataBar') {
    return compact({ ...rule, min: limitToJson(rule.min), max: limitToJson(rule.max) });
  }
  if (rule.kind === 'iconSet') {
    const limits = rule.limits.map((limit) => ({
      ...limitToJson(limit),
      ...(limit.above ? { above: true } : {}),
    }));
    return compact({ ...rule, limits });
  }
  return { ...compact(rule), style: ruleStyleToJson(rule.style) };
}

/** The worksheet's rules for its JSON object, in the order they were applied. */
export const conditionalFormatsToJson = (rules: readonly CellConditionalFormat[]): Json[] =>
  rules.map(({ rule, stop, ...places }) => ({
    // The rules of the first releases all stop, so it is the other ones that say so.
    ...placesToJson(places, stop ? {} : { stop: false }),
    rule: (places.areas ? null : firstForm(rule)) ?? ruleToJson(rule),
  }));

// ----- Reading -----

/**
 * Reads a grid worksheet's rules against its size. More than
 * {@link MAX_CONDITIONAL_FORMAT_RULES} entries is `too-large`; a rule of a
 * kind or operator this release does not know is skipped; anything else out
 * of shape (a range outside the worksheet, a color that is not `#rrggbb`, a
 * comparison value that is blank) is `bad-shape`. Rules on the same
 * range are all kept, in order, so the cells look as they did when saved.
 */
export function conditionalFormatsFromJson(
  value: unknown,
  rowCount: number,
  columnCount: number,
  fail: Fail,
): CellConditionalFormat[] {
  const read = new FormatReader(fail);
  return read.rules(
    value,
    MAX_CONDITIONAL_FORMAT_RULES,
    (raw) =>
      isObject(raw.rule) && validateConditionalFormat(read.entry(raw, raw.rule), rowCount, columnCount),
  );
}

class FormatReader extends RuleReader {
  entry(raw: JsonObject, rule: JsonObject): CellConditionalFormat {
    return this.placed(raw, {
      rule: this.rule(rule),
      ...(this.flag(raw, 'stop') === false ? {} : { stop: true as const }),
    });
  }

  private number(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : this.fail();
  }

  private color(value: unknown): string {
    return (typeof value === 'string' ? normalizeHexColor(value) : null) ?? this.fail();
  }

  private style(value: unknown): ConditionalStyle {
    const style: CellStyle & ConditionalStyle = styleFromJson(value, 0, this.fail);
    const raw = value as JsonObject;
    FLAGS.filter((flag) => raw[flag] === false).forEach((flag) => (style[flag] = false));
    // Keys of a cell's own style that no rule sets say nothing here.
    (
      ['script', 'fontFamily', 'fontSize', 'horizontalAlign', 'verticalAlign', 'runs', 'reading'] as const
    ).forEach((key) => delete style[key]);
    (['wrap', 'ellipsis', 'shrink', 'indent', 'rotation', 'spread'] as const).forEach(
      (key) => delete style[key],
    );
    return style;
  }

  private limit(value: unknown): Limit {
    if (!isObject(value)) {
      return this.fail();
    }
    const type = this.word(value.type, LIMIT_TYPES);
    return { type, ...(value.value === undefined ? {} : { value: this.text(value.value) }) };
  }

  private list(value: unknown): unknown[] {
    return Array.isArray(value) ? value : this.fail();
  }

  private rule(raw: JsonObject): ConditionalFormatRule {
    const kind = this.text(raw.kind);
    switch (kind) {
      case 'cellValue':
        return this.firstCellValue(raw);
      case 'duplicate':
        return { kind: 'repeat', which: 'duplicate', style: this.style(raw.style) };
      case 'colorScale': {
        const ends = [
          { type: 'min' as const, color: this.color(raw.minColor) },
          { type: 'max' as const, color: this.color(raw.maxColor) },
        ];
        return { kind, stops: ends };
      }
      case 'scale': {
        const stops = this.list(raw.stops).map((stop) => ({
          ...this.limit(stop),
          color: this.color((stop as JsonObject).color),
        }));
        return { kind: 'colorScale', stops };
      }
      case 'dataBar':
        return this.dataBar(raw);
      case 'iconSet':
        return this.iconSet(raw);
      default:
        return this.styled(kind, raw);
    }
  }

  /** The `cellValue` rules of the first releases, which only look at numbers, or for text as it is written. */
  private firstCellValue(raw: JsonObject): ConditionalFormatRule {
    const operator = this.word(raw.operator, [...FIRST_COMPARISONS, 'textContains'] as const);
    const style = this.style(raw.style);
    const value1 = this.text(raw.value1);
    if (operator === 'textContains') {
      return value1.trim() === ''
        ? this.fail()
        : { kind: 'text', operator: 'contains', text: textOperand(escapeWildcards(value1)), style };
    }
    const number = (text: string): string =>
      !Number.isFinite(Number(text)) ? this.fail() : text.trim() === '' ? '0' : text;
    return {
      kind: 'compare',
      operator,
      value1: number(value1),
      ...(operator === 'between' ? { value2: number(this.text(raw.value2)) } : {}),
      numbersOnly: true,
      style,
    };
  }

  private styled(kind: string, raw: JsonObject): ConditionalFormatRule {
    const style = (): ConditionalStyle => this.style(raw.style);
    switch (kind) {
      case 'compare': {
        const operator = this.word(raw.operator, COMPARISONS);
        return {
          kind,
          operator,
          value1: this.text(raw.value1),
          ...(takesTwo(operator) ? { value2: this.text(raw.value2) } : {}),
          ...(this.flag(raw, 'numbersOnly') ? { numbersOnly: true } : {}),
          style: style(),
        };
      }
      case 'text':
        return {
          kind,
          operator: this.word(raw.operator, TEXT_TESTS),
          text: this.text(raw.text),
          style: style(),
        };
      case 'content':
        return { kind, holds: this.word(raw.holds, CONTENT_TESTS), style: style() };
      case 'period':
        return { kind, period: this.word(raw.period, PERIODS), style: style() };
      case 'repeat':
        return { kind, which: this.word(raw.which, ['duplicate', 'unique'] as const), style: style() };
      case 'rank':
        return {
          kind,
          from: this.word(raw.from, ['top', 'bottom'] as const),
          count: this.number(raw.count),
          ...(this.flag(raw, 'percent') ? { percent: true } : {}),
          style: style(),
        };
      case 'average':
        return {
          kind,
          side: this.word(raw.side, ['above', 'below'] as const),
          ...(this.flag(raw, 'equal') ? { equal: true } : {}),
          ...(raw.deviations === undefined ? {} : { deviations: this.number(raw.deviations) }),
          style: style(),
        };
      case 'formula':
        return { kind, formula: this.text(raw.formula), style: style() };
      default:
        throw new Unknown();
    }
  }

  private dataBar(raw: JsonObject): DataBarRule {
    const color = (key: string): object => (raw[key] === undefined ? {} : { [key]: this.color(raw[key]) });
    const number = (key: string): object => (raw[key] === undefined ? {} : { [key]: this.number(raw[key]) });
    const flag = (key: string): object => (this.flag(raw, key) ? { [key]: true } : {});
    return {
      kind: 'dataBar',
      min: this.limit(raw.min),
      max: this.limit(raw.max),
      color: this.color(raw.color),
      ...flag('gradient'),
      ...color('border'),
      ...color('negativeColor'),
      ...color('negativeBorder'),
      ...(raw.axis === undefined ? {} : { axis: this.word(raw.axis, ['middle', 'none'] as const) }),
      ...color('axisColor'),
      ...flag('fromRight'),
      ...number('shortest'),
      ...number('longest'),
      ...flag('barOnly'),
    };
  }

  private iconSet(raw: JsonObject): IconSetRule {
    const set = (value: unknown): IconChoice['set'] => {
      const name = this.text(value);
      if (!isIconSet(name)) {
        throw new Unknown();
      }
      return name;
    };
    const icon = (value: unknown): IconChoice | null =>
      value === null
        ? null
        : isObject(value)
          ? { set: set(value.set), index: this.number(value.index) }
          : this.fail();
    return {
      kind: 'iconSet',
      set: set(raw.set),
      limits: this.list(raw.limits).map((own): IconLimit => {
        const limit = this.limit(own);
        return this.flag(own as JsonObject, 'above') ? { ...limit, above: true } : limit;
      }),
      ...(this.flag(raw, 'reverse') ? { reverse: true } : {}),
      ...(this.flag(raw, 'iconOnly') ? { iconOnly: true } : {}),
      ...(raw.icons === undefined ? {} : { icons: this.list(raw.icons).map(icon) }),
    };
  }
}
