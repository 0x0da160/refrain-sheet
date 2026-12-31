// SPDX-License-Identifier: MIT
/**
 * What Find needs to show matches, kept apart from the panel itself: the views
 * of source-text worksheets as it sees them, where a line starts, the text shown
 * for a match in the Find All list, and where the matches are painted.
 */
import type { CompiledQuery } from '../../core/search';
import { sameStop, type SearchRun, type Stop } from '../../core/search-run';
import type { Grid } from '../grid';
import type { TextRange } from './marks';

/** Where a source-text worksheet's matches are marked and gone to. Offsets count the text searched. */
export interface FindSurface {
  /** Where a search goes on from: the selection, or the match last gone to. */
  readonly findSelection: TextRange;
  /** Mark `ranges` of the searched `text`, `current` of them (an index, or -1) as the one shown. */
  setMatches(ranges: readonly TextRange[], current: number, text: string): void;
  /** Go to a match, without moving the keyboard. */
  revealMatch(start: number, end: number): void;
  /** Find has closed, and the keyboard is back where it was. */
  endFind?(): void;
}

/**
 * The view of a Markdown, JSON, YAML or plain-text worksheet, as the find bar
 * sees it: `active` while it shows the active worksheet.
 */
export interface SourceFindView {
  readonly active: boolean;
  /** Where matches show now: the text's editor, or a Markdown sheet's formatted view. */
  readonly findSurface: FindSurface;
  /** Commit typed text still waiting for its debounce, so the find sees what the user sees. */
  flushCommit(): void;
  /** Set by the find bar: called when `findSurface`, and with it the text to search, changes. */
  onFindSurfaceChange?: (() => void) | null;
}

/** The offsets where each line of a text starts; the first line starts at 0. */
export function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
    starts.push(i + 1);
  }
  return starts;
}

/** The index of the line holding `offset`: the last line start at or before it. */
export function lineIndexOf(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= offset) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

/** The text a Find All row shows, with the ranges to mark at their offsets in it. */
export interface Snippet {
  readonly text: string;
  readonly marks: readonly TextRange[];
}

/**
 * The text a Find All row shows for a value: the line holding `anchor`, or when
 * that line is longer than `limit`, a window of it centred on `anchor`, with "…"
 * where the window was cut. Each of `ranges` that falls inside that text is
 * marked, so a match past the first `limit` characters still shows.
 */
export function snippetAround(
  value: string,
  anchor: TextRange,
  ranges: readonly TextRange[],
  limit: number,
): Snippet {
  const lineStart = anchor.start === 0 ? 0 : value.lastIndexOf('\n', anchor.start - 1) + 1;
  const newline = value.indexOf('\n', anchor.end);
  const lineEnd = newline < 0 ? value.length : newline;
  let from = lineStart;
  let to = lineEnd;
  if (lineEnd - lineStart > limit) {
    const centred = anchor.start - Math.floor((limit - (anchor.end - anchor.start)) / 2);
    from = Math.max(lineStart, Math.min(centred, lineEnd - limit));
    to = Math.min(lineEnd, from + limit);
  }
  const lead = from > lineStart ? '…' : '';
  const marks: TextRange[] = [];
  for (const range of ranges) {
    const start = Math.max(range.start, from);
    const end = Math.min(range.end, to);
    if (end > start) {
      marks.push({ start: start - from + lead.length, end: end - from + lead.length });
    }
  }
  return { text: `${lead}${value.slice(from, to)}${to < lineEnd ? '…' : ''}`, marks };
}

/** What Find paints. */
export interface FindPaint {
  /** What was found so far; null when nothing is searched (Find closed, query empty or invalid). */
  readonly found: SearchRun | null;
  readonly query: CompiledQuery;
  /** The view of the active worksheet when it is a source-text worksheet; null for a grid sheet. */
  readonly source: SourceFindView | null;
  /** The match last gone to. */
  readonly current: Stop | null;
  /** The active worksheet's stable id ('' for a CSV document). */
  readonly sheetId: string;
}

/**
 * Paint the matches where they are shown: inside the active source-text
 * worksheet's editor, or on the cells of the active grid sheet with the current
 * match's cell emphasized. Every other editor is cleared. What it returns says
 * whether rows it had no matches for, because they were not read yet, have been
 * read since: then it is time to paint again.
 */
export function paintFindHighlights(
  grid: Pick<Grid, 'setFindHighlight'>,
  sources: readonly SourceFindView[],
  { found, query, source, current, sheetId }: FindPaint,
): () => boolean {
  for (const view of sources) {
    if (!found || view !== source) {
      view.findSurface.setMatches([], -1, '');
    }
  }
  if (!found || source) {
    grid.setFindHighlight(null);
  }
  if (!found) {
    return () => false;
  }
  if (source) {
    const stops = found.occurrencesIn(sheetId) ?? [];
    const at = current ? stops.findIndex((stop) => sameStop(stop, current)) : -1;
    const text = stops.length > 0 ? stops[0].sheet.getValue(0, 0) : '';
    source.findSurface.setMatches(
      stops.map(({ ranges }) => ranges[0]),
      at,
      text,
    );
    return () => stops.length === 0 && (found.occurrencesIn(sheetId) ?? []).length > 0;
  }
  const unread = new Set<number>();
  grid.setFindHighlight({
    query,
    current: current?.sheet.id === sheetId ? { row: current.row, col: current.col } : null,
    found:
      query.ok && query.kind === 'regex'
        ? (row, col) => {
            const ranges = found.rangesAt(sheetId, row, col);
            if (!ranges) {
              unread.add(row);
            }
            return ranges ?? [];
          }
        : null,
  });
  return () => [...unread].some((row) => found.rangesAt(sheetId, row, 0) !== null);
}
