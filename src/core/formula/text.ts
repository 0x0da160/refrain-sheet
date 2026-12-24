// SPDX-License-Identifier: MIT
/**
 * Unicode-safe text helpers for the string functions.
 *
 * ## The counting unit is the Unicode code point
 *
 * `LEN`, `LEFT`, `RIGHT`, `MID`, `REPLACE`, and the `?` wildcard all count
 * **code points**, not UTF-16 code units and not user-perceived grapheme
 * clusters.
 *
 * - Not UTF-16 units, because those would let `LEFT` cut an emoji in half and
 *   emit a lone surrogate. No function here can ever produce one.
 * - Not grapheme clusters, despite those matching human intuition best,
 *   because the only practical way to segment them is `Intl.Segmenter`, whose
 *   answers follow the host's bundled ICU version. A `.rsf` file must compute
 *   the same values on every machine and in every browser; a formula whose
 *   result depends on the host's Unicode tables would break that. Code points
 *   are fixed by the Unicode encoding itself and never change.
 *
 * What this means in practice:
 *
 * | Text                    | `LEN` | Why                                      |
 * | ----------------------- | ----- | ---------------------------------------- |
 * | `"日本語"`               | 3     | three ideographs                         |
 * | `"🍎"`                   | 1     | one code point (two UTF-16 units)        |
 * | `"é"` precomposed       | 1     | U+00E9                                   |
 * | `"é"` as `e` + U+0301   | 2     | base plus combining acute                |
 * | `"👨‍👩‍👧"` family emoji  | 5     | three people plus two zero-width joiners |
 *
 * The last two rows are where code points and human perception part company.
 * They are covered by tests so the behaviour is pinned, not accidental.
 */

import { MAX_TEXT_LENGTH } from './value';

/**
 * Split text into code points. `Array.from` iterates a string by code point,
 * so surrogate pairs stay together.
 */
export function toCodePoints(text: string): string[] {
  return Array.from(text);
}

/** Length in code points. */
export function codePointLength(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    n += 1;
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1; // a surrogate pair is one code point
      }
    }
  }
  return n;
}

/**
 * `count` code points of `text` starting at 0-based code-point index `start`.
 * Out-of-range requests clamp to the available text rather than erroring —
 * `MID("abc", 2, 100)` is `"bc"`, matching conventional spreadsheets.
 */
export function sliceCodePoints(text: string, start: number, count: number): string {
  if (count <= 0 || start < 0) {
    return '';
  }
  const points = toCodePoints(text);
  return points.slice(start, start + count).join('');
}

/** The last `count` code points of `text`. */
export function lastCodePoints(text: string, count: number): string {
  if (count <= 0) {
    return '';
  }
  const points = toCodePoints(text);
  return count >= points.length ? text : points.slice(points.length - count).join('');
}

/**
 * The whitespace policy for `TRIM`: remove leading and trailing whitespace,
 * and collapse each internal run of **spaces** to a single space.
 *
 * "Whitespace" for the outer trim is JavaScript's `String.prototype.trim` set
 * (which includes Unicode space separators, tab, and line terminators). The
 * internal collapse is deliberately restricted to the ASCII space `U+0020`:
 * collapsing runs that contain a newline would silently destroy the multi-line
 * cell content this application supports, so `TRIM` never removes or merges a
 * line break. Ideographic space `U+3000` is likewise preserved internally,
 * because in Japanese text it is content, not padding.
 */
export function trimText(text: string): string {
  return text.trim().replace(/ {2,}/g, ' ');
}

/**
 * Guard a produced string against the documented output cap. Returns null when
 * the text is too long, which callers turn into `#VALUE!` so a formula such as
 * a deeply nested `SUBSTITUTE` cannot grow a cell without bound.
 */
export function boundedText(text: string): string | null {
  return text.length > MAX_TEXT_LENGTH ? null : text;
}

/**
 * Replace occurrences of `search` in `text` with `replacement`.
 *
 * With `instance` omitted every occurrence is replaced; with `instance` set to
 * `n` only the `n`-th (1-based) is. Scanning is a plain `indexOf` loop, so the
 * search text is matched literally — it is never compiled as a pattern.
 *
 * An empty `search` matches nothing and the text is returned unchanged, which
 * is what stops an empty needle from inserting the replacement between every
 * character (and, with a non-empty replacement, growing without bound).
 */
export function substituteText(
  text: string,
  search: string,
  replacement: string,
  instance?: number,
): string | null {
  if (search === '') {
    return text;
  }
  let out = '';
  let from = 0;
  let seen = 0;
  for (;;) {
    const at = text.indexOf(search, from);
    if (at < 0) {
      break;
    }
    seen += 1;
    if (instance === undefined || seen === instance) {
      out += text.slice(from, at) + replacement;
    } else {
      out += text.slice(from, at + search.length);
    }
    from = at + search.length;
    if (instance !== undefined && seen === instance) {
      break;
    }
    if (out.length > MAX_TEXT_LENGTH) {
      return null;
    }
  }
  return boundedText(out + text.slice(from));
}

