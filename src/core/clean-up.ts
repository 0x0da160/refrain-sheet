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
import { convertWidth, type WidthChange } from './formula/text';
import { compileQuery, MAX_PATTERN_LENGTH, replaceAllInValue } from './search';

// The width conversion lives with the formula engine's text helpers, where
// the ASC and JIS functions share it.
export { convertWidth, type WidthChange };

export type CleanUpTool = 'trim' | 'width' | 'case' | 'lineBreaks' | 'zeroPad' | 'replace';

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

/** A run of line breaks: CR LF, CR and LF are all made of these two characters. */
const LINE_BREAK_RUNS = /[\r\n]+/g;

function isLineBreak(value: string, at: number): boolean {
  const code = value.charCodeAt(at);
  return code === 13 || code === 10;
}

/** `value` with its line breaks (CR LF, CR, or LF) removed at either end and each inner run replaced by `joinWith`. */
export function removeLineBreaks(value: string, joinWith: string): string {
  if (!value.includes('\n') && !value.includes('\r')) {
    return value;
  }
  let start = 0;
  let end = value.length;
  while (start < end && isLineBreak(value, start)) start += 1;
  while (end > start && isLineBreak(value, end - 1)) end -= 1;
  return value.slice(start, end).replace(LINE_BREAK_RUNS, joinWith);
}
