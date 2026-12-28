// SPDX-License-Identifier: MIT
/**
 * The groups of rows and columns of the worksheet a tab shows, as the rest of
 * the app meets them: on which line the button of each one is, and the undo
 * steps that make, fold, open and undo groups. The groups themselves are
 * `src/core/workbook/line-groups.ts`.
 */
import { type HiddenSpan, type HiddenSpans, spanAt, tidySpans } from '../../core/workbook/hidden-lines';
import type { Operation } from '../../core/workbook/history';
import {
  type Folding,
  groupList,
  groupsWith,
  isDeepest,
  type LineGroup,
  type LineGroups,
  NO_GROUPS,
  regrouped,
  withFolded,
} from '../../core/workbook/line-groups';
import { hiddenSpansOf, hidesAll, type LineAxis, sheetWithLines } from './hidden-lines';
import type { AppState } from './index';
import type { Tab } from './types';

/** The groups as the worksheet has them, whatever was hidden or shown since. */
const keptGroups = (tab: Pick<Tab, 'doc'>, axis: LineAxis): LineGroups =>
  sheetWithLines(tab)?.[axis === 'row' ? 'rowGroups' : 'colGroups'] ?? NO_GROUPS;

/** The groups of the rows, or of the columns, of the worksheet a tab shows, as it shows them. */
export const groupsOf = (tab: Pick<Tab, 'doc'>, axis: LineAxis): LineGroups =>
  groupsWith(keptGroups(tab, axis), hiddenSpansOf(tab, axis));

const foldingOf = (tab: Tab, axis: LineAxis): Folding => ({
  groups: groupsOf(tab, axis),
  hidden: hiddenSpansOf(tab, axis),
});

/** Where the buttons of groups are: the ones on each line that is shown, the outermost first. */
export type GroupButtons = ReadonlyMap<number, readonly LineGroup[]>;

const NO_BUTTONS: GroupButtons = new Map();

const known = new WeakMap<
  LineGroups,
  { filtered: ReadonlySet<number> | null; count: number; at: GroupButtons }
>();

/**
 * The button of a group is on the line next to it, or on the next one that is
 * shown, so that it is in the same place whether the group is folded or not. A
 * group at the edge of the sheet has it on the line that is left. Groups inside
 * a folded one have none, and neither have those a filter hides. The same
 * groups answer with the same buttons.
 */
export function groupButtons(state: Pick<AppState, 'hiddenRows'>, tab: Tab, axis: LineAxis): GroupButtons {
  const groups = groupsOf(tab, axis);
  if (groups.levels.length === 0) {
    return NO_BUTTONS;
  }
  const filtered = axis === 'row' ? state.hiddenRows(tab) : null;
  const count = axis === 'row' ? tab.doc.rowCount : tab.doc.columnCount;
  const before = known.get(groups);
  if (before?.filtered === filtered && before.count === count) {
    return before.at;
  }
  const at = buttonsAt(groups, hiddenSpansOf(tab, axis), filtered, count);
  known.set(groups, { filtered, count, at });
  return at;
}

function buttonsAt(
  groups: LineGroups,
  hidden: HiddenSpans,
  filtered: ReadonlySet<number> | null,
  count: number,
): GroupButtons {
  /** The first line from `line` on, or back from it, that is shown; none is past an end. */
  const shown = (line: number, step: 1 | -1): number => {
    let at = line;
    while (at >= 0 && at < count) {
      const span = spanAt(hidden, at);
      if (span) at = step === 1 ? span.to + 1 : span.from - 1;
      else if (filtered?.has(at)) at += step;
      else break;
    }
    return at;
  };
  const out = new Map<number, LineGroup[]>();
  let folded: LineGroup | null = null;
  for (const group of groupList(groups)) {
    const isInside = folded !== null && group.from <= folded.to;
    if (isInside || (!group.folded && shown(group.from, 1) > group.to)) {
      continue;
    }
    folded = group.folded ? group : folded;
    const next = groups.buttonBefore ? shown(group.from - 1, -1) : shown(group.to + 1, 1);
    const isOn = next >= 0 && next < count;
    const line = isOn ? next : groups.buttonBefore ? shown(group.from, 1) : shown(group.to, -1);
    if (line >= 0 && line < count) {
      out.set(line, [...(out.get(line) ?? []), group]);
    }
  }
  return out;
}

