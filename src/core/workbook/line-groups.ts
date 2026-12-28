// SPDX-License-Identifier: MIT
/**
 * Groups of rows and of columns of a grid worksheet, which a person folds away
 * and opens again. The lines of a folded group are among the worksheet's
 * hidden ones (`hidden-lines.ts`), so whatever leaves hidden lines out needs
 * to know nothing about groups.
 *
 * Kept as the lines of each level: all of a level are in the level before
 * too, and two groups of a level that touch are one. `.xlsx` files have them
 * the same way, a level for each line. Saved in the worksheet's optional
 * `.rsf` keys `rowGroups` and `columnGroups`, and moved with inserted, deleted
 * and moved rows and columns.
 */
import {
  type HiddenSpan as LineSpan,
  type HiddenSpans as LineSpans,
  moveSpans,
  shiftSpansForDelete,
  spanAt,
  spansEqual,
  tidySpans,
} from './hidden-lines';

/** As many groups as can be inside one another. */
export const MAX_GROUP_LEVEL = 7;

/** The groups of one level, all by their lines. */
interface GroupLevel {
  readonly lines: LineSpans;
  /**
   * The lines of the groups that are folded. One in another folded group is
   * folded when it is to stay so once that one is opened.
   */
  readonly folded: LineSpans;
}

/** Treat it as immutable: a change replaces it, so its identity says whether anything changed. */
export interface LineGroups {
  /** The outermost level first; none is empty. */
  readonly levels: readonly GroupLevel[];
  /** Whether the button of a group is on the line before it, where a heading is, or on the one after. */
  readonly buttonBefore: boolean;
}

/** Lines `from` to `to`, a group of `level` (1 for the outermost). */
export interface LineGroup extends LineSpan {
  readonly level: number;
  readonly folded: boolean;
}

export const NO_GROUPS: LineGroups = { levels: [], buttonBefore: false };

const NO_LEVEL: GroupLevel = { lines: [], folded: [] };

export const groupsEqual = (a: LineGroups, b: LineGroups): boolean =>
  a === b ||
  (a.buttonBefore === b.buttonBefore &&
    a.levels.length === b.levels.length &&
    a.levels.every(
      ({ lines, folded }, i) =>
        spansEqual(lines, b.levels[i].lines) && spansEqual(folded, b.levels[i].folded),
    ));

const covers = (spans: LineSpans, { from, to }: LineSpan): boolean => (spanAt(spans, from)?.to ?? -1) >= to;

const union = (...lists: LineSpans[]): LineSpans => tidySpans(lists.flat());

/** The lines that are in both lists. */
function common(a: LineSpans, b: LineSpans): LineSpans {
  const out: LineSpan[] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    const from = Math.max(a[i].from, b[j].from);
    const to = Math.min(a[i].to, b[j].to);
    if (from <= to) {
      out.push({ from, to });
    }
    if (a[i].to < b[j].to) i += 1;
    else j += 1;
  }
  return out;
}

/** The lines of `spans` that are not among `others`. */
function without(spans: LineSpans, others: LineSpans): LineSpans {
  const gaps = others.map(({ to }, i) => ({ from: to + 1, to: (others[i + 1]?.from ?? Infinity) - 1 }));
  return common(spans, [{ from: 0, to: (others[0]?.from ?? Infinity) - 1 }, ...gaps]);
}

/** `groups` as one of a worksheet with `size` lines has to be. */
export function tidyGroups({ levels, buttonBefore }: LineGroups, size = Infinity): LineGroups {
  const out: GroupLevel[] = [];
  let outer: LineSpans = [{ from: 0, to: size - 1 }];
  for (const level of levels.slice(0, MAX_GROUP_LEVEL)) {
    const lines = common(tidySpans(level.lines), outer);
    if (lines.length === 0) {
      break;
    }
    const folded = tidySpans(level.folded);
    out.push({ lines, folded: lines.filter((group) => covers(folded, group)) });
    outer = lines;
  }
  return out.length > 0 || buttonBefore ? { levels: out, buttonBefore } : NO_GROUPS;
}

/** Every group, by its first line and the outer ones first. */
export const groupList = ({ levels }: LineGroups): LineGroup[] =>
  levels
    .flatMap(({ lines, folded }, i) =>
      lines.map((group) => ({ ...group, level: i + 1, folded: covers(folded, group) })),
    )
    .sort((a, b) => a.from - b.from || a.level - b.level);

/** How many groups `line` is in, each inside the one before. */
export function levelAt({ levels }: LineGroups, line: number): number {
  let level = 0;
  while (level < levels.length && spanAt(levels[level].lines, line)) level += 1;
  return level;
}

