// SPDX-License-Identifier: MIT
/**
 * Rules for ranges of a worksheet (`./area.ts`) when rows and columns are
 * inserted, deleted and moved, and when worksheets get another name or go.
 * The ranges of a rule follow its cells, and its formulas what they refer to,
 * as the formula of a cell does.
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
import {
  areasAfterDelete,
  areasAfterInsert,
  areasAfterMove,
  areasOf,
  isOnRange,
  outside,
  placedOn,
  type RangedRule,
} from './area';
import type { Operand } from './operand';

type Axis = 'row' | 'col';

/** Which references a change of the rows or columns of `sheet` moves, in a rule of that worksheet. */
const onSheet = (sheet: string) => ({
  homeSheet: sheet,
  shouldMapCoords: (name: string | null): boolean =>
    name !== null && sheetNameKey(name) === sheetNameKey(sheet),
});

const LOST = '#REF!';

/** The change of the rows or columns of a worksheet, and what it does to places on it. */
interface Change {
  axis: Axis;
  areas(areas: ReadonlyArray<PrintArea & { toEnd?: true }>): PrintArea[];
  /** Where a row or column was that is at `place` now. */
  before(place: number): number;
  formula(formula: string): string;
  /** The first place after the ones that are gone. */
  beside?: number;
}

/**
 * Has the rules of one kind follow a worksheet. `mapOperands` gives a rule
 * back with its formulas and values as `change` has them, or the rule itself
 * when they stay the same.
 */
export class RulePlaces<T extends RangedRule> {
  constructor(private readonly mapOperands: (own: T, change: (operand: Operand) => Operand) => T) {}

  /** The rules of the worksheet `sheet` after `count` rows or columns were inserted at `index`. */
  afterInsert(rules: readonly T[], sheet: string, axis: Axis, index: number, count: number): T[] {
    return this.follow(rules, {
      axis,
      areas: (areas) => areasAfterInsert(areas, axis, index, count),
      before: (place) => (place >= index + count ? place - count : place),
      formula: (formula) => adjustFormulaForAxis(formula, axis, 'insert', index, count, onSheet(sheet)),
    });
  }

  /** The rules after a deletion: a range shrinks, and a rule with none left is gone. */
  afterDelete(rules: readonly T[], sheet: string, axis: Axis, index: number, count: number): T[] {
    return this.follow(rules, {
      axis,
      areas: (areas) => areasAfterDelete(areas, axis, index, count),
      before: (place) => (place >= index ? place + count : place),
      formula: (formula) => adjustFormulaForAxis(formula, axis, 'delete', index, count, onSheet(sheet)),
      beside: index,
    });
  }

  /** The rules after `count` rows or columns moved from `from` to the boundary `to`. */
  afterMove(rules: readonly T[], sheet: string, axis: Axis, from: number, count: number, to: number): T[] {
    // Moving back from where they are now: the way to say where a place was.
    const [now, back] = to > from ? [to - count, from] : [to, from + count];
    return this.follow(rules, {
      axis,
      areas: (areas) => areasAfterMove(areas, axis, from, count, to),
      before: (place) => movedAxisIndex(place, now, count, back),
      formula: (formula) => moveFormulaAxis(formula, axis, from, count, to, onSheet(sheet)),
    });
  }

  /** The rules with every formula as `rewrite` gives it back; `rules` itself when all of them stay the same. */
  withFormulas(rules: readonly T[], rewrite: (formula: string) => string): readonly T[] {
    let changed = false;
    const now = rules.map((own) => {
      const next = this.mapOperands(own, (operand) => (isFormula(operand) ? rewrite(operand) : operand));
      changed ||= next !== own;
      return next;
    });
    return changed ? now : rules;
  }

  /** `own` for the cells of `areas` instead of its own, each with the formulas it had; null when there are none. */
  onAreas(own: T, areas: readonly PrintArea[]): T | null {
    const placed = placedOn(own, areas);
    const [down, right] = placed ? [placed.top - own.top, placed.left - own.left] : [0, 0];
    return down === 0 && right === 0
      ? placed
      : this.mapOperands(placed!, (operand) =>
          isFormula(operand) ? shiftFormulaRefs(operand, down, right) : operand,
        );
  }

  /** `own` without the cells of `range`; null when it is for no others. */
  without(own: T, range: PrintArea): T | null {
    const areas = areasOf(own);
    const left = outside(areas, range);
    if (left.length === areas.length && left.every((area, i) => isOnRange(area, areas[i]))) {
      return own;
    }
    const placed = this.onAreas(own, left);
    if (!placed?.toEnd || placed.bottom === own.bottom) {
      return placed;
    }
    const rest = { ...placed };
    delete rest.toEnd;
    return rest;
  }

  private follow(rules: readonly T[], { axis, areas, before, formula, beside }: Change): T[] {
    const moved = (own: string, by: number): string =>
      by === 0 ? own : axis === 'row' ? shiftFormulaRefs(own, by, 0) : shiftFormulaRefs(own, 0, by);
    return rules.flatMap((own) => {
      const reaches = ({ bottom }: PrintArea): boolean => own.toEnd === true && bottom === own.bottom;
      const now = areas(areasOf(own).map((area) => ({ ...area, ...(reaches(area) ? { toEnd: true } : {}) })));
      const after = placedOn(own, now);
      if (!after) {
        return [];
      }
      const [first, last, was] =
        axis === 'row' ? [after.top, after.bottom, own.top] : [after.left, after.right, own.left];
      /** The formula as the cells at `place` have it, written for the first ones again. */
      const from = (operand: string, place: number): string =>
        moved(formula(moved(operand, before(place) - was)), first - place);
      const move = (operand: string): string => {
        if (!isFormula(operand)) {
          return operand;
        }
        const next = from(operand, first);
        if (beside === undefined || !next.includes(LOST) || operand.includes(LOST)) {
          return next;
        }
        const others = [beside, last].filter((place) => place > first && place <= last);
        return others.map((place) => from(operand, place)).find((other) => !other.includes(LOST)) ?? next;
      };
      return [this.mapOperands(after, move)];
    });
  }
}
