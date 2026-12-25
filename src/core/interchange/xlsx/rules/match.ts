// SPDX-License-Identifier: MIT
/** Which rules of the app are which of the file, for changes to an `.xlsx` file (`./read.ts`). */
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, isPartOnSheet } from '../area';

/** Text that does not depend on the order of the fields of `value` or the case of its colors. */
export const textOf = (value: unknown): string =>
  JSON.stringify(value, (_, own: unknown) =>
    own !== null && typeof own === 'object' && !Array.isArray(own)
      ? Object.fromEntries(Object.entries(own).sort(([a], [b]) => (a < b ? -1 : 1)))
      : typeof own === 'string' && own.startsWith('#')
        ? own.toLowerCase()
        : own,
  );

/** For each of `now` the place of the same rule in `before`, or -1 for a new one. */
export function sameAs(before: readonly object[], now: readonly object[]): readonly number[] {
  const places = new Map<string, number[]>();
  before.forEach((own, i) => {
    const key = textOf(own);
    const known = places.get(key);
    if (known) known.push(i);
    else places.set(key, [i]);
  });
  return now.map((own) => places.get(textOf(own))?.shift() ?? -1);
}

/** Whether the ranges `own` are what a worksheet of `rowCount` × `columnCount` has of those of the file, some of which it may not have. */
export function areSameCells(
  own: readonly Area[],
  inFile: readonly Area[],
  { rowCount, columnCount }: Worksheet,
): boolean {
  let at = 0;
  for (const area of inFile) {
    if (at < own.length && isPartOnSheet(own[at], area, rowCount, columnCount)) {
      at += 1;
    }
  }
  return at === own.length;
}
