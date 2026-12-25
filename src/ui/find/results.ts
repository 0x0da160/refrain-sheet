// SPDX-License-Identifier: MIT
/**
 * The rows of Find All's list in the Find and Replace panel (`FindBar`):
 * where each match is (a cell, line:column in a source-text worksheet, or
 * its number in the list for a formatted Markdown one, which shows no line
 * numbers; with its worksheet in workbook scope) and the text around it with the
 * matches marked. A row is a button that goes to its match.
 */
import { t } from '../../app/i18n';
import { cellLabel } from '../../core/formula';
import { matchesInValue, type CompiledQuery } from '../../core/search';
import { resultRow } from '../components/result-row';
import { markedText } from './marks';
import { lineIndexOf, lineStarts, snippetAround, type FoundMatch } from './occurrences';

/** Most characters shown per row; a longer line shows a window around the match. */
const RESULT_TEXT_LIMIT = 120;

export interface FindResultsInput {
  /** The matches to list, in order; row `i` goes to match `i`. */
  readonly matches: readonly FoundMatch[];
  /** Workbook scope: each row names its worksheet. */
  readonly workbook: boolean;
  readonly query: CompiledQuery;
  /** The input a match was found in. */
  readonly valueOf: (match: FoundMatch) => string;
  readonly goTo: (index: number) => void;
}

export function findResultRows(input: FindResultsInput): HTMLElement[] {
  const { workbook, query } = input;
  // Line starts are computed once per source text, not once per row.
  const starts = new Map<string, number[]>();
  return input.matches.map((match, index) => {
    const value = input.valueOf(match);
    // An occurrence shows only itself; a grid cell shows its first match's line, with all its matches marked.
    const ranges = match.range ? [match.range] : matchesInValue(value, query);
    const [anchor = { start: 0, end: 0 }] = ranges;
    let ref = cellLabel(match.row, match.col);
    let label = ref;
    if (match.range && match.shown) {
      ref = String(index + 1);
      label = t('find.resultMatch', { index: index + 1 });
    } else if (match.range) {
      const key = `${match.sheetId}|${match.row}|${match.col}`;
      const sheetStarts = starts.get(key) ?? lineStarts(value);
      starts.set(key, sheetStarts);
      const line = lineIndexOf(sheetStarts, match.range.start);
      ref = `${line + 1}:${match.range.start - sheetStarts[line] + 1}`;
      label = ref;
    }
    const snippet = snippetAround(value, anchor, ranges, RESULT_TEXT_LIMIT);
    const place = workbook && match.sheetName !== '' ? match.sheetName : undefined;
    return resultRow({
      ref,
      place,
      content: markedText(snippet.text, snippet.marks),
      label: place
        ? t('find.resultJumpSheet', { cell: label, sheet: place })
        : t('find.resultJump', { cell: label }),
      onOpen: () => input.goTo(index),
    });
  });
}
