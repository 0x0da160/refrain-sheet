// SPDX-License-Identifier: MIT
/**
 * A grid worksheet's `conditionalFormats` key in `.rsf`
 * (knowledge/formats/rsf/json-document.md#conditional-formats): its
 * conditional-formatting rules in the order they were applied,
 * `[{ "range": "B2:B20", "rule": { "kind": "cellValue", … } }]`.
 *
 * Like every key in the codec, a known value with the wrong shape fails the
 * whole file. One thing is lenient on purpose: a rule whose `kind` or
 * `operator` this release does not know is skipped and the file opens, so a
 * later release can add kinds of rule (a data bar, the top ten) without a new
 * document version, the way an unknown filter condition drops only the filter.
 */
import { normalizeHexColor } from '../workbook/cell/style';
import {
  CELL_VALUE_OPERATORS,
  CONDITIONAL_FORMAT_KINDS,
  MAX_CONDITIONAL_FORMAT_RULES,
  validateConditionalFormat,
  type CellConditionalFormat,
  type ConditionalFormatRule,
  type ConditionalFormatStyle,
} from '../workbook/conditional-format';
import { parsePrintArea, printAreaToText } from '../workbook/print-area';

type Fail = (reason?: 'too-large') => never;
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: unknown };

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function styleToJson(style: ConditionalFormatStyle): { [key: string]: Json } {
  const out: { [key: string]: Json } = {};
  if (style.backgroundColor !== undefined) out.backgroundColor = style.backgroundColor.toLowerCase();
  if (style.textColor !== undefined) out.textColor = style.textColor.toLowerCase();
  return out;
}

function ruleToJson(rule: ConditionalFormatRule): { [key: string]: Json } {
  switch (rule.kind) {
    case 'cellValue':
      return {
        kind: rule.kind,
        operator: rule.operator,
        value1: rule.value1,
        ...(rule.operator === 'between' ? { value2: rule.value2 ?? '' } : {}),
        style: styleToJson(rule.style),
      };
    case 'duplicate':
      return { kind: rule.kind, style: styleToJson(rule.style) };
    case 'colorScale':
      return {
        kind: rule.kind,
        minColor: rule.minColor.toLowerCase(),
        maxColor: rule.maxColor.toLowerCase(),
      };
  }
}

/** The worksheet's rules for its JSON object, in the order they were applied. */
export function conditionalFormatsToJson(rules: readonly CellConditionalFormat[]): Json[] {
  return rules.map((cf) => ({ range: printAreaToText(cf), rule: ruleToJson(cf.rule) }));
}

/**
 * Reads a grid worksheet's rules against its size. More than
 * {@link MAX_CONDITIONAL_FORMAT_RULES} entries is `too-large`; a rule of a
 * kind or operator this release does not know is skipped; anything else out
 * of shape (a range outside the worksheet, a color that is not `#rrggbb`, a
 * comparison value that is not a number) is `bad-shape`. Rules on the same
 * range are all kept, in order, so the cells look as they did when saved.
 */
export function conditionalFormatsFromJson(
  value: unknown,
  rowCount: number,
  columnCount: number,
  fail: Fail,
): CellConditionalFormat[] {
  if (!Array.isArray(value)) {
    return fail();
  }
  if (value.length > MAX_CONDITIONAL_FORMAT_RULES) {
    return fail('too-large');
  }
  const out: CellConditionalFormat[] = [];
  for (const raw of value as unknown[]) {
    if (!isObject(raw) || typeof raw.range !== 'string' || !isObject(raw.rule)) {
      return fail();
    }
    const area = parsePrintArea(raw.range);
    if (!area || printAreaToText(area) !== raw.range) {
      return fail();
    }
    const rule = ruleFromJson(raw.rule, fail);
    if (rule === null) {
      continue;
    }
    out.push(validateConditionalFormat({ ...area, rule }, rowCount, columnCount) ?? fail());
  }
  return out;
}

/** One rule, or null when its kind or operator is one this release does not know. */
function ruleFromJson(raw: JsonObject, fail: Fail): ConditionalFormatRule | null {
  const kind = raw.kind;
  if (typeof kind !== 'string') {
    return fail();
  }
  if (!(CONDITIONAL_FORMAT_KINDS as readonly string[]).includes(kind)) {
    return null;
  }
  if (kind === 'colorScale') {
    return { kind, minColor: color(raw.minColor, fail), maxColor: color(raw.maxColor, fail) };
  }
  if (kind === 'duplicate') {
    return { kind, style: styleFromJson(raw.style, fail) };
  }
  // An operator this release does not know may come with other operands: skipped before they are read.
  const operator = raw.operator;
  if (typeof operator !== 'string') {
    return fail();
  }
  if (!(CELL_VALUE_OPERATORS as readonly string[]).includes(operator)) {
    return null;
  }
  const style = styleFromJson(raw.style, fail);
  if (typeof raw.value1 !== 'string') {
    return fail();
  }
  const op = operator as (typeof CELL_VALUE_OPERATORS)[number];
  if (op !== 'between') {
    return { kind: 'cellValue', operator: op, value1: raw.value1, style };
  }
  if (typeof raw.value2 !== 'string') {
    return fail();
  }
  return { kind: 'cellValue', operator: op, value1: raw.value1, value2: raw.value2, style };
}

function color(value: unknown, fail: Fail): string {
  return (typeof value === 'string' ? normalizeHexColor(value) : null) ?? fail();
}

function styleFromJson(value: unknown, fail: Fail): ConditionalFormatStyle {
  if (!isObject(value)) {
    return fail();
  }
  const style: ConditionalFormatStyle = {};
  if (value.backgroundColor !== undefined) style.backgroundColor = color(value.backgroundColor, fail);
  if (value.textColor !== undefined) style.textColor = color(value.textColor, fail);
  return style;
}
