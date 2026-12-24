// SPDX-License-Identifier: MIT
/**
 * Conditional formatting: rules that change how a cell is *shown* by the
 * value it computes to, never the value itself, a formula's result, the order
 * of a sort or a filter, or a CSV export.
 *
 * A worksheet's rules (`Worksheet.conditionalFormats`) are saved with the
 * file, change only through undoable history entries, and follow rows and
 * columns that are inserted, deleted and moved (`./places.ts`). They stand in
 * the order they were applied. The last one counts first: each part of a
 * cell's look (its fill, the color of its text, one of its borders) comes
 * from the last rule that matches the cell and sets it, and a rule that
 * {@link CellConditionalFormat.stop}s keeps the ones before it from counting
 * for the cells it matches.
 *
 * Everything here is pure and DOM-free. Which cells a rule matches is worked
 * out in `./engine.ts`.
 */
import type { PrintArea } from '../../print-layout';
import type { BorderSide, CellStyle } from '../cell/style';
import { ICON_SETS, type IconSetName } from './icons';

/** Most rules a worksheet can have. */
export const MAX_CONDITIONAL_FORMAT_RULES = 1000;

/** Most ranges one rule can be for. */
export const MAX_RULE_AREAS = 1000;

/** Longest value, text or formula a rule can hold. */
export const MAX_CONDITIONAL_FORMAT_VALUE_LENGTH = 2000;

/**
 * What a matching rule makes of a cell's look. As with a cell's own style a
 * key that is absent changes nothing, but `false` says something here: the
 * cell's text is not bold (italic, underlined, struck through) while the rule
 * matches.
 */
export type ConditionalStyle = Pick<
  CellStyle,
  | 'bold'
  | 'italic'
  | 'underline'
  | 'doubleUnderline'
  | 'strike'
  | 'textColor'
  | 'backgroundColor'
  | 'fillPattern'
  | 'patternColor'
  | 'fillGradient'
  | 'numberFormat'
  | BorderSide
  | `${BorderSide}Style`
  | `${BorderSide}Width`
  | `${BorderSide}Dash`
>;

/**
 * A value a rule compares with, as a person types it into a cell: a number,
 * a date, text, or a formula that begins with `=`. The references of a
 * formula are the ones for the first cell of the rule, the left top one of
 * its ranges taken together, and move along with the others.
 */
export type Operand = string;

export const COMPARISONS = [
  'greaterThan',
  'greaterThanOrEqual',
  'lessThan',
  'lessThanOrEqual',
  'equal',
  'notEqual',
  'between',
  'notBetween',
] as const;
export type Comparison = (typeof COMPARISONS)[number];

/** Whether a comparison has a second value. */
export const takesTwo = (operator: Comparison): boolean =>
  operator === 'between' || operator === 'notBetween';

/** The cell's value compared with one or two others, as a formula compares them. */
export interface CompareRule {
  kind: 'compare';
  operator: Comparison;
  value1: Operand;
  value2?: Operand;
  /** Only cells with a number count: to a comparison a blank cell is 0, and text is above every number. */
  numbersOnly?: true;
  style: ConditionalStyle;
}

export const TEXT_TESTS = ['contains', 'notContains', 'beginsWith', 'endsWith'] as const;
export type TextTest = (typeof TEXT_TESTS)[number];

/** What the cell's text holds, in upper or lower case; `*`, `?` and `~` make a pattern of what it contains. */
export interface TextRule {
  kind: 'text';
  operator: TextTest;
  text: Operand;
  style: ConditionalStyle;
}

export const CONTENT_TESTS = ['blank', 'notBlank', 'error', 'notError'] as const;
export type ContentTest = (typeof CONTENT_TESTS)[number];

/** Whether the cell is blank or holds an error; spaces alone are blank. */
export interface ContentRule {
  kind: 'content';
  holds: ContentTest;
  style: ConditionalStyle;
}

export const PERIODS = [
  'yesterday',
  'today',
  'tomorrow',
  'last7Days',
  'lastWeek',
  'thisWeek',
  'nextWeek',
  'lastMonth',
  'thisMonth',
  'nextMonth',
] as const;
export type Period = (typeof PERIODS)[number];

