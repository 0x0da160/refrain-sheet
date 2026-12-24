// SPDX-License-Identifier: MIT
/**
 * A worksheet's `filter` object in a `.rsf` file: writing a `SheetFilter`
 * and reading one back, validated against the worksheet
 * (knowledge/formats/rsf/json-document.md, "Filter"). Called by
 * `codec.ts`. A filter without the newer condition kinds or `fold` is
 * written exactly as releases before them wrote it.
 */
import { validateFilter, type FilterCondition, type SheetFilter } from '../workbook/filter';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** The `filter` object written for `filter`. */
export function filterToJson(filter: SheetFilter): Json {
  return {
    top: filter.top,
    left: filter.left,
    bottom: filter.bottom,
    right: filter.right,
    headerRow: filter.headerRow,
    columns: filter.columns.map((column) => ({
      col: column.col,
      join: column.join,
      // Written only when set: a reader that predates it compares exactly.
      ...(column.fold === true ? { fold: true } : {}),
      conditions: column.conditions.map(conditionToJson),
      values: column.values,
    })),
  };
}

/**
 * One filter condition. Text and number conditions are written as they
 * always were; a date or rank condition writes only the operands its
 * operator uses, so the same criteria always serialize the same way.
 */
function conditionToJson(cond: FilterCondition): Json {
  switch (cond.kind) {
    case 'text':
      return { kind: 'text', op: cond.op, value: cond.value };
    case 'number':
      return {
        kind: 'number',
        op: cond.op,
        value: cond.value,
        ...(cond.value2 !== undefined ? { value2: cond.value2 } : {}),
      };
    case 'date': {
      const fixed = cond.op === 'dateEquals' || cond.op === 'dateBefore' || cond.op === 'dateAfter';
      const between = cond.op === 'dateBetween';
      return {
        kind: 'date',
        op: cond.op,
        ...((fixed || between) && cond.value !== undefined ? { value: cond.value } : {}),
        ...(between && cond.value2 !== undefined ? { value2: cond.value2 } : {}),
        ...(cond.op === 'lastDays' && cond.days !== undefined ? { days: cond.days } : {}),
      };
    }
    case 'rank': {
      const counted = cond.op === 'top' || cond.op === 'bottom';
      return {
        kind: 'rank',
        op: cond.op,
        ...(counted && cond.count !== undefined ? { count: cond.count } : {}),
        ...(counted && cond.percent === true ? { percent: true } : {}),
      };
    }
  }
}

/**
 * The filter a stored `filter` object describes, fully validated against a
 * worksheet of `rows` × `cols`, or null when it is not one this release can
 * apply exactly (the reader then drops it and warns).
 */
export function filterFromJson(value: unknown, rows: number, cols: number): SheetFilter | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  try {
    return validateFilter(value as SheetFilter, rows, cols);
  } catch {
    return null;
  }
}
