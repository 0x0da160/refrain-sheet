// SPDX-License-Identifier: MIT
/**
 * Find All's list in the Find and Replace panel (`FindBar`): where each match
 * is (a cell, line:column in a source-text worksheet, or its number in the
 * list for a formatted Markdown one, which shows no line numbers; with its
 * worksheet in workbook scope) and the text around it with the matches marked.
 * A row is a button that goes to its match.
 */
import { getLocale, t } from '../../app/i18n';
import { cellLabel } from '../../core/formula';
import { sameStop, type SearchRun, type Stop } from '../../core/search-run';
import { resultRow } from '../components/result-row';
import { clearChildren, el, setText } from '../dom';
import { markedText } from './marks';
import { lineIndexOf, lineStarts, snippetAround } from './occurrences';
import { number } from './words';

/** Most rows the list has; the count line still tells of every match. */
const MOST_LISTED = 1000;
/** Most characters shown per row; a longer line shows a window around the match. */
const RESULT_TEXT_LIMIT = 120;

export interface FindResultsShown {
  /** Whose matches to list; null for no list. */
  readonly found: SearchRun | null;
  /** Rows are still being read. */
  readonly reading: boolean;
  /** How many matches there are to go to. */
  readonly total: number;
  /** The one last gone to. */
  readonly current: Stop | null;
  /** Workbook scope: each row names its worksheet. */
  readonly workbook: boolean;
}

export class FindResults {
  readonly element = el('ul', { className: 'result-list find-results', attrs: { hidden: '' } });
  /** Said above the list when it does not have every match. */
  readonly note = el('p', { className: 'dialog-note', attrs: { hidden: '' } });
  private listed = { found: null as SearchRun | null, locale: '', stops: [] as readonly Stop[] };

  constructor(private readonly goTo: (stop: Stop) => void) {}

  show({ found, reading, total, current, workbook }: FindResultsShown): void {
    const { listed } = this;
    const locale = getLocale();
    // While rows are read, a match after the first one not read yet waits, so that the rows listed stay where they are.
    const stops = found?.first(MOST_LISTED, !reading) ?? [];
    const isGrown =
      listed.found === found &&
      listed.locale === locale &&
      listed.stops.every((stop, i) => i < stops.length && sameStop(stop, stops[i]));
    const before = isGrown ? listed.stops.length : 0;
    if (!isGrown) {
      clearChildren(this.element);
      this.element.setAttribute('aria-label', t('find.results'));
    }
    this.element.append(...findResultRows(stops.slice(before), before, workbook, this.goTo));
    this.listed = { found, locale, stops };
    this.element.hidden = stops.length === 0;
    const at = current ? stops.findIndex((stop) => sameStop(stop, current)) : -1;
    for (const [i, row] of [...this.element.children].entries()) {
      row.classList.toggle('current', i === at);
      if (i === at) {
        row.setAttribute('aria-current', 'true');
      } else {
        row.removeAttribute('aria-current');
      }
    }
    this.note.hidden = reading || stops.length === 0 || total <= stops.length;
    setText(this.note, t('find.resultsTruncated', { shown: number(stops.length), total: number(total) }));
  }
}

function findResultRows(
  stops: readonly Stop[],
  before: number,
  workbook: boolean,
  goTo: (stop: Stop) => void,
): HTMLElement[] {
  // Line starts are computed once per source text, not once per row.
  const starts = new Map<string, number[]>();
  return stops.map((stop, index) => {
    const { sheet, row, col, ranges } = stop;
    const value = sheet.getValue(row, col);
    // An occurrence shows only itself; a grid cell shows its first match's line, with all its matches marked.
    const [anchor] = ranges;
    let ref = cellLabel(row, col);
    let label = ref;
    if (sheet.shown) {
      ref = String(before + index + 1);
      label = t('find.resultMatch', { index: ref });
    } else if (sheet.oneText) {
      const sheetStarts = starts.get(sheet.id) ?? lineStarts(value);
      starts.set(sheet.id, sheetStarts);
      const line = lineIndexOf(sheetStarts, anchor.start);
      ref = `${line + 1}:${anchor.start - sheetStarts[line] + 1}`;
      label = ref;
    }
    const snippet = snippetAround(value, anchor, ranges, RESULT_TEXT_LIMIT);
    const place = workbook && sheet.name !== '' ? sheet.name : undefined;
    return resultRow({
      ref,
      place,
      content: markedText(snippet.text, snippet.marks),
      label: place
        ? t('find.resultJumpSheet', { cell: label, sheet: place })
        : t('find.resultJump', { cell: label }),
      onOpen: () => goTo(stop),
    });
  });
}
