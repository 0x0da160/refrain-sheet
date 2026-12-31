// SPDX-License-Identifier: MIT
/**
 * Painting the matched substrings of a find. A grid cell's text and a Find All
 * row mark their matches the same way, so the markup and its classes live here
 * once.
 */
import type { CompiledQuery, ValueMatch } from '../../core/search';
import { el } from '../dom';

/** A matched range of a text, in UTF-16 code units (see `ValueMatch`). */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/**
 * What the find panel paints on the active grid sheet: the query, and the cell
 * holding the current match (every match in that cell is then emphasized).
 */
export interface FindHighlight {
  readonly query: CompiledQuery;
  readonly current: { readonly row: number; readonly col: number } | null;
  /**
   * For a regular expression, what the search found in a cell's input. A cell it
   * has not read yet can take long to match, so painting never looks into one.
   */
  readonly found: ((row: number, col: number) => readonly ValueMatch[]) | null;
}

/**
 * Where what was found in a cell's input is in the text the cell shows: the same
 * text, but its number format can leave other gaps around it. A range whose text
 * is not there any more is left out, since the cell was changed after the search.
 */
export function rangesInShown(found: readonly ValueMatch[], input: string, shown: string): TextRange[] {
  const shift = gapBefore(shown) - gapBefore(input);
  return found
    .filter(({ start, end, text }) => start + shift >= 0 && shown.slice(start + shift, end + shift) === text)
    .map(({ start, end }) => ({ start: start + shift, end: end + shift }));
}

const gapBefore = (text: string): number => text.length - text.trimStart().length;

/**
 * The text as plain text nodes, with each non-empty range wrapped in a `mark`
 * (`find-hit`, plus `find-hit-current` where `emphasized` says so). Ranges must
 * be in order and must not overlap. The text is only ever set as text.
 */
export function markedText(
  text: string,
  ranges: readonly TextRange[],
  emphasized: (index: number) => boolean = () => false,
): Node[] {
  const nodes: Node[] = [];
  let from = 0;
  ranges.forEach((range, index) => {
    if (range.end <= range.start) {
      return;
    }
    if (range.start > from) {
      nodes.push(document.createTextNode(text.slice(from, range.start)));
    }
    const className = emphasized(index) ? 'find-hit find-hit-current' : 'find-hit';
    nodes.push(el('mark', { className, text: text.slice(range.start, range.end) }));
    from = range.end;
  });
  if (from < text.length) {
    nodes.push(document.createTextNode(text.slice(from)));
  }
  return nodes;
}
