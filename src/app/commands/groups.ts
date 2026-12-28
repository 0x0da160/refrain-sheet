// SPDX-License-Identifier: MIT
/**
 * Groups of rows and columns: making and undoing them, folding them away and
 * opening them again. In View > Hide & Group Rows and Columns, in the menu of a
 * row number or column letter, and by the buttons beside them
 * (knowledge/ui/hidden-rows-columns-and-sheets.md).
 */
import { groupList, type LineGroup } from '../../core/workbook/line-groups';
import { t } from '../i18n';
import type { NotifyPort } from '../ports/ui-port';
import type { AppState, Tab } from '../state';
import type { LineAxis } from '../state/hidden-lines';
import {
  canGroup,
  foldGroups,
  foldsAll,
  groupButtons,
  groupsOf,
  placeButtons,
  regroup,
} from '../state/line-groups';
import { noLines, selectedLines } from './hidden';
import { offerEditAccess } from './shared';

const AXES = ['row', 'col'] as const;

type GroupsByAxis = Partial<Record<LineAxis, readonly LineGroup[]>>;

/** Why the selected rows, or columns, cannot be made a group, or null when they can. */
export function groupBlocked(state: AppState, tab: Tab, axis: LineAxis): string | null {
  const lines = selectedLines(state, tab, axis);
  return (
    noLines(tab, 'groups') ??
    (!lines
      ? t(`menu.groups.selectTooltip.${axis}`)
      : canGroup(tab, axis, lines)
        ? null
        : t('menu.groups.deepestTooltip'))
  );
}

/** Why the selected rows, or columns, cannot be taken out of a group, or null when they can. */
export function ungroupBlocked(state: AppState, tab: Tab, axis: LineAxis): string | null {
  const lines = selectedLines(state, tab, axis);
  const outer = groupsOf(tab, axis).levels[0]?.lines ?? [];
  const isGrouped = lines !== null && outer.some(({ from, to }) => from <= lines.to && to >= lines.from);
  return noLines(tab, 'groups') ?? (isGrouped ? null : t(`menu.groups.noneTooltip.${axis}`));
}

/** Make a group of the selected rows or columns, or take them out of their innermost one (`by` -1). */
export async function regroupSelected(
  state: AppState,
  ui: NotifyPort,
  tab: Tab,
  axis: LineAxis,
  by: 1 | -1,
): Promise<boolean> {
  const blocked = by === 1 ? groupBlocked : ungroupBlocked;
  if (!(await offerEditAccess(ui, state, tab)) || blocked(state, tab, axis) !== null) {
    return false;
  }
  return regroup(state, tab, axis, selectedLines(state, tab, axis)!, by);
}

/**
 * The group the selection is about, which one press folds or opens: a folded
 * one whose button is on a selected row or column, or whose lines are selected;
 * else the innermost open one the selected cell is in or has the button of.
 * Whole columns selected ask for a group of columns first.
 */
function groupHere(state: AppState, tab: Tab): { axis: LineAxis; group: LineGroup } | null {
  const axes = tab.selectionKind === 'col' ? (['col', 'row'] as const) : AXES;
  for (const axis of axes) {
    const lines = selectedLines(state, tab, axis);
    if (!lines || !tab.selection) {
      continue;
    }
    const line = axis === 'row' ? tab.selection.row : tab.selection.col;
    const buttons = groupButtons(state, tab, axis);
    const folded = [...buttons]
      .flatMap(([at, groups]) =>
        groups.filter(
          ({ from, to }) => (at >= lines.from && at <= lines.to) || (from <= lines.to && to >= lines.from),
        ),
      )
      .find((group) => group.folded);
    const around = groupList(groupsOf(tab, axis)).filter(({ from, to }) => from <= line && to >= line);
    const open = [...around, ...(buttons.get(line) ?? [])].filter((group) => !group.folded);
    const group = folded ?? open.sort((a, b) => a.level - b.level).pop();
    if (group) {
      return { axis, group };
    }
  }
  return null;
}

/** Why there is no group to fold or open at the selection, or null when there is. */
export const toggleBlocked = (state: AppState, tab: Tab): string | null =>
  noLines(tab, 'groups') ?? (groupHere(state, tab) ? null : t('menu.groups.noneHereTooltip'));

/** Fold the group at the selection, or open it. */
export async function toggleHere(state: AppState, ui: NotifyPort, tab: Tab): Promise<boolean> {
  const here = groupHere(state, tab);
  return here !== null && toggleGroups(state, ui, tab, here.axis, [here.group]);
}

/** Fold `groups`, or open them when the first one is folded: what their button does. */
export const toggleGroups = (
  state: AppState,
  ui: NotifyPort,
  tab: Tab,
  axis: LineAxis,
  groups: readonly LineGroup[],
): Promise<boolean> => fold(state, ui, tab, { [axis]: groups }, !groups[0]?.folded);

/** All groups of the active worksheet that are not as `folds` would have them. */
const groupsToChange = (tab: Tab, folds: boolean): GroupsByAxis =>
  Object.fromEntries(
    AXES.map((axis) => [axis, groupList(groupsOf(tab, axis)).filter(({ folded }) => folded !== folds)]),
  );

/** Why there is nothing to fold, or to open, on the whole sheet, or null when there is. */
export function foldAllBlocked(tab: Tab, folds: boolean): string | null {
  const { row = [], col = [] } = groupsToChange(tab, folds);
  const hasNone = AXES.every((axis) => levelCount(tab, axis) === 0);
  return (
    noLines(tab, 'groups') ??
    (row.length + col.length > 0
      ? null
      : t(
          hasNone
            ? 'menu.groups.noneTooltip'
            : folds
              ? 'menu.groups.foldedTooltip'
              : 'menu.groups.openTooltip',
        ))
  );
}

const levelCount = (tab: Tab, axis: LineAxis): number => groupsOf(tab, axis).levels.length;

/** Fold every group of the active worksheet, or open every one. */
export const foldEveryGroup = (state: AppState, ui: NotifyPort, tab: Tab, folds: boolean): Promise<boolean> =>
  fold(state, ui, tab, groupsToChange(tab, folds), folds);

async function fold(
  state: AppState,
  ui: NotifyPort,
  tab: Tab,
  groups: GroupsByAxis,
  folds: boolean,
): Promise<boolean> {
  if (!(await offerEditAccess(ui, state, tab))) {
    return false;
  }
  const full = folds ? AXES.find((axis) => foldsAll(state, tab, axis, groups[axis] ?? [])) : undefined;
  if (full) {
    ui.notify(t(`notify.hidesAll.${full}`), 'warn');
    return false;
  }
  return foldGroups(state, tab, groups, folds);
}

/** Whether the buttons of the groups are above their rows, or to the left of their columns. */
export const hasButtonsBefore = (tab: Tab | null, axis: LineAxis): boolean =>
  tab !== null && groupsOf(tab, axis).buttonBefore;

/** Put the buttons of the groups on the other side of their rows, or columns. */
export async function switchButtons(
  state: AppState,
  ui: NotifyPort,
  tab: Tab,
  axis: LineAxis,
): Promise<boolean> {
  return (
    (await offerEditAccess(ui, state, tab)) && placeButtons(state, tab, axis, !hasButtonsBefore(tab, axis))
  );
}
