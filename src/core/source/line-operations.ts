// SPDX-License-Identifier: MIT
/**
 * Edit > Lines on whole lines of a text (`\n` between them): sorting them,
 * removing the ones that repeat, and removing the blanks at their ends. Pure:
 * the editor applies what these return (`src/ui/source/line-edits.ts`).
 */
import { computeSortOrder } from '../workbook/sort';
import { lengthWithoutBlanks } from './invisibles';

/** A stretch of the text to take out. */
export interface Cut {
  readonly from: number;
  readonly to: number;
}

/**
 * `lines` in the order Data > Sort gives a column of them: numbers by value,
 * then texts by code point, blank lines last whichever way it goes.
 */
export function sortLines(lines: readonly string[], ascending: boolean): string[] {
  const bottom = lines.length - 1;
  const sort = { top: 0, left: 0, bottom, right: 0, headerRow: false, keys: [{ col: 0, ascending }] };
  return computeSortOrder(sort, lines.length, null, (line) => lines[line]).map((line) => lines[line]);
}

/**
 * The lines that are the same as an earlier one, each with the line break
 * before it. Blank lines are never compared: they part the text.
 */
export function repeatedLines(lines: readonly string[]): Cut[] {
  const seen = new Set<string>();
  const cuts: Cut[] = [];
  let from = 0;
  for (const line of lines) {
    const to = from + line.length;
    if (seen.has(line)) {
      cuts.push({ from: from - 1, to });
    } else if (lengthWithoutBlanks(line) > 0) {
      seen.add(line);
    }
    from = to + 1;
  }
  return cuts;
}

/**
 * The blanks at the ends of `lines`: spaces, tabs and full-width spaces, as
 * View > Show Invisible Characters marks them. In a `markdown` text two spaces
 * before a further line of the paragraph start a new line there, so those stay
 * and are counted in `kept`. `next` is the line after the last one.
 */
export function blanksAtLineEnds(
  lines: readonly string[],
  markdown: boolean,
  next = '',
): { cuts: Cut[]; kept: number } {
  const cuts: Cut[] = [];
  let kept = 0;
  let from = 0;
  lines.forEach((line, i) => {
    const length = lengthWithoutBlanks(line);
    if (length < line.length) {
      const follows = lengthWithoutBlanks(lines[i + 1] ?? next) > 0;
      if (markdown && length > 0 && follows && line.endsWith('  ')) {
        kept += 1;
      } else {
        cuts.push({ from: from + length, to: from + line.length });
      }
    }
    from += line.length + 1;
  });
  return { cuts, kept };
}
