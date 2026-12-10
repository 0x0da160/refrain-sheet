// SPDX-License-Identifier: MIT
/**
 * The text transforms behind Data > Clean Up Values: trimming spaces, making
 * character widths consistent, changing letter case, removing line breaks
 * inside a value, padding a number with leading zeros, and replacing text.
 *
 * Each tool is a pure function of one cell value, so the command layer can
 * count what a choice would change before anything is written, and apply it
 * as ordinary value edits (on a CSV file those rewrite only the edited
 * fields; every other byte is saved as it was). Nothing here infers types or
 * touches a value the tool does not apply to: a tool that has nothing to do
 * returns the value unchanged.
 */
import { compileQuery, MAX_PATTERN_LENGTH, replaceAllInValue } from './search';

export type CleanUpTool = 'trim' | 'width' | 'case' | 'lineBreaks' | 'zeroPad' | 'replace';

/** What to do with one class of characters: leave it, or make it half-width or full-width. */
export type WidthChange = 'keep' | 'half' | 'full';

export type CleanUpOptions =
  /** Remove whitespace (spaces of any width, tabs, line breaks) before and after the value. */
  | { tool: 'trim' }
  /**
   * `alphanumeric`: Latin letters, digits, ASCII symbols and the space
   * (U+0021–U+007E and U+0020, against U+FF01–U+FF5E and U+3000).
   * `katakana`: katakana and the marks of the half-width katakana block.
   */
  | { tool: 'width'; alphanumeric: WidthChange; katakana: WidthChange }
  | { tool: 'case'; to: 'upper' | 'lower' }
  /** Each run of line breaks inside the value becomes `joinWith`; those at either end are removed. */
  | { tool: 'lineBreaks'; joinWith: 'space' | 'none' }
  /** A value of only the digits 0–9, shorter than `digits`, gets leading zeros up to `digits`. */
  | { tool: 'zeroPad'; digits: number }
  /** Find & Replace's own matching (`src/core/search.ts`), within the chosen cells. */
  | { tool: 'replace'; find: string; replacement: string; matchCase: boolean; regex: boolean };

/** Why options cannot run: an empty or too long search, a pattern that does not compile, or a digit count out of range. */
export type CleanUpError = 'emptyFind' | 'findTooLong' | 'invalidPattern' | 'digitsOutOfRange';

export type Cleaner =
  { ok: true; clean: (value: string) => string } | { ok: false; error: CleanUpError; detail: string };

/** The fewest and most digits zero padding pads to. */
export const MIN_PAD_DIGITS = 1;
export const MAX_PAD_DIGITS = 30;

/** The cleaning function `options` describe, or why they cannot run. */
export function makeCleaner(options: CleanUpOptions): Cleaner {
  switch (options.tool) {
    case 'trim':
      return { ok: true, clean: (value) => value.trim() };
    case 'width': {
      const { alphanumeric, katakana } = options;
      return { ok: true, clean: (value) => convertWidth(value, alphanumeric, katakana) };
    }
    case 'case':
      return {
        ok: true,
        clean: options.to === 'upper' ? (value) => value.toUpperCase() : (value) => value.toLowerCase(),
      };
    case 'lineBreaks': {
      const joinWith = options.joinWith === 'space' ? ' ' : '';
      return { ok: true, clean: (value) => removeLineBreaks(value, joinWith) };
    }
    case 'zeroPad': {
      const { digits } = options;
      if (!Number.isInteger(digits) || digits < MIN_PAD_DIGITS || digits > MAX_PAD_DIGITS) {
        return { ok: false, error: 'digitsOutOfRange', detail: '' };
      }
      return { ok: true, clean: (value) => zeroPad(value, digits) };
    }
    case 'replace': {
      if (options.find.length > MAX_PATTERN_LENGTH) {
        return { ok: false, error: 'findTooLong', detail: String(MAX_PATTERN_LENGTH) };
      }
      const query = compileQuery({ text: options.find, matchCase: options.matchCase, regex: options.regex });
      if (!query.ok) {
        return query.error === 'empty'
          ? { ok: false, error: 'emptyFind', detail: '' }
          : { ok: false, error: 'invalidPattern', detail: query.error };
      }
      const { replacement } = options;
      return { ok: true, clean: (value) => replaceAllInValue(value, query, replacement).value };
    }
  }
}

/** The number of digits in `value` when it is made only of the digits 0–9, else 0. */
export function digitsOnlyLength(value: string): number {
  return /^[0-9]+$/.test(value) ? value.length : 0;
}

/** `value` with leading zeros up to `digits` when it is made only of digits and shorter; otherwise unchanged. */
export function zeroPad(value: string, digits: number): string {
  const length = digitsOnlyLength(value);
  return length > 0 && length < digits ? '0'.repeat(digits - length) + value : value;
}

const LINE_BREAKS_AT_ENDS = /^(?:\r\n|\r|\n)+|(?:\r\n|\r|\n)+$/g;
const LINE_BREAK_RUNS = /(?:\r\n|\r|\n)+/g;

/** `value` with its line breaks (CR LF, CR, or LF) removed at either end and each inner run replaced by `joinWith`. */
export function removeLineBreaks(value: string, joinWith: string): string {
  if (!value.includes('\n') && !value.includes('\r')) {
    return value;
  }
  return value.replace(LINE_BREAKS_AT_ENDS, '').replace(LINE_BREAK_RUNS, joinWith);
}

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
