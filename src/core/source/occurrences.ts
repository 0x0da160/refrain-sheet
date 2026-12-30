// SPDX-License-Identifier: MIT
/// <reference lib="es2022.intl" />
/**
 * Finding the same word elsewhere in a text, for the cursors of
 * Edit > Select (`src/ui/source/cursors.ts`): the word at a place, and the
 * places that have the same characters. A name in code matches only a whole
 * name (`id` is not in `width`). Japanese and Thai, written without spaces,
 * match anywhere.
 */

/**
 * How many cursors a text can have: with these, a key press still takes a
 * fraction of a second. Find and Replace changes any number of places at once.
 */
export const MAX_CURSORS = 10_000;

export interface TextSpan {
  readonly from: number;
  readonly to: number;
}

/** Characters of text written without spaces between its words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}ーｰ]/u;
/** Characters of a word in other text, and of a name in code. */
const WORD = /[\p{L}\p{N}\p{M}_$]/u;

type CharKind = 'word' | 'unspaced' | null;

function kindOf(char: string): CharKind {
  if (char === '') return null;
  return UNSPACED.test(char) ? 'unspaced' : WORD.test(char) ? 'word' : null;
}

/** The whole character that starts at `offset`, or '' at the end. */
function charAt(text: string, offset: number): string {
  const code = text.codePointAt(offset);
  return code === undefined ? '' : String.fromCodePoint(code);
}

/** The whole character that ends at `offset`, or '' at the start. */
function charBefore(text: string, offset: number): string {
  const pair = offset > 1 && /^[\uD800-\uDBFF][\uDC00-\uDFFF]$/.test(text.slice(offset - 2, offset));
  return text.slice(Math.max(0, offset - (pair ? 2 : 1)), offset);
}

// Undefined in Firefox before version 125. Japanese and Thai words come from a
// dictionary, which any locale has.
const segmenter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;

/** The word of `line` that `offset` is in, or at the end of; null where there is none. */
export function wordAt(line: string, offset: number): TextSpan | null {
  const kind = kindOf(charAt(line, offset)) ?? kindOf(charBefore(line, offset));
  if (kind === null) {
    return null;
  }
  let from = offset;
  let to = offset;
  for (let char = charBefore(line, from); kindOf(char) === kind; char = charBefore(line, from)) {
    from -= char.length;
  }
  for (let char = charAt(line, to); kindOf(char) === kind; char = charAt(line, to)) {
    to += char.length;
  }
  if (kind === 'unspaced' && segmenter) {
    const run = line.slice(from, to);
    const at = Math.min(offset - from, run.length - 1);
    const word = segmenter.segment(run).containing(at);
    if (word) {
      return { from: from + word.index, to: from + word.index + word.segment.length };
    }
  }
  return { from, to };
}

/** Whether the stretch from `from` to `to` cuts no word short on the side given. */
const startsWord = (text: string, from: number): boolean =>
  kindOf(charAt(text, from)) !== 'word' || kindOf(charBefore(text, from)) !== 'word';
const endsWord = (text: string, to: number): boolean =>
  kindOf(charBefore(text, to)) !== 'word' || kindOf(charAt(text, to)) !== 'word';

/**
 * The places of `text`, from `start` on, that have the same characters as
 * `like`, none over another. When `like` is whole words, only whole words.
 */
export function* sameAs(text: string, like: TextSpan, start = 0): Generator<TextSpan> {
  const wanted = text.slice(like.from, like.to);
  if (wanted === '') {
    return;
  }
  const whole = startsWord(text, like.from) && endsWord(text, like.to);
  let from = text.indexOf(wanted, start);
  while (from !== -1) {
    const to = from + wanted.length;
    const matches = !whole || (startsWord(text, from) && endsWord(text, to));
    if (matches) {
      yield { from, to };
    }
    from = text.indexOf(wanted, matches ? to : from + 1);
  }
}

/** The next place like `like` after it, going on from the start of the text, that is over none of `taken`; or null. */
export function nextSame(text: string, like: TextSpan, taken: readonly TextSpan[]): TextSpan | null {
  const free = (span: TextSpan): boolean =>
    !taken.some((other) => span.from < other.to && other.from < span.to);
  for (const span of sameAs(text, like, like.to)) {
    if (free(span)) return span;
  }
  for (const span of sameAs(text, like)) {
    if (span.from >= like.from) break;
    if (free(span)) return span;
  }
  return null;
}
