// SPDX-License-Identifier: MIT
/**
 * The groups that `GROUPBY` and `PIVOTBY` put rows of data into, by the values
 * of one or more fields, and the lines they become in the result: a line for
 * each group, one for each subtotal and one for the total.
 */
import { compareValues, equalityKey, type FormulaValue } from '../value';

/** Rows of data that have the same values in the first `level` fields; all of them at level 0. */
export interface Group {
  readonly level: number;
  /** The values of these fields, as the first of the rows has them. */
  readonly keys: readonly FormulaValue[];
  /** The rows, by their place in the data, from the top. */
  readonly rows: number[];
  readonly parent: Group | null;
  readonly children: Group[];
}

/** How groups are put in order: by fields (numbered from 0), or by what a value of each group comes to. */
export type GroupOrder =
  | { readonly by: 'fields'; readonly fields: ReadonlyArray<{ field: number; order: 1 | -1 }> }
  | { readonly by: 'value'; readonly order: 1 | -1; readonly valueOf: (group: Group) => FormulaValue };

interface Totals {
  /** How many levels have a line of their own: 1 is the total of all, 2 also that of each value of the first field, … */
  readonly depth: number;
  /** Whether a total stands before what it adds up. */
  readonly isFirst: boolean;
}

/** One row, or one column, of the result. */
export interface GroupLine {
  readonly group: Group;
  readonly isTotal: boolean;
}

/** What stands for a value in a key: equal ones, in any case of letters, have the same. */
const partOf = (value: FormulaValue): string | null =>
  value.type === 'empty' ? null : value.type === 'error' ? value.code : equalityKey(value);

/**
 * `rows` in groups by `fields`, each a column of the data. With `isFlat` a
 * group has no groups inside: there is one for each combination of values.
 */
export function groupRows(
  rows: number[],
  fields: ReadonlyArray<readonly FormulaValue[]>,
  isFlat: boolean,
): Group {
  const all: Group = { level: 0, keys: [], rows, parent: null, children: [] };
  let parents = [all];
  const steps = isFlat && fields.length > 0 ? [fields] : fields.map((field) => [field]);
  for (const step of steps) {
    parents = parents.flatMap((parent) => {
      const byKey = new Map<string, Group>();
      for (const row of parent.rows) {
        const key = JSON.stringify(step.map((field) => partOf(field[row])));
        let group = byKey.get(key);
        if (!group) {
          const keys = [...parent.keys, ...step.map((field) => field[row])];
          group = { level: keys.length, keys, rows: [], parent, children: [] };
          byKey.set(key, group);
          parent.children.push(group);
        }
        group.rows.push(row);
      }
      return parent.children;
    });
  }
  return all;
}

/** Put the groups inside `group`, on every level, in `order`. Where that leaves two equal, their fields decide. */
export function sortGroups(group: Group, order: GroupOrder): void {
  const values = new Map(order.by === 'value' ? group.children.map((g) => [g, order.valueOf(g)]) : []);
  const inOrder = (a: FormulaValue, b: FormulaValue, way: number): number => {
    const compared = compareValues(a, b);
    // Empty cells come last in either order.
    return a.type === 'empty' || b.type === 'empty' ? compared : compared * way;
  };
  group.children.sort((a, b) => {
    if (order.by === 'value') {
      const compared = inOrder(values.get(a)!, values.get(b)!, order.order);
      if (compared !== 0) {
        return compared;
      }
    }
    const chosen = order.by === 'fields' ? order.fields : [];
    for (const { field, order: way } of [...chosen, ...a.keys.map((_, i) => ({ field: i, order: 1 }))]) {
      const compared = field < a.level ? inOrder(a.keys[field], b.keys[field], way) : 0;
      if (compared !== 0) {
        return compared;
      }
    }
    return 0;
  });
  group.children.forEach((child) => sortGroups(child, order));
}

/** The lines of `group` and what is in it, in the order they are shown. */
export function linesOf(group: Group, totals: Totals): GroupLine[] {
  if (group.children.length === 0) {
    return [{ group, isTotal: false }];
  }
  const inside = group.children.flatMap((child) => linesOf(child, totals));
  const total = group.level < totals.depth ? [{ group, isTotal: true }] : [];
  return totals.isFirst ? [...total, ...inside] : [...inside, ...total];
}
