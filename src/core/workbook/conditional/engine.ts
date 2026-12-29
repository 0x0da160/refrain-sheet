// SPDX-License-Identifier: MIT
/**
 * What the conditional formats of a worksheet make of each of its cells. The
 * looks are kept until something in the workbook changes, and what a rule has
 * to know of all its cells together until one of these does.
 */
import { type AstNode, isFormula } from '../../formula';
import {
  coerceToText,
  type ColumnData,
  EMPTY_VALUE,
  errorValue,
  type FormulaValue,
} from '../../formula/value';
import type { Worksheet } from '../worksheet';
import { compares, hasText, holds, isInPeriod, saysYes } from './match';
import { isRepeatable, RuleFacts, type RuleNumbers } from './numbers';
import { movedAst, type NamedFormulas, operandValue } from '../rules/operand';
import {
  type CellConditionalFormat,
  type ConditionalStyle,
  type IconChoice,
  isStyled,
  type Limit,
  type ScaleRule,
  type StyledRule,
} from './rule';
import { areasOf, covers } from '../rules/area';
import type { Operand } from '../rules/operand';
import { barOf, type CellBar, iconFor, scaleColor } from './scale';
import { stylesTogether } from './style';

/** What the engine asks of the workbook. */
export interface FormatHost extends NamedFormulas {
  evaluate(sheet: Worksheet, row: number, col: number): FormulaValue;
  /** Rows `top..bottom` of a column at once; null outside the worksheet. */
  column(sheet: Worksheet, col: number, top: number, bottom: number): ColumnData | null;
  /** A formula as it is `rows` rows further down, worked out for the cell at `row`, `col`. */
  evaluateFormula(sheet: Worksheet, ast: AstNode, rows: number, row: number, col: number): FormulaValue;
  /** Today as a serial number. */
  today(): number;
  /** Changes with everything that can change a result. */
  revision(): number;
}

/** What the rules of a worksheet make of one cell. */
export interface ConditionalLook {
  style: ConditionalStyle;
  bar?: CellBar;
  icon?: IconChoice;
  /** The bar or the icon stands in place of the value. */
  hidesValue?: true;
}

/** Looks kept at most for a worksheet: many times the cells of a screen, and few enough to forget at once. */
const MAX_KEPT_LOOKS = 200_000;
/** More than the columns of any worksheet, to number its cells. */
const COLUMNS = 1 << 15;

/** What was found out since the last change. */
interface Kept {
  revision: number;
  /** By the number of the cell. */
  looks: Map<number, ConditionalLook | null>;
  facts: Map<CellConditionalFormat, RuleFacts>;
  /** The limits that are the same for every cell. */
  limits: Map<Limit, number | null>;
}

export class ConditionalFormats {
  private readonly kept = new WeakMap<Worksheet, Kept>();
  /** What was last found out of the cells of each rule, which may still hold after a change. */
  private readonly facts = new WeakMap<Worksheet, WeakMap<CellConditionalFormat, RuleFacts>>();

  constructor(private readonly host: FormatHost) {}

  /** What the rules of `sheet` make of a cell, or null when none matches it. */
  lookOf(sheet: Worksheet, row: number, col: number): ConditionalLook | null {
    if (sheet.conditionalFormats.length === 0) {
      return null;
    }
    const kept = this.keptFor(sheet);
    const key = row * COLUMNS + col;
    let look = kept.looks.get(key);
    if (look === undefined) {
      look = this.findLook(sheet, kept, row, col);
      if (kept.looks.size >= MAX_KEPT_LOOKS) kept.looks.clear();
      kept.looks.set(key, look);
    }
    return look;
  }

  private keptFor(sheet: Worksheet): Kept {
    const revision = this.host.revision();
    let kept = this.kept.get(sheet);
    if (kept?.revision !== revision) {
      kept = { revision, looks: new Map(), facts: new Map(), limits: new Map() };
      this.kept.set(sheet, kept);
    }
    return kept;
  }

  private findLook(sheet: Worksheet, kept: Kept, row: number, col: number): ConditionalLook | null {
    const rules = sheet.conditionalFormats;
    let look: ConditionalLook | null = null;
    for (let i = rules.length - 1; i >= 0; i--) {
      const cf = rules[i];
      const own = covers(cf, row, col) ? this.byRule(sheet, kept, cf, row, col) : null;
      if (own) {
        look = look ? together(look, own) : own;
        if (cf.stop) break;
      }
    }
    return look;
  }

  /** What one rule makes of a cell it is for, or null when it does not match it. */
  private byRule(
    sheet: Worksheet,
    kept: Kept,
    cf: CellConditionalFormat,
    row: number,
    col: number,
  ): ConditionalLook | null {
    const { rule } = cf;
    const value = this.host.evaluate(sheet, row, col);
    const at = { sheet, cf, row, col };
    if (isStyled(rule)) {
      return this.matches(rule, value, at, kept) ? { style: rule.style } : null;
    }
    return value.type === 'number' ? this.scaled(rule, value.value, at, kept) : null;
  }

