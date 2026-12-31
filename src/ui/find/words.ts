// SPDX-License-Identifier: MIT
/**
 * What Find says about a search. A number is only called the count, and "no
 * match" is only said, once every row was read. Until then the words tell how
 * far it is, and after a stop, how far it got.
 */
import type { ReplaceAllReport } from '../../app/commands/range-ops';
import { pct } from '../../app/commands/shared';
import { t } from '../../app/i18n';
import { MAX_PATTERN_LENGTH, type CompiledQuery } from '../../core/search';
import type { Direction, Scan, SearchCount } from '../../core/search-run';

export const number = (n: number): string => n.toLocaleString('en-US');

export interface FindState {
  readonly query: CompiledQuery;
  /** How long the text looked for is. */
  readonly length: number;
  /** Null when nothing is searched: the query cannot run, or there is none. */
  readonly scan: Scan<SearchCount> | null;
  /** Every worksheet is searched, so the count and the place name them. */
  readonly workbook: boolean;
  /** The match last gone to: its place among all of them, from 0 (-1 while that is not known), and its worksheet's name. */
  readonly index: number;
  readonly sheet: string;
  /** Why Replace moved on without replacing; empty when it did not. */
  readonly notice: string;
  /** The last move went round, past the end or the start. */
  readonly wrapped: Direction | null;
}

export interface FindWords {
  readonly count: string;
  readonly error: string;
  /** How far the reading is, beside the button that stops it. */
  readonly progress: string;
  /** What that button does, as the key of its name; null when there is nothing to stop or to go on with. */
  readonly button: 'find.stop' | 'find.continue' | null;
}

export function findWords(state: FindState): FindWords {
  const { query, scan, notice } = state;
  const words = { count: '', error: '', progress: '', button: null };
  if (!query.ok || !scan) {
    return { ...words, error: queryError(query, state.length) };
  }
  const wrapped = state.wrapped === null ? '' : t(state.wrapped === 1 ? 'find.wrapped' : 'find.wrappedToEnd');
  if (scan.complete) {
    return {
      ...words,
      count: countWords(scan.value, state) + notice + placeWords(state, scan.value) + wrapped,
    };
  }
  const { partial, rows, rowsRead, why } = scan;
  const read = { read: number(rowsRead), rows: number(rows) };
  if (why === 'reading') {
    const progress = { ...read, percent: pct(rowsRead, rows), matches: number(partial.matches) };
    return {
      ...words,
      count: t('find.searching') + notice + wrapped,
      progress: t('find.progress', progress),
      button: 'find.stop',
    };
  }
  const count = t('find.soFar', { ...read, count: countWords(partial, state) }) + notice + wrapped;
  if (why === 'cancelled') {
    return { ...words, count, button: 'find.continue' };
  }
  // With nothing found, "0 of 1 rows" says nothing about a text, which is one cell.
  return { ...words, count: rowsRead > 0 || partial.matches > 0 ? count : '', error: t('find.aborted') };
}

/** Why the query cannot run; empty when it can, or when there is none. */
function queryError(query: CompiledQuery, length: number): string {
  if (query.ok || query.error === 'empty') {
    return '';
  }
  return length > MAX_PATTERN_LENGTH
    ? t('find.tooLong', { max: number(MAX_PATTERN_LENGTH) })
    : t('find.invalidRegex', { error: query.error });
}

function countWords({ matches, cells, sheets }: SearchCount, { workbook }: FindState): string {
  if (matches === 0) {
    return t('find.none');
  }
  const count = { matches: number(matches), cells: number(cells) };
  return workbook ? t('find.countWorkbook', { ...count, sheets: number(sheets) }) : t('find.count', count);
}

/** " — 3 of 12", with the worksheet when every one is searched. */
function placeWords({ index, workbook, sheet }: FindState, { stops }: SearchCount): string {
  if (index < 0) {
    return '';
  }
  const place = { index: number(index + 1), total: number(stops) };
  return workbook && sheet !== '' ? t('find.positionSheet', { ...place, sheet }) : t('find.position', place);
}

/** What Replace All did. */
export function replacedWords(
  { confirmed, skipped, ...replaced }: ReplaceAllReport,
  workbook: boolean,
): string {
  if (!confirmed) {
    return t('find.replaceCancelled');
  }
  const count = { count: number(replaced.count), cells: number(replaced.cells) };
  return workbook
    ? t('find.replacedAllWorkbook', { ...count, sheets: number(replaced.sheets) }) +
        (skipped > 0 ? t('find.replaceSkipped', { n: number(skipped) }) : '')
    : t('find.replacedAll', count);
}
