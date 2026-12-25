// SPDX-License-Identifier: MIT
/**
 * Conditional formatting: rules that change how a cell is *shown* by the
 * value it computes to, never the value itself, a formula's result, the order
 * of a sort or a filter, or a CSV export.
 *
 * A worksheet's rules (`Worksheet.conditionalFormats`) are saved with the
 * file, change only through undoable history entries, and follow rows and
 * columns that are inserted, deleted and moved ({@link formatPlaces}). They stand in
 * the order they were applied. The last one counts first: each part of a
 * cell's look (its fill, the color of its text, one of its borders) comes
 * from the last rule that matches the cell and sets it, and a rule that
 * {@link CellConditionalFormat.stop}s keeps the ones before it from counting
 * for the cells it matches.
 *
 * Everything here is pure and DOM-free. Which cells a rule matches is worked
 * out in `./engine.ts`.
 */
import type { BorderSide, CellStyle } from '../cell/style';
import type { RangedRule } from '../rules/area';
import type { Comparison, Operand } from '../rules/operand';
import { RulePlaces } from '../rules/places';
import { ICON_SETS, type IconSetName } from './icons';

/** Most rules a worksheet can have. */
export const MAX_CONDITIONAL_FORMAT_RULES = 1000;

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
export interface CellConditionalFormat extends RangedRule {
  rule: ConditionalFormatRule;
  /** Rules before this one do not count for the cells it matches. */
  stop?: true;
}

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

/** Has conditional formats follow the rows, columns and names of the workbook. */
export const formatPlaces = new RulePlaces<CellConditionalFormat>((cf, change) => {
  const rule = mapOperands(cf.rule, change);
  return rule === cf.rule ? cf : { ...cf, rule };
});

/** How many icons a set has. */
export const iconCount = (set: IconSetName): number => ICON_SETS[set].length;