// ---------------------------------------------------------------------------
// Character width
// ---------------------------------------------------------------------------

/** What to do with one class of characters: leave it, or make it half-width or full-width. */
export type WidthChange = 'keep' | 'half' | 'full';

/**
 * The half-width katakana block (U+FF61–U+FF9F) in order, as full-width
 * characters: the marks 。「」、・, the kana, the long vowel mark, and the
 * two sound marks.
 */
const FULL_FOR_HALF_KANA =
  '。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン゛゜';
const HALF_KANA_FIRST = 0xff61;
const HALF_VOICED_MARK = 0xff9e;
const HALF_SEMI_VOICED_MARK = 0xff9f;

/** Half-width kana that take the voiced mark ﾞ, and the full-width character they make with it. */
const VOICED: ReadonlyMap<string, string> = new Map([
  ...[...'カキクケコサシスセソタチツテトハヒフヘホ'].map(
    (kana) => [kana, String.fromCharCode(kana.charCodeAt(0) + 1)] as const,
  ),
  ['ウ', 'ヴ'],
]);

/** Half-width kana that take the semi-voiced mark ﾟ, and the full-width character they make with it. */
const SEMI_VOICED: ReadonlyMap<string, string> = new Map(
  [...'ハヒフヘホ'].map((kana) => [kana, String.fromCharCode(kana.charCodeAt(0) + 2)] as const),
);

/**
 * Full-width characters with a half-width form, and that form. The marks
 * 。「」、 are left out: in Japanese text they are punctuation, not part of a
 * katakana word, so making katakana half-width keeps them.
 */
const HALF_FOR_FULL_KANA: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  [...FULL_FOR_HALF_KANA].forEach((full, i) => {
    if (!'。「」、'.includes(full)) {
      map.set(full, String.fromCharCode(HALF_KANA_FIRST + i));
    }
  });
  const half = (full: string): string => map.get(full)!;
  for (const [base, voiced] of VOICED) {
    map.set(voiced, half(base) + String.fromCharCode(HALF_VOICED_MARK));
  }
  for (const [base, semi] of SEMI_VOICED) {
    map.set(semi, half(base) + String.fromCharCode(HALF_SEMI_VOICED_MARK));
  }
  return map;
})();

/**
 * `value` with Latin letters, digits, ASCII symbols and spaces made half- or
 * full-width (`alphanumeric`), and katakana made full- or half-width
 * (`katakana`). Every other character is kept. A half-width kana followed by
 * its sound mark becomes the one full-width character (ｶﾞ → ガ); the
 * reverse splits it (ガ → ｶﾞ).
 *
 * Shared by Data > Clean Up Values (`src/core/clean-up.ts`) and the `ASC` /
 * `JIS` functions, so a formula and the menu make the same text. The table
 * is fixed here rather than asked of the host, so the result is the same on
 * every machine.
 */
export function convertWidth(value: string, alphanumeric: WidthChange, katakana: WidthChange): string {
  let out = '';
  let changed = false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    let next: string | null = null;
    if (alphanumeric === 'half') {
      if (code >= 0xff01 && code <= 0xff5e) {
        next = String.fromCharCode(code - 0xfee0);
      } else if (code === 0x3000) {
        next = ' ';
      }
    } else if (alphanumeric === 'full') {
      if (code >= 0x21 && code <= 0x7e) {
        next = String.fromCharCode(code + 0xfee0);
      } else if (code === 0x20) {
        next = '　';
      }
    }
    if (next === null && katakana === 'full' && code >= HALF_KANA_FIRST && code <= HALF_SEMI_VOICED_MARK) {
      next = FULL_FOR_HALF_KANA[code - HALF_KANA_FIRST];
      const mark = value.charCodeAt(i + 1);
      const combined =
        mark === HALF_VOICED_MARK
          ? VOICED.get(next)
          : mark === HALF_SEMI_VOICED_MARK
            ? SEMI_VOICED.get(next)
            : undefined;
      if (combined) {
        next = combined;
        i += 1;
      }
    } else if (next === null && katakana === 'half') {
      next = HALF_FOR_FULL_KANA.get(value[i]) ?? null;
    }
    if (next === null) {
      out += value[i];
    } else {
      out += next;
      changed = true;
    }
  }
  return changed ? out : value;
}

// ---------------------------------------------------------------------------
// Splitting
// ---------------------------------------------------------------------------

