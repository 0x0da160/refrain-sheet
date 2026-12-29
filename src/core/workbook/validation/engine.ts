// SPDX-License-Identifier: MIT
/**
 * Whether the cells of a worksheet keep to their data-validation rules, and
 * what the lists of rules offer. A cell is judged by the value it has, the
 * result of its formula included, as other spreadsheets do. What the cells of
 * a list hold is kept until something in the workbook changes.
 */
import { type AstNode, isFormula, partsOf } from '../../formula';
import type { RefArea } from '../../formula/functions';
import { codePointLength } from '../../formula/text';
import { readMoment } from '../../formula/text-number';
import { coerceToText, type FormulaValue, literalToValue, numberToText } from '../../formula/value';
import type { PrintArea } from '../../print-layout';
import { shownParts } from '../cell/number-format';
import type { NumberFormat } from '../cell/style';
import { type EnteredInput, enteredInput, inputOfValue } from '../entered-input';
import {
  type Comparison,
  movedAst,
  type NamedFormulas,
  type Operand,
  operandValue,
  takesTwo,
} from '../rules/operand';
import type { Worksheet } from '../worksheet';
import type { CellValidation, MeasuredKind, MeasuredRule, ValidationProblem } from './rule';

/** What the rules ask of the workbook. */
export interface ValidationHost extends NamedFormulas {
  sheetByName(name: string): Worksheet | null;
  evaluate(sheet: Worksheet, row: number, col: number): FormulaValue;
  /** A formula as it is `rows` rows further down, worked out for the cell at `row`, `col`. */
  evaluateFormula(sheet: Worksheet, ast: AstNode, rows: number, row: number, col: number): FormulaValue;
  /** The cells such a formula names, or every value it comes to. */
  evaluateCells(
    sheet: Worksheet,
    ast: AstNode,
    rows: number,
    row: number,
    col: number,
  ): RefArea | FormulaValue[];
  /** A cell's text as it is displayed. */
  display(sheet: Worksheet, row: number, col: number): string;
  /** Changes with everything that can change a result. */
  revision(): number;
}

/** A value a list offers. */
export interface Choice {
  text: string;
  /** What a cell gets that is given it, with a number format when it needs one to show the same. */
  entered: EnteredInput;
}

/** Most values a list offers, and most cells looked through for them. */
const MAX_CHOICES = 32_767;
const MAX_CHOICE_CELLS = 1_000_000;

/** The value alone, for a set of them: text in any case, and a number is never a text. */
const keyOf = (value: FormulaValue): string | null =>
  value.type === 'empty' || value.type === 'error'
    ? null
    : value.type === 'string'
      ? `s${value.value.toLowerCase()}`
      : `${value.type}${value.value}`;

/** What a formula comes to that the app cannot work out; such a rule is not gone by. */
const isUnknown = (value: FormulaValue): boolean =>
  value.type === 'error' && (value.code === '#NAME?' || value.code === '#ERROR!');

/** The problems of a value below and above its limits. */
const BESIDE: Readonly<Record<MeasuredKind, readonly [low: ValidationProblem, high: ValidationProblem]>> = {
  number: ['tooSmall', 'tooLarge'],
  integer: ['tooSmall', 'tooLarge'],
  textLength: ['tooShort', 'tooLong'],
  date: ['tooEarly', 'tooLate'],
  time: ['tooEarly', 'tooLate'],
};

/** A cell with the rule that counts for it. */
interface Place {
  sheet: Worksheet;
  own: CellValidation;
  row: number;
  col: number;
}

export class Validations {
  private revision = -1;
  /** What the cells of a list hold, by where they are. */
  private listed = new Map<string, ReadonlySet<string>>();

  constructor(private readonly host: ValidationHost) {}

  /** Why the cell at `row`, `col` breaks the rule `own`, or null when it does not. */
  problemOf(sheet: Worksheet, own: CellValidation, row: number, col: number): ValidationProblem | null {
    return this.judge({ sheet, own, row, col });
  }

  /** The values the list of a rule offers for a cell of it, without blanks and none twice. */
  choicesOf(sheet: Worksheet, own: CellValidation, row: number, col: number): Choice[] {
    const { rule } = own;
    if (rule.kind === 'list') {
      return rule.values.map((text) => ({ text, entered: { input: text } }));
    }
    const source = rule.kind === 'source' ? this.sourceOf(rule.formula, { sheet, own, row, col }) : [];
    const seen = new Set<string>();
    const choices: Choice[] = [];
    const add = (value: FormulaValue, shown: () => string, format?: NumberFormat): void => {
      const text = keyOf(value) === null ? '' : shown();
      if (text !== '' && !seen.has(text)) {
        seen.add(text);
        choices.push({ text, entered: enteredChoice(text, value, format) });
      }
    };
    if (Array.isArray(source)) {
      source.slice(0, MAX_CHOICES).forEach((value) => add(value, () => coerceToText(value) ?? ''));
      return choices;
    }
    const from = source && this.sheetOf(source, sheet);
    for (const [r, c] of from ? cellsOf(source, from) : []) {
      add(
        this.host.evaluate(from!, r, c),
        () => this.host.display(from!, r, c),
        from!.getStyle(r, c)?.numberFormat,
      );
      if (choices.length >= MAX_CHOICES) break;
    }
    return choices;
  }

