// SPDX-License-Identifier: MIT
/**
 * The indentation of a text: tabs or spaces, and how many columns one step
 * is. A file's own lines tell it (`detectIndentation`), so that Tab and Enter
 * go on as the file is written, and `reindent` turns the lines of a file into
 * another one.
 */

/** How a text is indented. */
export interface Indentation {
  /** One tab character for each step, or spaces. */
  readonly tabs: boolean;
  /** Columns of one step: how many spaces it has, or how wide a tab is shown. */
  readonly width: number;
}

/** The widths that can be chosen. */
export const INDENT_WIDTHS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

/** What one step of `indentation` is written as. */
export function indentUnit({ tabs, width }: Indentation): string {
  return tabs ? '\t' : ' '.repeat(width);
}

/** Lines looked at: enough to tell, also of a log of many megabytes. */
const MAX_LINES = 10_000;

/** The likelier width first, of two that as many lines are indented by. A step of one space is a comment's `*` below its `/`. */
const LIKELY_WIDTHS = [2, 4, 8, 3, 6, 5, 7];

/**
 * How the lines are indented, or null when too few are to tell. A step of
 * spaces is by how many most indented lines start further in than the line
 * before them.
 */
export function detectIndentation(lines: Iterable<string>, tabWidth: number): Indentation | null {
  const steps = new Map<number, number>();
  let tabs = 0;
  let spaces = 0;
  let before = 0;
  let seen = 0;
  for (const line of lines) {
    if (++seen > MAX_LINES) break;
    const text = line.search(/[^ \t]/);
    if (text === -1) continue; // blank
    if (line[0] === '\t') {
      tabs++;
      before = Infinity;
      continue;
    }
    // Spaces up to a tab say nothing about a step.
    const width = line.slice(0, text).includes('\t') ? Infinity : text;
    if (width > 1 && width < Infinity) spaces++;
    if (width > before) steps.set(width - before, (steps.get(width - before) ?? 0) + 1);
    before = width;
  }
  if (tabs > spaces) {
    return { tabs: true, width: tabWidth };
  }
  const count = (width: number): number => steps.get(width) ?? 0;
  const [width] = [...LIKELY_WIDTHS].sort((a, b) => count(b) - count(a));
  return count(width) > 0 ? { tabs: false, width } : null;
}

/** A change to a text: `insert` in place of what is from `from` to `to`. */
interface Change {
  readonly from: number;
  readonly to: number;
  readonly insert: string;
}

/**
 * The changes that indent the lines of `lines` (the text cut at `\n`) as `to`
 * where they are indented as `from`: each step becomes one of the new ones,
 * and the columns past the last whole step stay as spaces, so what is lined
 * up under a line's text stays in line. Tabs are `tabWidth` columns wide.
 * Blank lines stay as they are.
 */
export function reindent(
  lines: readonly string[],
  from: Indentation,
  to: Indentation,
  tabWidth: number,
): Change[] {
  const changes: Change[] = [];
  const unit = indentUnit(to);
  let start = 0;
  for (const line of lines) {
    const end = line.search(/[^ \t]/);
    if (end > 0) {
      const columns = columnsOf(line, end, tabWidth);
      const steps = Math.floor(columns / from.width);
      const insert = unit.repeat(steps) + ' '.repeat(columns - steps * from.width);
      if (insert !== line.slice(0, end)) {
        changes.push({ from: start, to: start + end, insert });
      }
    }
    start += line.length + 1;
  }
  return changes;
}

/** How many columns the spaces and tabs before `end` take. */
function columnsOf(line: string, end: number, tabWidth: number): number {
  let columns = 0;
  for (let i = 0; i < end; i++) {
    columns += line[i] === '\t' ? tabWidth - (columns % tabWidth) : 1;
  }
  return columns;
}
