// SPDX-License-Identifier: MIT
/**
 * A worksheet's `rowGroups` and `columnGroups`: the groups of rows and
 * columns that can be folded away (`../workbook/line-groups.ts`). The lines of
 * the folded ones are in `hiddenRows` and `hiddenColumns` too, so a version
 * that does not know groups shows the same rows and columns.
 */
import { spanFromText, spanToText } from '../workbook/hidden-lines';
import { groupList, type LineGroups, MAX_GROUP_LEVEL, NO_GROUPS, tidyGroups } from '../workbook/line-groups';

type Axis = 'row' | 'col';
type Fail = (reason?: 'too-large') => never;

/** As many groups as a worksheet can have, by far. */
const MAX_GROUPS = 1_000_000;

/** Which lines a group has, and on which side of them its button is when it is not on the usual one. */
const NAMES = {
  row: { lines: 'rows', before: 'above' },
  col: { lines: 'columns', before: 'left' },
} as const;

/**
 * `{"groups": [{"rows": "2:9", "level": 1, "folded": true}], "buttons": "above"}`,
 * for columns `"columns": "C:E"` and `"left"`; without `folded` and `buttons`
 * where they say nothing, and undefined for no groups at all.
 */
export function groupsToJson(
  groups: LineGroups,
  axis: Axis,
): { [key: string]: string | Array<{ [key: string]: string | number | boolean }> } | undefined {
  if (groups.levels.length === 0 && !groups.buttonBefore) {
    return undefined;
  }
  const { lines, before } = NAMES[axis];
  return {
    groups: groupList(groups).map((group) => ({
      [lines]: spanToText(group, axis),
      level: group.level,
      ...(group.folded ? { folded: true } : {}),
    })),
    ...(groups.buttonBefore ? { buttons: before } : {}),
  };
}

const isRecord = (value: unknown): value is { [key: string]: unknown } =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads {@link groupsToJson} for a worksheet with `size` lines: groups are cut to it, and to the ones they are in. */
export function groupsFromJson(value: unknown, axis: Axis, size: number, fail: Fail): LineGroups {
  if (!isRecord(value) || !Array.isArray(value.groups)) {
    return fail();
  }
  const { lines, before } = NAMES[axis];
  if (value.buttons !== undefined && value.buttons !== before) {
    return fail();
  }
  if (value.groups.length > MAX_GROUPS) {
    return fail('too-large');
  }
  const levels = Array.from({ length: MAX_GROUP_LEVEL }, () => ({
    lines: [] as { from: number; to: number }[],
    folded: [] as { from: number; to: number }[],
  }));
  for (const group of value.groups as unknown[]) {
    if (!isRecord(group)) {
      return fail();
    }
    const span = spanFromText(group[lines], axis);
    const level = typeof group.level === 'number' ? levels[group.level - 1] : undefined;
    if (!span || !level || (group.folded !== undefined && typeof group.folded !== 'boolean')) {
      return fail();
    }
    level.lines.push(span);
    if (group.folded) {
      level.folded.push(span);
    }
  }
  const groups = tidyGroups({ levels, buttonBefore: value.buttons === before }, size);
  return groups.levels.length === 0 && !groups.buttonBefore ? NO_GROUPS : groups;
}