  private judge(at: Place): ValidationProblem | null {
    const { own, sheet, row, col } = at;
    const { rule } = own;
    const value = this.host.evaluate(sheet, row, col);
    if (value.type === 'empty' || (value.type === 'string' && value.value.trim() === '')) {
      return own.required ? 'required' : null;
    }
    switch (rule.kind) {
      case 'any':
        return null;
      case 'list':
        return rule.values.some((text) => isValue(value, text)) ? null : 'notInList';
      case 'source':
        return this.isListed(rule.formula, value, at) ? null : 'notInList';
      case 'formula': {
        const result = this.operand(rule.formula, at);
        const allows =
          result === null ||
          isUnknown(result) ||
          (result.type === 'boolean' && result.value) ||
          (result.type === 'number' && result.value !== 0);
        return allows ? null : 'notAllowed';
      }
      default:
        return this.measured(rule, value, at);
    }
  }

  private measured(rule: MeasuredRule, value: FormulaValue, at: Place): ValidationProblem | null {
    const { kind, operator } = rule;
    const measure = measureOf(kind, value);
    if (typeof measure === 'string') {
      return measure;
    }
    if (operator === undefined) {
      return isOfKind(kind, value, at) ? null : kind === 'time' ? 'notTime' : 'notDate';
    }
    const limits = [rule.value1, ...(takesTwo(operator) ? [rule.value2] : [])].map((limit) =>
      this.operand(limit ?? '', at),
    );
    // A limit in a blank cell allows everything, and one that is no number nothing.
    if (limits.some((limit) => limit === null || isUnknown(limit))) {
      return null;
    }
    const numbers = limits.map((limit) => (limit && numberOf(kind, limit)) ?? NaN);
    return numbers.some(Number.isNaN) ? 'notAllowed' : compared(kind, measure, operator, numbers);
  }

  /** The formula `src` of a rule for a cell, or null when it cannot be read. */
  private astOf(src: string, { sheet, own, row, col }: Place): AstNode | null {
    const ast = movedAst(src, col - own.left);
    return ast && this.host.withNames(sheet, ast, row - own.top, row, col);
  }

  /** What a value or formula of a rule comes to for a cell; null when it looks at a blank cell that allows everything. */
  private operand(operand: Operand, at: Place): FormulaValue | null {
    if (!isFormula(operand)) {
      return operandValue(operand);
    }
    const { sheet, own, row, col } = at;
    const ast = this.astOf(operand, at);
    if (!ast) {
      return { type: 'error', code: '#ERROR!' };
    }
    return !own.required && this.namesBlank(ast, at)
      ? null
      : this.host.evaluateFormula(sheet, ast, row - own.top, row, col);
  }

  /** Whether a formula looks at a single cell, other than the one it judges, that is blank. */
  private namesBlank(ast: AstNode, at: Place): boolean {
    if (ast.kind !== 'ref') {
      return ast.kind !== 'span' && partsOf(ast).some((part) => this.namesBlank(part, at));
    }
    const { sheet, own, row, col } = at;
    const target = ast.sheet === undefined ? sheet : this.host.sheetByName(ast.sheet);
    const place = ast.absRow ? ast.row : ast.row + row - own.top;
    return (
      target !== null &&
      !(target === sheet && place === row && ast.col === col) &&
      this.host.evaluate(target, place, ast.col).type === 'empty'
    );
  }

  // ----- Lists in cells -----

  /** The cells or values a list comes from; null when a cell it depends on is blank or it cannot be worked out. */
  private sourceOf(formula: string, at: Place): RefArea | FormulaValue[] | null {
    const { sheet, own, row, col } = at;
    const ast = this.astOf(formula, at);
    if (!ast || (ast.kind !== 'ref' && !own.required && this.namesBlank(ast, at))) {
      return null;
    }
    const source = this.host.evaluateCells(sheet, ast, row - own.top, row, col);
    return Array.isArray(source) && source.length === 1 && source[0].type === 'error' ? null : source;
  }

  private isListed(formula: string, value: FormulaValue, at: Place): boolean {
    const source = this.sourceOf(formula, at);
    const key = keyOf(value);
    if (source === null || key === null) {
      return source === null;
    }
    if (Array.isArray(source)) {
      return source.some((own) => keyOf(own) === key);
    }
    const sheet = this.sheetOf(source, at.sheet);
    return sheet === null || this.heldBy(sheet, source).has(key);
  }