  private matches(rule: StyledRule, value: FormulaValue, at: Place, kept: Kept): boolean {
    switch (rule.kind) {
      case 'compare':
        return (
          (!rule.numbersOnly || value.type === 'number') &&
          compares(
            value,
            rule.operator,
            this.operand(rule.value1, at),
            rule.value2 === undefined ? EMPTY_VALUE : this.operand(rule.value2, at),
          )
        );
      case 'text': {
        const text = isFormula(rule.text) ? coerceToText(this.operand(rule.text, at)) : rule.text;
        return text !== null && hasText(value, rule.operator, text);
      }
      case 'content':
        return holds(value, rule.holds);
      case 'period':
        return isInPeriod(value, rule.period, this.host.today());
      case 'formula':
        return saysYes(this.operand(rule.formula, at));
      case 'repeat':
        return isRepeatable(value) && this.factsOf(at, kept).repeats(value) === (rule.which === 'duplicate');
      case 'rank': {
        if (value.type !== 'number') return false;
        const { numbers } = this.factsOf(at, kept);
        const count = rule.percent ? Math.max(1, Math.floor((numbers.count * rule.count) / 100)) : rule.count;
        const last = numbers.ranked(count, rule.from);
        return rule.from === 'top' ? value.value >= last : value.value <= last;
      }
      case 'average': {
        if (value.type !== 'number') return false;
        const { mean, deviation } = this.factsOf(at, kept).numbers.spread;
        const away = (rule.deviations ?? 0) * deviation;
        const distance = rule.side === 'above' ? value.value - (mean + away) : mean - away - value.value;
        return distance > 0 || (rule.equal === true && distance === 0);
      }
    }
  }

  private scaled(rule: ScaleRule, value: number, at: Place, kept: Kept): ConditionalLook | null {
    if (rule.kind === 'colorScale') {
      const stops = this.limits(rule.stops, at, kept);
      return stops && { style: { backgroundColor: scaleColor(rule, stops, value) } };
    }
    if (rule.kind === 'dataBar') {
      const ends = this.limits([rule.min, rule.max], at, kept);
      return (
        ends && {
          style: {},
          bar: barOf(rule, Math.min(...ends), Math.max(...ends), value),
          ...(rule.barOnly ? { hidesValue: true } : {}),
        }
      );
    }
    const limits = this.limits(rule.limits, at, kept);
    const icon = limits && iconFor(rule, limits, value);
    // Where no icon is for a number, the cell still leaves out the number.
    return limits && (icon !== null || rule.iconOnly)
      ? { style: {}, ...(icon ? { icon } : {}), ...(rule.iconOnly ? { hidesValue: true } : {}) }
      : null;
  }

  private factsOf({ sheet, cf }: Place, { facts }: Kept): RuleFacts {
    let own = facts.get(cf);
    if (!own) {
      let known = this.facts.get(sheet);
      if (!known) this.facts.set(sheet, (known = new WeakMap()));
      const columns = this.columnsOf(sheet, cf);
      own = known.get(cf);
      if (!own?.holdFor(columns)) {
        own = new RuleFacts(columns);
        known.set(cf, own);
      }
      facts.set(cf, own);
    }
    return own;
  }

  private columnsOf(sheet: Worksheet, cf: CellConditionalFormat): ColumnData[] {
    const columns: ColumnData[] = [];
    for (const { top, left, bottom, right } of areasOf(cf)) {
      for (let col = left; col <= right; col++) {
        const column = this.host.column(sheet, col, top, bottom);
        if (column) columns.push(column);
      }
    }
    return columns;
  }

  private operand(operand: Operand, { sheet, cf, row, col }: Place): FormulaValue {
    if (!isFormula(operand)) {
      return operandValue(operand);
    }
    const ast = movedAst(operand, col - cf.left);
    const rows = row - cf.top;
    return ast
      ? this.host.evaluateFormula(sheet, this.host.withNames(sheet, ast, rows, row, col), rows, row, col)
      : errorValue('#ERROR!');
  }

  /** The limits of a scale as numbers, or null when one of them is none. */
  private limits(limits: readonly Limit[], at: Place, kept: Kept): number[] | null {
    const { numbers } = this.factsOf(at, kept);
    const found = limits.map((limit, i) => {
      let known = kept.limits.get(limit);
      if (known === undefined) {
        // An end of a bar that takes in 0.
        known =
          limit.type === 'auto'
            ? i === 0
              ? Math.min(0, numbers.lowest)
              : Math.max(0, numbers.highest)
            : this.limit(limit, at, numbers);
        kept.limits.set(limit, known);
      }
      return known;
    });
    return found.every((n): n is number => n !== null) ? found : null;
  }

  /** A formula of a limit is worked out for the first cell of the rule, and is the same for all of them. */
  private limit({ type, value }: Limit, { sheet, cf }: Place, numbers: RuleNumbers): number | null {
    if (type === 'min') return numbers.lowest;
    if (type === 'max') return numbers.highest;
    const own = this.operand(value ?? '', { sheet, cf, row: cf.top, col: cf.left });
    if (own.type !== 'number') return null;
    const number =
      type === 'percent'
        ? numbers.atPercent(own.value)
        : type === 'percentile'
          ? numbers.percentile(own.value)
          : own.value;
    return Number.isNaN(number) ? null : number;
  }
}

interface Place {
  sheet: Worksheet;
  cf: CellConditionalFormat;
  row: number;
  col: number;
}

/** `first` with what `second` adds to it. */
function together(first: ConditionalLook, second: ConditionalLook): ConditionalLook {
  const bar = first.bar ?? second.bar;
  const icon = first.icon ?? second.icon;
  return {
    style: stylesTogether(first.style, second.style),
    ...(bar ? { bar } : {}),
    ...(icon ? { icon } : {}),
    ...(first.hidesValue || second.hidesValue ? { hidesValue: true } : {}),
  };
}
