// SPDX-License-Identifier: MIT
/**
 * The groups of a worksheet's rows or columns as `.xlsx` has them: with each
 * line how many it is in (`outlineLevel`), and a mark (`collapsed`) on the one
 * next to a folded group, which is where its button is.
 */
import {
  type HiddenSpans,
  moveSpans,
  shiftSpansForDelete,
  shiftSpansForInsert,
  spansEqual,
  tidySpans,
} from '../../workbook/hidden-lines';
import {
  groupList,
  groupsEqual,
  groupsWith,
  levelAt,
  type LineGroups,
  tidyGroups,
} from '../../workbook/line-groups';
import type { AxisStep } from './axis-steps';
import { tag, type XmlNode } from './xml';

/** What the format says of the groups with one line. */
export interface LineOutline {
  outlineLevel?: number;
  collapsed?: true;
}

export interface Outline {
  /** How many lines the worksheet has. */
  readonly size: number;
  /** The most groups a line is in. */
  readonly depth: number;
  readonly buttonBefore: boolean;
  at(line: number): LineOutline;
  /** The lines there is something to say of. */
  lines(): Iterable<number>;
}

const NOTHING: LineOutline = {};

/**
 * The lines with the mark of a folded group. It speaks of the groups one level
 * deeper than its line, so where two groups end together it is the outer one's.
 */
function marksOf(groups: LineGroups): ReadonlySet<number> {
  const marks = new Set<number>();
  for (const { from, to, level, folded } of groupList(groups)) {
    const line = groups.buttonBefore ? from - 1 : to + 1;
    if (folded && line >= 0 && levelAt(groups, line) === level - 1) {
      marks.add(line);
    }
  }
  return marks;
}

/** The `groups` of a worksheet with `size` lines, of which some are `hidden`. */
export function outlineOf(groups: LineGroups, hidden: HiddenSpans, size: number): Outline {
  const own = groupsWith(groups, hidden);
  const collapsed = marksOf(own);
  return {
    size,
    depth: own.levels.length,
    buttonBefore: own.buttonBefore,
    at: (line) => {
      const level = levelAt(own, line);
      const isCollapsed = collapsed.has(line);
      return level === 0 && !isCollapsed
        ? NOTHING
        : { ...(level > 0 ? { outlineLevel: level } : {}), ...(isCollapsed ? { collapsed: true } : {}) };
    },
    *lines() {
      for (const { from, to } of own.levels[0]?.lines ?? []) {
        for (let line = from; line <= to; line++) yield line;
      }
      yield* collapsed;
    },
  };
}

/** `<outlinePr>`, or nothing where the buttons are on the format's usual side. */
export const outlineProperties = (rows: Outline, cols: Outline): string =>
  rows.buttonBefore || cols.buttonBefore
    ? tag('outlinePr', {
        summaryBelow: rows.buttonBefore ? 0 : undefined,
        summaryRight: cols.buttonBefore ? 0 : undefined,
      })
    : '';

/** Whether `<outlinePr>` puts the buttons of rows above them, or those of columns to their left. */
export const buttonsBefore = (outlinePr: XmlNode | undefined, axis: 'row' | 'col'): boolean =>
  /^(0|false)$/.test(outlinePr?.attrs[axis === 'row' ? 'summaryBelow' : 'summaryRight'] ?? '');

/** Collects what a file says of the groups of rows or columns, from the first line on. */
export class OutlineReader {
  private readonly runs: { from: number; to: number; level: number }[] = [];
  /** The level of each line with the mark of a folded group. */
  private readonly collapsed = new Map<number, number>();

  add(from: number, to: number, level: number, collapsed: boolean): void {
    for (let line = from; collapsed && line <= to; line++) this.collapsed.set(line, level);
    const last = this.runs[this.runs.length - 1];
    if (last?.to === from - 1 && last.level === level) {
      last.to = to;
    } else if (level > 0) {
      this.runs.push({ from, to, level });
    }
  }

  /** The groups of a worksheet with `size` lines, whose `hidden` ones are known. */
  groups(hidden: HiddenSpans, size: number, buttonBefore: boolean): LineGroups {
    const depth = this.runs.reduce((most, { level }) => Math.max(most, level), 0);
    const levels = Array.from({ length: depth }, (_, outer) => {
      const lines = tidySpans(this.runs.filter(({ level }) => level > outer));
      const isFolded = (from: number, to: number): boolean =>
        this.collapsed.get(buttonBefore ? from - 1 : to + 1) === outer;
      return { lines, folded: lines.filter(({ from, to }) => isFolded(from, to)) };
    });
    return groupsWith(tidyGroups({ levels, buttonBefore }, size), hidden);
  }
}

/** The groups of a worksheet's rows or columns, and which of these are hidden. */
export interface GroupedLines {
  readonly groups: LineGroups;
  readonly spans: HiddenSpans;
}

/**
 * The groups to write when the file had those `before`, and `steps` moved its
 * lines since; null when it has them already. Unlike in the app, a line that
 * is new is in no group of the file.
 */
export function outlineChange(
  before: GroupedLines,
  steps: readonly AxisStep[],
  now: GroupedLines & { size: number },
): Outline | null {
  const moved = (spans: HiddenSpans): HiddenSpans =>
    steps.reduce(
      (own, step) =>
        step.kind === 'move'
          ? moveSpans(own, step.at, step.count, step.to)
          : (step.kind === 'delete' ? shiftSpansForDelete : shiftSpansForInsert)(own, step.at, step.count),
      spans,
    );
  const marks = (groups: LineGroups): HiddenSpans =>
    tidySpans([...marksOf(groups)].map((line) => ({ from: line, to: line })));
  const old = groupsWith(before.groups, before.spans);
  const levels = old.levels.map(({ lines, folded }) => ({ lines: moved(lines), folded: moved(folded) }));
  const own = groupsWith(now.groups, now.spans);
  return groupsEqual(tidyGroups({ ...old, levels }, now.size), own) &&
    spansEqual(moved(marks(old)), marks(own))
    ? null
    : outlineOf(now.groups, now.spans, now.size);
}