  private heldBy(sheet: Worksheet, area: PrintArea): ReadonlySet<string> {
    const revision = this.host.revision();
    if (this.revision !== revision) {
      this.revision = revision;
      this.listed.clear();
    }
    const place = [sheet.id, area.top, area.left, area.bottom, area.right].join('|');
    let held = this.listed.get(place);
    if (!held) {
      const keys = new Set<string>();
      for (const [row, col] of cellsOf(area, sheet)) {
        const key = keyOf(this.host.evaluate(sheet, row, col));
        if (key !== null) keys.add(key);
      }
      held = keys;
      this.listed.set(place, held);
    }
    return held;
  }

  private sheetOf({ sheet }: RefArea, home: Worksheet): Worksheet | null {
    return sheet === undefined ? home : this.host.sheetByName(sheet);
  }
}

/** The cells of `area` down to the last row of the worksheet that holds anything, row by row. */
function* cellsOf(area: PrintArea, sheet: Worksheet): Iterable<readonly [row: number, col: number]> {
  const bottom = Math.min(area.bottom, sheet.usedExtent().rows - 1);
  const right = Math.min(area.right, sheet.columnCount - 1);
  let left = MAX_CHOICE_CELLS;
  for (let row = Math.max(0, area.top); row <= bottom; row++) {
    for (let col = Math.max(0, area.left); col <= right; col++) {
      if (left-- <= 0) return;
      yield [row, col];
    }
  }
}

/** Whether a cell with `value` holds what `text` in a list says: that text, or the number or the like it is typed for. */
function isValue(value: FormulaValue, text: string): boolean {
  if (value.type === 'string') {
    return value.value === text;
  }
  const own = operandValue(text);
  return (
    (value.type === 'number' && value.written === text) ||
    (own.type === value.type && 'value' in own && 'value' in value && own.value === value.value)
  );
}

/** What a cell gets that is given a value of another one, which shows it as `text` in its `format`. */
function enteredChoice(text: string, value: FormulaValue, format: NumberFormat | undefined): EnteredInput {
  if (value.type !== 'number') {
    return { input: inputOfValue(value) };
  }
  const typed = enteredInput(text, undefined, { year: new Date().getFullYear(), typed: false });
  const plain = literalToValue(typed?.input ?? text);
  if (plain.type === 'number' && plain.value === value.value) {
    return typed ?? { input: text };
  }
  return { input: value.written ?? numberToText(value.value), ...(format ? { numberFormat: format } : {}) };
}

/** The number `value` is to a rule of `kind`. Cells from a CSV file hold dates as text, which formulas read, too. */
function numberOf(kind: MeasuredKind, value: FormulaValue): number | null {
  if (value.type === 'string' && (kind === 'date' || kind === 'time')) {
    const { day = null, time = null } = readMoment(value.value) ?? {};
    return (kind === 'date' ? day : time) === null ? null : (day ?? 0) + (time ?? 0);
  }
  return value.type === 'number' ? value.value : null;
}

/** The number a rule of `kind` looks at, or what the value is not. */
function measureOf(kind: MeasuredKind, value: FormulaValue): number | ValidationProblem {
  if (kind === 'textLength') {
    const text = coerceToText(value);
    return text === null ? 'notAllowed' : codePointLength(text);
  }
  const number = numberOf(kind, value);
  if (number === null) {
    return kind === 'date' ? 'notDate' : kind === 'time' ? 'notTime' : 'notNumber';
  }
  return kind === 'integer' && !Number.isInteger(number) ? 'notInteger' : number;
}

/** Whether a number is a date or a time by more than its size, for a rule that allows every one. */
function isOfKind(kind: MeasuredKind, value: FormulaValue, { sheet, row, col }: Place): boolean {
  if ((kind !== 'date' && kind !== 'time') || value.type !== 'number') {
    return true; // text was read as one
  }
  const shows = shownParts(sheet.getStyle(row, col)?.numberFormat);
  return shows[kind] || isFormula(sheet.getValue(row, col)) || !!value.written;
}

/** What is wrong with `measure` beside its limits, or null. Nothing is between a limit and a smaller one. */
function compared(
  kind: MeasuredKind,
  measure: number,
  operator: Comparison,
  [a, b = a]: readonly number[],
): ValidationProblem | null {
  const [low, high] = BESIDE[kind];
  switch (operator) {
    case 'between':
      return measure < a ? low : measure > b ? high : null;
    case 'notBetween':
      return measure < a || measure > b ? null : 'notAllowed';
    case 'equal':
      return measure === a ? null : 'notAllowed';
    case 'notEqual':
      return measure === a ? 'notAllowed' : null;
    case 'greaterThan':
      return measure > a ? null : low;
    case 'greaterThanOrEqual':
      return measure >= a ? null : low;
    case 'lessThan':
      return measure < a ? null : high;
    case 'lessThanOrEqual':
      return measure <= a ? null : high;
  }
}
