// SPDX-License-Identifier: MIT
/**
 * Data validation: rules for which values the cells of a range take — one of
 * a list (the dropdown of a spreadsheet), a number, a date, a time or a text
 * length within limits, or whatever a formula allows — and a message that
 * shows while one of the cells is selected.
 *
 * A worksheet's rules (`Worksheet.validations`) are saved with the file,
 * change only through undoable history entries, and follow rows and columns
 * that are inserted, deleted and moved ({@link validationPlaces}). They stand
 * in the order they were applied, and where the ranges of several take in a
 * cell, the last one alone counts there, like later paint on top of earlier
 * paint.
 *
 * Everything here is pure and DOM-free. Whether a cell breaks its rule is
 * worked out in `./engine.ts`.
 */
import { covers, isOnRange, type RangedRule, sameValue } from '../rules/area';
import type { Comparison, Operand } from '../rules/operand';
import { RulePlaces } from '../rules/places';
import type { PrintArea } from '../../print-layout';

/** Most rules a worksheet can have. */
export const MAX_VALIDATION_RULES = 1000;
/** Most values written out in one list. */
export const MAX_VALIDATION_LIST_VALUES = 500;
/** Longest value of a list. */
export const MAX_VALIDATION_VALUE_LENGTH = 2000;
/** Longest title and text of a message, as in the files of other spreadsheets. */
export const MAX_MESSAGE_TITLE = 32;
export const MAX_MESSAGE_TEXT = 255;

/** Any value; for a rule that only shows a message. */
interface AnyRule {
  kind: 'any';
}

/** One of the values written out here, in upper and lower case as they are. */
interface ListRule {
  kind: 'list';
  values: string[];
}

/** One of the values that the cells hold which a formula names (`=Lists!$A$2:$A$9`, `=INDIRECT($B2)`). */
interface SourceRule {
  kind: 'source';
  formula: string;
}

export const MEASURED_KINDS = ['number', 'integer', 'date', 'time', 'textLength'] as const;
export type MeasuredKind = (typeof MEASURED_KINDS)[number];

/** A number, a whole one, a date, a time, or a number of characters; without an operator every one is allowed. */
export interface MeasuredRule {
  kind: MeasuredKind;
  operator?: Comparison;
  value1?: Operand;
  value2?: Operand;
}

/** Whatever a formula comes to TRUE for, or to a number other than 0. */
interface FormulaRule {
  kind: 'formula';
  formula: string;
}

export type ValidationRule = AnyRule | ListRule | SourceRule | MeasuredRule | FormulaRule;

export const isMeasured = (rule: ValidationRule): rule is MeasuredRule =>
  (MEASURED_KINDS as readonly string[]).includes(rule.kind);

/** Whether a rule offers values to pick from. */
export const hasChoices = ({ kind }: ValidationRule): boolean => kind === 'list' || kind === 'source';

export interface Message {
  title?: string;
  text?: string;
}

export const REACTIONS = ['warning', 'information', 'none'] as const;
/** What happens to a value that breaks its rule, when it is not refused: it stays, with a message or without one. */
export type Reaction = (typeof REACTIONS)[number];

/** One rule and the cells it is for (inclusive document coordinates). */
export interface CellValidation extends RangedRule {
  rule: ValidationRule;
  /** A blank cell breaks the rule, and a limit in a blank cell is 0; otherwise either allows everything. */
  required?: true;
  /** Absent when a value that breaks the rule is refused. */
  reaction?: Reaction;
  /** What is said of such a value, in place of the app's own words. */
  error?: Message;
  /** What shows while one of the cells is selected. */
  prompt?: Message;
  /** The cells have no button for the values of a list. */
  hidesList?: true;
}

/** What a rule says, without the cells it is for. */
export type ValidationSettings = Omit<CellValidation, keyof RangedRule>;

/** `own` without its cells. */
export function settingsOf(own: CellValidation): ValidationSettings {
  const { rule, required, reaction, error, prompt, hidesList } = own;
  const all = { rule, required, reaction, error, prompt, hidesList };
  return Object.fromEntries(
    Object.entries(all).filter(([, value]) => value !== undefined),
  ) as unknown as ValidationSettings;
}

/** Why a value breaks its rule. */
export type ValidationProblem =
  | 'required'
  | 'notInList'
  | 'notNumber'
  | 'notInteger'
  | 'tooSmall'
  | 'tooLarge'
  | 'tooShort'
  | 'tooLong'
  | 'notDate'
  | 'notTime'
  | 'tooEarly'
  | 'tooLate'
  | 'notAllowed';

/** The rule that counts for a cell, or null when none does. */
export function findValidation(
  rules: readonly CellValidation[],
  row: number,
  col: number,
): CellValidation | null {
  for (let i = rules.length - 1; i >= 0; i--) {
    if (covers(rules[i], row, col)) {
      return rules[i];
    }
  }
  return null;
}

/** The column rule (`toEnd`) for exactly the columns `left`–`right`, or null. */
export const findColumnValidation = (
  rules: readonly CellValidation[],
  left: number,
  right: number,
): CellValidation | null =>
  rules.find((own) => own.toEnd && !own.areas && own.left === left && own.right === right) ?? null;

/** Whether applying `next` replaces `own`: the same range, or a column rule on the same columns. */
export const replacesValidation = (next: CellValidation, own: CellValidation): boolean =>
  next.toEnd && !next.areas
    ? findColumnValidation([own], next.left, next.right) !== null
    : !own.toEnd && sameValue(next.areas, own.areas) && isOnRange({ ...own, areas: undefined }, next);

/** The formulas and values of a rule as `change` gives them back; the rule itself when they stay the same. */
function mapOperands(rule: ValidationRule, change: (operand: Operand) => Operand): ValidationRule {
  if (rule.kind === 'source' || rule.kind === 'formula') {
    const formula = change(rule.formula);
    return formula === rule.formula ? rule : { ...rule, formula };
  }
  if (!isMeasured(rule) || rule.value1 === undefined) {
    return rule;
  }
  const value1 = change(rule.value1);
  const value2 = rule.value2 === undefined ? undefined : change(rule.value2);
  return value1 === rule.value1 && value2 === rule.value2
    ? rule
    : { ...rule, value1, ...(value2 === undefined ? {} : { value2 }) };
}

/** Has validation rules follow the rows, columns and names of the workbook. */
export const validationPlaces = new RulePlaces<CellValidation>((own, change) => {
  const rule = mapOperands(own.rule, change);
  return rule === own.rule ? own : { ...own, rule };
});

/** The rules with none for the cells of `range` left. */
export const validationsOutside = (rules: readonly CellValidation[], range: PrintArea): CellValidation[] =>
  rules.flatMap((own) => validationPlaces.without(own, range) ?? []);