/** Whether the cell's date falls in a period around today. A week begins on Sunday. */
export interface PeriodRule {
  kind: 'period';
  period: Period;
  style: ConditionalStyle;
}

/** Whether the cell's value stands in the rule's cells more than once, or only there. */
export interface RepeatRule {
  kind: 'repeat';
  which: 'duplicate' | 'unique';
  style: ConditionalStyle;
}

/** The highest or lowest numbers of the rule's cells: so many of them, or so many percent. */
export interface RankRule {
  kind: 'rank';
  from: 'top' | 'bottom';
  count: number;
  percent?: true;
  style: ConditionalStyle;
}
export const MAX_RANK = 1000;

/** Numbers above or below the average of the rule's cells, or so many standard deviations away from it. */
export interface AverageRule {
  kind: 'average';
  side: 'above' | 'below';
  /** Numbers that are the average count too. */
  equal?: true;
  deviations?: number;
  style: ConditionalStyle;
}
export const MAX_DEVIATIONS = 100;

/** Whether a formula comes to TRUE, or to a number other than 0. */
export interface FormulaRule {
  kind: 'formula';
  formula: string;
  style: ConditionalStyle;
}

export const LIMIT_TYPES = ['min', 'max', 'auto', 'number', 'percent', 'percentile', 'formula'] as const;
export type LimitType = (typeof LIMIT_TYPES)[number];

/**
 * A place on the scale of the rule's numbers: the lowest or highest of them,
 * a number, or so many percent of the way or of the numbers. `auto` is the
 * end of a data bar that takes in 0.
 */
export interface Limit {
  type: LimitType;
  /** What `number`, `percent`, `percentile` and `formula` need. */
  value?: Operand;
}

export interface ScaleStop extends Limit {
  color: string;
}

/** A background between two or three colors, by where each number is. */
export interface ColorScaleRule {
  kind: 'colorScale';
  stops: ScaleStop[];
}

/** A bar in the cell as long as its number. */
export interface DataBarRule {
  kind: 'dataBar';
  min: Limit;
  max: Limit;
  color: string;
  /** The bar fades out towards its end. */
  gradient?: true;
  /** The color of a line around the bar. */
  border?: string;
  /** The bar of a number below 0, where it is not like the others. */
  negativeColor?: string;
  negativeBorder?: string;
  /** Where 0 is: by the lowest and highest number (absent), in the middle, or nowhere, with every bar from one side. */
  axis?: 'middle' | 'none';
  axisColor?: string;
  /** Bars begin on the right. */
  fromRight?: true;
  /** The length of the shortest and the longest bar, in percent of the cell; absent is 0 and 100. */
  shortest?: number;
  longest?: number;
  /** The cell shows the bar alone. */
  barOnly?: true;
}

export interface IconLimit extends Limit {
  /** A number has to be above it, not just as high. */
  above?: true;
}

/** One icon of a set, the one for the lowest numbers being 0. */
export interface IconChoice {
  set: IconSetName;
  index: number;
}

/** An icon beside each number, by how high it is. */
export interface IconSetRule {
  kind: 'iconSet';
  set: IconSetName;
  /** Where each icon but the first begins, from the lowest on. */
  limits: IconLimit[];
  /** The icon for the lowest numbers stands beside the highest. */
  reverse?: true;
  /** The cell shows the icon alone. */
  iconOnly?: true;
  /** Icons picked one by one, null for none, in place of those of the set. */
  icons?: Array<IconChoice | null>;
}

/** A rule that gives the cells it matches a look. */
export type StyledRule =
  CompareRule | TextRule | ContentRule | PeriodRule | RepeatRule | RankRule | AverageRule | FormulaRule;
/** A rule that shows every number of its cells by its size. */
export type ScaleRule = ColorScaleRule | DataBarRule | IconSetRule;
export type ConditionalFormatRule = StyledRule | ScaleRule;

export const isStyled = (rule: ConditionalFormatRule): rule is StyledRule => 'style' in rule;

/** One rule and the cells it is for (inclusive document coordinates). */
export interface CellConditionalFormat extends PrintArea {
  /** The ranges, where there are several; the coordinates beside them are the smallest range around them all. */
  areas?: PrintArea[];
  rule: ConditionalFormatRule;
  /** Rules before this one do not count for the cells it matches. */
  stop?: true;
  /** Rows added below the last one belong to it too, when it reaches that far. */
  toEnd?: true;
}