// ----- Folding -----

const told = new WeakMap<LineGroups, { hidden: LineSpans; groups: LineGroups }>();

/**
 * `groups` with those folded whose lines are all among the `hidden` ones: a
 * person can show or hide the lines of a group in other ways too. The same
 * ones answer with the same groups.
 */
export function groupsWith(groups: LineGroups, hidden: LineSpans): LineGroups {
  if (groups.levels.length === 0) {
    return groups;
  }
  let known = told.get(groups);
  if (known?.hidden !== hidden) {
    let away: LineSpans = [];
    const levels = groups.levels.map(({ lines, folded }) => {
      const own = lines.filter((group) => covers(covers(away, group) ? folded : hidden, group));
      away = union(away, own);
      return { lines, folded: own };
    });
    known = { hidden, groups: { ...groups, levels } };
    told.set(groups, known);
  }
  return known.groups;
}

const foldedLines = ({ levels }: LineGroups): LineSpans => union(...levels.map(({ folded }) => folded));

/** The groups of a worksheet and its hidden lines, which change together. */
export interface Folding {
  readonly groups: LineGroups;
  readonly hidden: LineSpans;
}

/**
 * After `targets` were folded, or opened: then all their lines are shown but
 * for those of the groups inside that stay folded.
 */
export function withFolded(
  { groups, hidden }: Folding,
  targets: readonly LineGroup[],
  folds: boolean,
): Folding {
  const now = groupsWith(groups, hidden);
  const levels = now.levels.map(({ lines, folded }, i) => {
    const own = tidySpans(targets.filter(({ level }) => level === i + 1));
    return { lines, folded: folds ? union(folded, own) : without(folded, own) };
  });
  const after = tidyGroups({ ...groups, levels });
  const lines = tidySpans(targets);
  return {
    groups: after,
    hidden: folds ? union(hidden, lines) : union(without(hidden, lines), foldedLines(after)),
  };
}

/**
 * After the lines `range` were made a group (`by` 1), inside the ones they are
 * in, or taken out of their innermost one (`by` -1). Lines that were folded
 * away and are in no folded group any more are shown.
 */
export function regrouped({ groups, hidden }: Folding, range: LineSpan, by: 1 | -1): Folding {
  const now = groupsWith(groups, hidden);
  const at = [range];
  const from = (level: number): GroupLevel => now.levels[level - by] ?? NO_LEVEL;
  const levels = Array.from({ length: now.levels.length + 1 }, (_, i): GroupLevel => {
    const { lines, folded } = now.levels[i] ?? NO_LEVEL;
    const isFirst = by === 1 && i === 0;
    return {
      lines: union(without(lines, at), isFirst ? at : common(from(i).lines, at)),
      folded: union(without(folded, at), common(from(i).folded, at)),
    };
  });
  const after = tidyGroups({ ...groups, levels });
  return { groups: after, hidden: without(hidden, without(foldedLines(now), foldedLines(after))) };
}

/** Whether a line of `range` is in as many groups as there can be. */
export const isDeepest = ({ levels }: LineGroups, range: LineSpan): boolean =>
  common(levels[MAX_GROUP_LEVEL - 1]?.lines ?? [], [range]).length > 0;

// ----- Moving with the lines -----

function moved(groups: LineGroups, move: (spans: LineSpans) => LineSpans, size?: number): LineGroups {
  const levels = groups.levels.map(({ lines, folded }) => ({ lines: move(lines), folded: move(folded) }));
  return levels.length === 0 ? groups : tidyGroups({ ...groups, levels }, size);
}

/** After `count` lines were inserted at `index`: in the middle of a group they belong to it. */
export const shiftGroupsForInsert = (groups: LineGroups, index: number, count: number): LineGroups =>
  moved(groups, (spans) =>
    spans.map(({ from, to }) => ({
      from: from >= index ? from + count : from,
      to: to >= index ? to + count : to,
    })),
  );

/** After `count` lines from `index` were deleted, which leaves `size` of them. */
export const shiftGroupsForDelete = (
  groups: LineGroups,
  index: number,
  count: number,
  size?: number,
): LineGroups => moved(groups, (spans) => shiftSpansForDelete(spans, index, count), size);

/** After `count` lines from `from` were moved to the boundary `to`: each stays in as many groups as it was. */
export const moveGroups = (groups: LineGroups, from: number, count: number, to: number): LineGroups =>
  moved(groups, (spans) => moveSpans(spans, from, count, to));
