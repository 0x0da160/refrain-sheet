// SPDX-License-Identifier: MIT
/**
 * Conditional formats when rows and columns are inserted, deleted and moved,
 * and when worksheets get another name or go. The ranges of a rule follow its
 * cells, and its formulas what they refer to, as the formula of a cell does.
 * They are written for the first cell of the rule, so when that is another
 * one afterwards they are first written for the new one. Where a deletion
 * takes away what they refer to from there, but not what the other cells of
 * the rule do, one of those stands in for the first.
 */
import {
  adjustFormulaForAxis,
  isFormula,
  moveFormulaAxis,
  movedAxisIndex,
  sheetNameKey,
  shiftFormulaRefs,
} from '../../formula';
import type { PrintArea } from '../../print-layout';
import { moveValidations, shiftValidationsForDelete, shiftValidationsForInsert } from '../data-validation';
import { areasOf, type CellConditionalFormat, mapOperands, placedOn } from './rule';

type Rules = readonly CellConditionalFormat[];
type Axis = 'row' | 'col';

/** Which references a change of the rows or columns of `sheet` moves, in a rule of that worksheet. */
const onSheet = (sheet: string) => ({
  homeSheet: sheet,
  shouldMapCoords: (name: string | null): boolean =>
    name !== null && sheetNameKey(name) === sheetNameKey(sheet),
});

const LOST = '#REF!';

/**
 * `rules` with their ranges as `change` leaves them and their formulas as
 * `rewrite` does; `before` says where a row or column was that is at a place
 * now, and `beside` is the first place after the ones that are gone.
 */
function follow(
  rules: Rules,
  axis: Axis,
  change: (areas: ReadonlyArray<PrintArea & { toEnd?: boolean }>) => PrintArea[],
  before: (place: number) => number,
  rewrite: (formula: string) => string,
  beside?: number,
): CellConditionalFormat[] {
  const moved = (formula: string, by: number): string =>
    by === 0 ? formula : axis === 'row' ? shiftFormulaRefs(formula, by, 0) : shiftFormulaRefs(formula, 0, by);
  return rules.flatMap((cf) => {
    const { toEnd } = cf;
    const after = placedOn(cf, change(areasOf(cf).map((area) => ({ ...area, ...(toEnd ? { toEnd } : {}) }))));
    if (!after) {
      return [];
    }
    const [first, last, was] =
      axis === 'row' ? [after.top, after.bottom, cf.top] : [after.left, after.right, cf.left];
    /** The formula as the cells at `place` have it, written for the first ones again. */
    const from = (formula: string, place: number): string =>
      moved(rewrite(moved(formula, before(place) - was)), first - place);
    const move = (operand: string): string => {
      if (!isFormula(operand)) {
        return operand;
      }
      const own = from(operand, first);
      if (beside === undefined || !own.includes(LOST) || operand.includes(LOST)) {
        return own;
      }
      const others = [beside, last].filter((place) => place > first && place <= last);
      return others.map((place) => from(operand, place)).find((other) => !other.includes(LOST)) ?? own;
    };
    return [{ ...after, rule: mapOperands(cf.rule, move) }];
  });
}

/** The rules of the worksheet `sheet` after `count` rows or columns were inserted at `index`. */
export const formatsAfterInsert = (
  rules: Rules,
  sheet: string,
  axis: Axis,
  index: number,
  count: number,
): CellConditionalFormat[] =>
  follow(
    rules,
    axis,
    (areas) => shiftValidationsForInsert(areas, axis, index, count),
    (place) => (place >= index + count ? place - count : place),
    (formula) => adjustFormulaForAxis(formula, axis, 'insert', index, count, onSheet(sheet)),
  );

/** The rules after a deletion: a range shrinks, and a rule with none left is gone. */
export const formatsAfterDelete = (
  rules: Rules,
  sheet: string,
  axis: Axis,
  index: number,
  count: number,
): CellConditionalFormat[] =>
  follow(
    rules,
    axis,
    (areas) => shiftValidationsForDelete(areas, axis, index, count),
    (place) => (place >= index ? place + count : place),
    (formula) => adjustFormulaForAxis(formula, axis, 'delete', index, count, onSheet(sheet)),
    index,
  );

/** The rules after `count` rows or columns moved from `from` to the boundary `to`. */
export function formatsAfterMove(
  rules: Rules,
  sheet: string,
  axis: Axis,
  from: number,
  count: number,
  to: number,
): CellConditionalFormat[] {
  // Moving back from where they are now: the way to say where a place was.
  const [now, back] = to > from ? [to - count, from] : [to, from + count];
  return follow(
    rules,
    axis,
    (areas) => moveValidations(areas, axis, from, count, to),
    (place) => movedAxisIndex(place, now, count, back),
    (formula) => moveFormulaAxis(formula, axis, from, count, to, onSheet(sheet)),
  );
}

/** The rules with every formula as `rewrite` gives it back; `rules` itself when all of them stay the same. */
export function withFormulas(rules: Rules, rewrite: (formula: string) => string): Rules {
  let changed = false;
  const now = rules.map((cf) => {
    const rule = mapOperands(cf.rule, (operand) => (isFormula(operand) ? rewrite(operand) : operand));
    changed ||= rule !== cf.rule;
    return rule === cf.rule ? cf : { ...cf, rule };
  });
  return changed ? now : rules;
}
