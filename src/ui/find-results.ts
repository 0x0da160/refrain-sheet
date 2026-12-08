// SPDX-License-Identifier: MIT
/**
 * The rows of Find All's list in the Find and Replace panel (`FindBar`):
 * where each match is (a cell, or line:column in a source-text worksheet,
 * with its worksheet in workbook scope) and the text around it with the
 * matches marked. A row is a button that goes to its match.
 */
import { t } from '../app/i18n';
import { cellLabel } from '../core/formula';
import { matchesInValue, type CompiledQuery } from '../core/search';
import { el } from './dom';
import { markedText } from './find-marks';
import { lineIndexOf, lineStarts, snippetAround, type FoundMatch } from './find-occurrences';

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
    if (match.range) {
      const key = `${match.sheetId}|${match.row}|${match.col}`;
      const sheetStarts = starts.get(key) ?? lineStarts(value);
      starts.set(key, sheetStarts);
      const line = lineIndexOf(sheetStarts, match.range.start);
      ref = `${line + 1}:${match.range.start - sheetStarts[line] + 1}`;
    }
    const snippet = snippetAround(value, anchor, ranges, RESULT_TEXT_LIMIT);
    const header: Node[] = [el('span', { className: 'find-result-ref', text: ref })];
    if (workbook && match.sheetName !== '') {
      header.push(el('span', { className: 'find-result-sheet', text: match.sheetName }));
    }
    const item = el(
      'li',
      {
        className: 'find-result',
        attrs: {
          role: 'button',
          tabindex: '0',
          'aria-label':
            workbook && match.sheetName !== ''
              ? t('find.resultJumpSheet', { cell: ref, sheet: match.sheetName })
              : t('find.resultJump', { cell: ref }),
        },
      },
      [
        el('div', { className: 'find-result-header' }, header),
        el('div', { className: 'find-result-text' }, markedText(snippet.text, snippet.marks)),
      ],
    );
    const activate = () => input.goTo(index);
    item.addEventListener('click', activate);
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        activate();
      }
    });
    return item;
  });
}