/**
 * `text` with each code point lower-cased where that keeps its UTF-16
 * length, so a position in the result is the same position in `text`. The
 * few characters whose lower case is longer (`İ`) are left as they are.
 */
function foldKeepingLength(text: string): string {
  let out = '';
  for (const ch of text) {
    const lower = ch.toLowerCase();
    out += lower.length === ch.length ? lower : ch;
  }
  return out;
}

/**
 * Where any of `delimiters` occurs in `text`, left to right, as the start
 * and end of each; an empty delimiter is ignored. Where two are found at the
 * same position the longer one is used.
 *
 * Matching is literal — a delimiter is never compiled as a pattern — and
 * `ignoreCase` compares a locale-independent lower case of both sides. Each
 * delimiter's search moves only forward through the text, so the work is
 * bounded by the text's length times the number of delimiters.
 */
export function findDelimiters(
  text: string,
  delimiters: readonly string[],
  ignoreCase: boolean,
): Array<readonly [start: number, end: number]> {
  const subject = ignoreCase ? foldKeepingLength(text) : text;
  const needles = ignoreCase ? delimiters.map(foldKeepingLength) : delimiters;
  // An empty delimiter would match everywhere without moving on: never used.
  const next = needles.map((needle) => (needle === '' ? -1 : subject.indexOf(needle)));
  const found: Array<readonly [number, number]> = [];
  let from = 0;
  for (;;) {
    let best = -1;
    for (let k = 0; k < needles.length; k++) {
      if (next[k] !== -1 && next[k] < from) {
        next[k] = subject.indexOf(needles[k], from);
      }
      if (next[k] === -1) {
        continue;
      }
      if (
        best === -1 ||
        next[k] < next[best] ||
        (next[k] === next[best] && needles[k].length > needles[best].length)
      ) {
        best = k;
      }
    }
    if (best === -1) {
      return found;
    }
    from = next[best] + needles[best].length;
    found.push([next[best], from]);
  }
}

/**
 * `text` cut at every place {@link findDelimiters} finds. The pieces between
 * them are returned in order, including empty ones, so n delimiters found
 * make n + 1 pieces.
 */
export function splitText(text: string, delimiters: readonly string[], ignoreCase: boolean): string[] {
  const pieces: string[] = [];
  let from = 0;
  for (const [start, end] of findDelimiters(text, delimiters, ignoreCase)) {
    pieces.push(text.slice(from, start));
    from = end;
  }
  pieces.push(text.slice(from));
  return pieces;
}

// ---------------------------------------------------------------------------
// Finding
// ---------------------------------------------------------------------------

/** The UTF-16 offset of the code point at 0-based position `index`, or -1 past the end of `text`. */
function offsetOf(text: string, index: number): number {
  let offset = 0;
  for (let i = 0; i < index; i++) {
    if (offset >= text.length) {
      return -1;
    }
    offset += text.codePointAt(offset)! > 0xffff ? 2 : 1;
  }
  return offset;
}

/**
 * Where `find` first occurs in `text`, from the code point at `from` on, as
 * a 0-based code-point position; -1 when it does not. Empty text is found
 * where the search starts, the end of `text` included.
 */
export function findText(text: string, find: string, from: number, ignoreCase: boolean): number {
  const start = offsetOf(text, from);
  if (start === -1) {
    return -1;
  }
  const at = ignoreCase
    ? foldKeepingLength(text).indexOf(foldKeepingLength(find), start)
    : text.indexOf(find, start);
  return at === -1 ? -1 : codePointLength(text.slice(0, at));
}

// ---------------------------------------------------------------------------
// Bytes
// ---------------------------------------------------------------------------

/**
 * How many bytes a character takes where Japanese text is stored with one or
 * two bytes a character: letters, digits and half-width katakana one, the
 * rest two for each UTF-16 unit.
 */
function byteWidth(ch: string): number {
  const code = ch.codePointAt(0)!;
  return code <= 0xff || (code >= HALF_KANA_FIRST && code <= HALF_SEMI_VOICED_MARK) ? 1 : 2 * ch.length;
}

export function byteLength(text: string): number {
  let bytes = 0;
  for (const ch of text) {
    bytes += byteWidth(ch);
  }
  return bytes;
}

/**
 * `count` bytes of `text` from the 0-based byte `start` on. Each byte of a
 * character that is cut is a space, so the result is as long as asked for.
 */
export function sliceBytes(text: string, start: number, count: number): string {
  const end = start + count;
  let out = '';
  let at = 0;
  for (const ch of text) {
    const next = at + byteWidth(ch);
    if (at >= start && next <= end) {
      out += ch;
    } else {
      out += ' '.repeat(Math.max(0, Math.min(next, end) - Math.max(at, start)));
    }
    at = next;
    if (at >= end) {
      break;
    }
  }
  return out;
}
