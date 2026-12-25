// SPDX-License-Identifier: MIT
/**
 * The cells a rule is for: conditional formats and data validation are rules
 * for one or more ranges of a worksheet, which follow rows and columns that
 * are inserted, deleted and moved (`./places.ts` has their formulas follow,
 * too).
 */
import type { PrintArea } from '../../print-layout';

/** Most ranges one rule can be for, which is more than one from a file has: some are parted afterwards. */
export const MAX_RULE_AREAS = 2000;

/** A rule and the cells it is for (inclusive document coordinates). */
export interface RangedRule extends PrintArea {
  /** The ranges, where there are several; the coordinates beside them are the smallest range around them all. */
  areas?: PrintArea[];
  /** Rows added below the last one belong to it too, when it reaches that far. */
  toEnd?: true;
}

export const areasOf = (own: RangedRule): readonly PrintArea[] => own.areas ?? [own];

const contains = ({ top, left, bottom, right }: PrintArea, row: number, col: number): boolean =>
  row >= top && row <= bottom && col >= left && col <= right;

/** Whether a rule is for the cell at `row`, `col`. */
export const covers = (own: RangedRule, row: number, col: number): boolean =>
  contains(own, row, col) && (own.areas === undefined || own.areas.some((area) => contains(area, row, col)));

/** Whether a rule is for one or more of the ranges a worksheet of `rowCount` × `columnCount` can have. */
export function hasValidAreas(own: RangedRule, rowCount: number, columnCount: number): boolean {
  const areas = areasOf(own);
  const isInside = ({ top, left, bottom, right }: PrintArea): boolean =>
    [top, left, bottom, right].every((n) => Number.isInteger(n) && n >= 0) &&
    top <= bottom &&
    left <= right &&
    bottom < rowCount &&
    right < columnCount;
  return areas.length > 0 && areas.length <= MAX_RULE_AREAS && areas.every(isInside) && isInside(own);
}

const boxOf = ({ top, left, bottom, right }: PrintArea): PrintArea => ({ top, left, bottom, right });

/** `own` for the cells of `areas` instead of its own; null when there are none. Its formulas stay as they are. */
export function placedOn<T extends RangedRule>(own: T, areas: readonly PrintArea[]): T | null {
  if (areas.length === 0) {
    return null;
  }
  const around = {
    top: Math.min(...areas.map(({ top }) => top)),
    left: Math.min(...areas.map(({ left }) => left)),
    bottom: Math.max(...areas.map(({ bottom }) => bottom)),
    right: Math.max(...areas.map(({ right }) => right)),
  };
  const placed = { ...own, ...around, areas: areas.map(boxOf) };
  if (areas.length === 1) {
    delete (placed as RangedRule).areas;
  }
  return placed;
}

/** True when two ranges cover exactly the same rectangle. */
const rangesEqual = (a: PrintArea, b: PrintArea): boolean =>
  a.top === b.top && a.left === b.left && a.bottom === b.bottom && a.right === b.right;

/** Whether two rules are for the same ranges. */
export function samePlaces(a: RangedRule, b: RangedRule): boolean {
  const [own, other] = [areasOf(a), areasOf(b)];
  return own.length === other.length && own.every((area, i) => rangesEqual(area, other[i]));
}

/** Whether a rule is for exactly the cells of `range`. */
export const isOnRange = (own: RangedRule, range: PrintArea): boolean =>
  own.areas === undefined && rangesEqual(own, range);

/** The parts of `area` outside `hole`, at most four. */
function without(area: PrintArea, hole: PrintArea): PrintArea[] {
  const top = Math.max(area.top, hole.top);
  const bottom = Math.min(area.bottom, hole.bottom);
  if (top > bottom || hole.left > area.right || hole.right < area.left) {
    return [area];
  }
  return [
    { ...boxOf(area), bottom: top - 1 },
    { ...boxOf(area), top: bottom + 1 },
    { top, bottom, left: area.left, right: hole.left - 1 },
    { top, bottom, left: hole.right + 1, right: area.right },
  ].filter((part) => part.top <= part.bottom && part.left <= part.right);
}

/** The parts of `areas` outside `hole`. */
export const outside = (areas: readonly PrintArea[], hole: PrintArea): PrintArea[] =>
  areas.flatMap((area) => without(area, hole));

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
export const sameRules = <T extends RangedRule>(a: readonly T[], b: readonly T[]): boolean =>
  a === b || (a.length === b.length && a.every((own, i) => sameValue(own, b[i])));

type Axis = 'row' | 'col';
/** One range of a rule; `toEnd` as in {@link RangedRule}. */
type RuleArea = PrintArea & { toEnd?: true };

/** Where the ranges of a rule are after `count` rows or columns were inserted at `index` on `axis`. */
export function areasAfterInsert(
  areas: readonly RuleArea[],
  axis: Axis,
  index: number,
  count: number,
): RuleArea[] {
  return areas.map((v) => {
    const [start, end] = axis === 'row' ? [v.top, v.bottom] : [v.left, v.right];
    // At or before the start moves the whole range; inside it grows the
    // range, and so does adding rows at the end of a column rule.
    const from = start >= index ? start + count : start;
    const grows = end >= index || (axis === 'row' && v.toEnd === true && index === end + 1);
    const to = grows ? end + count : end;
    return withSpan(v, axis, from, to);
  });
}

/**
 * The ranges after `count` rows or columns starting at `index` were deleted
 * on `axis`. A range shrinks by the deleted part; one left with no cells is
 * dropped.
 */
export function areasAfterDelete(
  areas: readonly RuleArea[],
  axis: Axis,
  index: number,
  count: number,
): RuleArea[] {
  const out: RuleArea[] = [];
  const last = index + count; // one past the deleted span
  for (const v of areas) {
    const [start, end] = axis === 'row' ? [v.top, v.bottom] : [v.left, v.right];
    const from = start < index ? start : start < last ? index : start - count;
    const to = end < index ? end : end < last ? index - 1 : end - count;
    if (from <= to) {
      out.push(withSpan(v, axis, from, to));
    }
  }
  return out;
}

/**
 * The ranges after moving `count` rows or columns from `from` to the
 * boundary `to` (a reorder: the moved span is deleted, then inserted where
 * `to` lands once it is gone). A range wholly inside the span moves with it;
 * any other follows the delete and the insert.
 */
export function areasAfterMove(
  areas: readonly RuleArea[],
  axis: Axis,
  from: number,
  count: number,
  to: number,
): RuleArea[] {
  const dest = to > from ? to - count : to;
  const out: RuleArea[] = [];
  for (const v of areas) {
    const [start, end] = axis === 'row' ? [v.top, v.bottom] : [v.left, v.right];
    if (start >= from && end < from + count) {
      out.push(withSpan(v, axis, start - from + dest, end - from + dest));
    } else {
      const kept = areasAfterDelete([v], axis, from, count);
      out.push(...areasAfterInsert(kept, axis, dest, count));
    }
  }
  return out;
}

function withSpan(v: RuleArea, axis: Axis, from: number, to: number): RuleArea {
  return axis === 'row' ? { ...v, top: from, bottom: to } : { ...v, left: from, right: to };
}