export const areasOf = (cf: CellConditionalFormat): readonly PrintArea[] => cf.areas ?? [cf];

/** Whether a rule is for the cell at `row`, `col`. */
export const covers = (cf: CellConditionalFormat, row: number, col: number): boolean =>
  row >= cf.top &&
  row <= cf.bottom &&
  col >= cf.left &&
  col <= cf.right &&
  (cf.areas === undefined ||
    cf.areas.some(
      ({ top, left, bottom, right }) => row >= top && row <= bottom && col >= left && col <= right,
    ));

const boxOf = ({ top, left, bottom, right }: PrintArea): PrintArea => ({ top, left, bottom, right });

/** `cf` for the cells of `areas` instead of its own; null when there are none. */
export function placedOn(
  { areas: _, top: _top, left: _left, bottom: _bottom, right: _right, ...rest }: CellConditionalFormat,
  areas: readonly PrintArea[],
): CellConditionalFormat | null {
  if (areas.length === 0) {
    return null;
  }
  const around = {
    top: Math.min(...areas.map(({ top }) => top)),
    left: Math.min(...areas.map(({ left }) => left)),
    bottom: Math.max(...areas.map(({ bottom }) => bottom)),
    right: Math.max(...areas.map(({ right }) => right)),
  };
  return { ...around, ...(areas.length > 1 ? { areas: areas.map(boxOf) } : {}), ...rest };
}

/** True when two ranges cover exactly the same rectangle. */
const rangesEqual = (a: PrintArea, b: PrintArea): boolean =>
  a.top === b.top && a.left === b.left && a.bottom === b.bottom && a.right === b.right;

/** Whether two rules are for the same ranges. */
export function samePlaces(a: CellConditionalFormat, b: CellConditionalFormat): boolean {
  const [own, other] = [areasOf(a), areasOf(b)];
  return own.length === other.length && own.every((area, i) => rangesEqual(area, other[i]));
}

/** Whether a rule is for exactly the cells of `range`. */
export const isOnRange = (cf: CellConditionalFormat, range: PrintArea): boolean =>
  cf.areas === undefined && rangesEqual(cf, range);

/** Whether two values are the same, whatever the order of their keys; `undefined` is an absent key. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keysOf = (value: Record<string, unknown>): string[] =>
    Object.keys(value).filter((key) => value[key] !== undefined);
  const keys = keysOf(x);
  return keys.length === keysOf(y).length && keys.every((key) => sameValue(x[key], y[key]));
}

/** Whether two rule lists are the same, rule for rule. */
export const conditionalFormatListsEqual = (
  a: readonly CellConditionalFormat[],
  b: readonly CellConditionalFormat[],
): boolean => a === b || (a.length === b.length && a.every((cf, i) => sameValue(cf, b[i])));

/** The formulas and values of a rule as `change` gives them back; the rule itself when they stay the same. */
export function mapOperands(
  rule: ConditionalFormatRule,
  change: (operand: Operand) => Operand,
): ConditionalFormatRule {
  let changed = false;
  const map = (operand: Operand): Operand => {
    const now = change(operand);
    changed ||= now !== operand;
    return now;
  };
  const limit = <T extends Limit>(own: T): T =>
    own.value === undefined ? own : { ...own, value: map(own.value) };
  const mapped = ((): ConditionalFormatRule => {
    switch (rule.kind) {
      case 'compare':
        return {
          ...rule,
          value1: map(rule.value1),
          ...(rule.value2 === undefined ? {} : { value2: map(rule.value2) }),
        };
      case 'text':
        return { ...rule, text: map(rule.text) };
      case 'formula':
        return { ...rule, formula: map(rule.formula) };
      case 'colorScale':
        return { ...rule, stops: rule.stops.map(limit) };
      case 'dataBar':
        return { ...rule, min: limit(rule.min), max: limit(rule.max) };
      case 'iconSet':
        return { ...rule, limits: rule.limits.map(limit) };
      default:
        return rule;
    }
  })();
  return changed ? mapped : rule;
}

/** How many icons a set has. */
export const iconCount = (set: IconSetName): number => ICON_SETS[set].length;