const away = new WeakMap<LineGroups, HiddenSpans>();

/** `lines` without the ones that are hidden because their groups are folded. */
export function outsideFolds(tab: Pick<Tab, 'doc'>, axis: LineAxis, lines: HiddenSpans): HiddenSpans {
  const groups = groupsOf(tab, axis);
  if (groups.levels.length === 0) {
    return lines;
  }
  let folded = away.get(groups);
  if (!folded) {
    folded = tidySpans(groups.levels.flatMap((level) => level.folded));
    away.set(groups, folded);
  }
  return lines.filter(({ from, to }) => (spanAt(folded, from)?.to ?? -1) < to);
}

/** Whether the lines `at` can be made a group: there is a limit to how many can be inside one another. */
export const canGroup = (tab: Tab, axis: LineAxis, at: HiddenSpan): boolean =>
  !isDeepest(groupsOf(tab, axis), at);

/** Swap the groups of the active worksheet, and what they hide, as one undo step. */
function swapGroups(
  state: AppState,
  tab: Tab,
  label: string,
  changes: readonly { axis: LineAxis; after: Folding }[],
): boolean {
  const sheet = sheetWithLines(tab);
  if (!sheet) {
    return false;
  }
  const { id: sheetId } = sheet;
  const ops = changes.flatMap(({ axis, after }): Operation[] => [
    { type: 'lineGroups', axis, before: keptGroups(tab, axis), after: after.groups, sheetId },
    { type: 'hiddenLines', axis, before: hiddenSpansOf(tab, axis), after: after.hidden, sheetId },
  ]);
  return state.pushEntry(tab, { label, sheetId, ops });
}

/** Make a group of the lines `at`, or take them out of their innermost one (`by` -1), as one undo step. */
export const regroup = (state: AppState, tab: Tab, axis: LineAxis, at: HiddenSpan, by: 1 | -1): boolean =>
  swapGroups(state, tab, `history.${by === 1 ? 'group' : 'ungroup'}.${axis}`, [
    { axis, after: regrouped(foldingOf(tab, axis), at, by) },
  ]);

/** Whether folding `groups` too would leave no row, or no column, of the sheet to see. */
export const foldsAll = (state: AppState, tab: Tab, axis: LineAxis, groups: readonly LineGroup[]): boolean =>
  groups.length > 0 && hidesAll(state, tab, axis, groups);

/** Fold groups of rows and of columns, or open them, as one undo step. */
export function foldGroups(
  state: AppState,
  tab: Tab,
  groups: Readonly<Partial<Record<LineAxis, readonly LineGroup[]>>>,
  folds: boolean,
): boolean {
  const changes = (['row', 'col'] as const).flatMap((axis) => {
    const targets = groups[axis] ?? [];
    return targets.length === 0 ? [] : [{ axis, after: withFolded(foldingOf(tab, axis), targets, folds) }];
  });
  return (
    changes.length > 0 && swapGroups(state, tab, folds ? 'history.foldGroups' : 'history.openGroups', changes)
  );
}

/** Put the buttons of the groups before them, or after them, as one undo step. */
export function placeButtons(state: AppState, tab: Tab, axis: LineAxis, before: boolean): boolean {
  const { groups, hidden } = foldingOf(tab, axis);
  return swapGroups(state, tab, 'history.groupButtons', [
    { axis, after: { groups: { ...groups, buttonBefore: before }, hidden } },
  ]);
}
