// SPDX-License-Identifier: MIT
/**
 * Criteria parsing and matching for the conditional-aggregation functions
 * (`COUNTIF`, `COUNTIFS`, `SUMIF`, `SUMIFS`, `AVERAGEIF`, `AVERAGEIFS`).
 *
 * ## Criteria grammar
 *
 * A criterion is an ordinary formula value. When it is **not** text it means
 * "equal to this value"; a blank cell given as the criterion means 0. When it
 * *is* text it is parsed as:
 *
 *   criterion := [ '=' | '<>' | '>=' | '<=' | '>' | '<' ] operand
 *
 * with no operator meaning `=`. Whitespace around the operand is significant
 * for text comparison and ignored when the operand parses as a number.
 *
 * | Written      | Means                                                   |
 * | ------------ | ------------------------------------------------------- |
 * | `"apple"`    | equal to `apple` (case-insensitive, wildcards active)   |
 * | `"=apple"`   | the same                                                |
 * | `"<>apple"`  | not equal to `apple`                                    |
 * | `">10"`      | numerically greater than 10                             |
 * | `">=10"`     | numerically greater than or equal to 10                 |
 * | `"<5"`       | numerically less than 5                                 |
 * | `"<=5"`      | numerically less than or equal to 5                     |
 * | `"*text*"`   | text containing `text`                                  |
 * | `"?"`        | text of exactly one code point                          |
 * | `"TRUE"`     | the value TRUE (and so for `FALSE`)                     |
 * | `"#N/A"`     | the error #N/A (and so for the others)                  |
 * | `">2026-1-5"`| later than that day; numbers and dates are read as `VALUE` reads them |
 * | `""`         | blank cells, and cells with an empty text               |
 * | `"="`        | blank cells alone                                       |
 * | `"<>"`       | cells that are not blank                                |
 *
 * ## Type rules
 *
 * A criterion only ever matches cells of a compatible kind, which is what
 * keeps `">10"` from matching the text `"zebra"`:
 *
 * - An **ordering** comparison (`<`, `<=`, `>`, `>=`) with a numeric operand
 *   matches only numeric cells; with a text operand it matches only text
 *   cells, ordered case-insensitively by code unit.
 * - `=` with a numeric operand matches the cells with that number, and text
 *   that reads as it (`"5"` in a cell matches 5). `TRUE` and `FALSE` match
 *   that value and the word, never 1 and 0. An error's code matches that error.
 *   Any other text matches text cells; with a wildcard in it too, so `"*"`
 *   leaves out numbers.
 * - `<>` matches every cell that `=` does not, blanks and errors included.
 * - An error in a cell is a value like the others here. It stops no function:
 *   `COUNTIF(A1:A9, ">0")` counts the numbers around it.
 *
 * ## Wildcards
 *
 * `*` matches any run of code points including none; `?` matches exactly one
 * code point. A literal `*`, `?`, or `~` is written `~*`, `~?`, `~~`. A
 * trailing lone `~` is a literal tilde.
 *
 * Matching is a hand-written two-pointer scan with single-star backtracking —
 * **never a regular expression**. Its worst case is O(pattern × subject) with
 * no backtracking blow-up, so a hostile pattern such as `"*a*a*a*a*a*b"` costs
 * time proportional to the product of the two lengths and nothing worse.
 * Criteria are additionally capped at {@link MAX_CRITERIA_LENGTH} code units.
 */

import { momentFromText, numberFromText } from './text-number';
import { coerceToText, ERROR_CODES, foldCase, MAX_CRITERIA_LENGTH, type FormulaValue } from './value';

/** The comparison a criterion performs. */
type CriteriaOp = '=' | '<>' | '>' | '>=' | '<' | '<=';

/**
 * A parsed criterion, ready to test many cells. Parsing happens once per
 * criteria argument, never once per cell.
 */
export interface Criterion {
  readonly op: CriteriaOp;
  /**
   * What the operand is: a number, `TRUE` or `FALSE`, an error's code, a text
   * with wildcards or without, or nothing (`""`; `blank` for `"="` and
   * `"<>"`, which an empty text is not).
   */
  readonly kind: 'number' | 'date' | 'boolean' | 'error' | 'wildcard' | 'text' | 'nothing' | 'blank';
  /**
   * The number or the serial of the date, or 1 and 0 for `TRUE` and `FALSE`; 0
   * for the others. Beside a comparison in order, it is the last number that
   * still counts as the one written ({@link SameNumbers}).
   */
  readonly number: number;
  /** The numbers that are equal to that one. */
  readonly same: SameNumbers;
  /** Text operand exactly as written after the operator. */
  readonly text: string;
  /** Case-folded operand, for text comparison, without the `~` of a literal `*`, `?` or `~`. */
  readonly folded: string;
  /** Compiled wildcard pattern, or null when the operand holds no wildcard. */
  readonly wildcard: WildcardPattern | null;
}

/** All numbers from `low` to `high`, which are one to 15 digits. */
export interface SameNumbers {
  readonly low: number;
  readonly high: number;
}

/**
 * The numbers that are the same as `value` to 15 digits, as `=` and `<` have
 * it, too (`sameNumber`). A cell can have more digits than the text of a
 * criterion made of it, and `COUNTIF(A1:A9,">"&A1)` is not to count `A1`.
 */
function sameNumbers(value: number): SameNumbers {
  if (value === 0 || (Math.abs(value) >= 1e15 && Number.isSafeInteger(value))) {
    return { low: value, high: value }; // a whole number is the same to its last digit
  }
  const written = Math.abs(value).toExponential(14);
  const decimal = Number(written);
  const place = Number(written.slice(written.indexOf('e') + 1)) - 14;
  // Half of the last digit; under a power of ten the numbers have one more. A little less, for the rounding.
  const half = 0.499 * 10 ** place;
  const down = decimal - (/^10*\.?0*e/.test(written) ? half / 10 : half);
  const up = decimal + half;
  return value > 0 ? { low: down, high: up } : { low: -up, high: -down };
}

/** Parsing outcome; a criterion longer than the documented cap is refused. */
export type CriterionResult = { ok: true; criterion: Criterion } | { ok: false };

/** Parse a criterion value per the grammar above. */
export function parseCriterion(value: FormulaValue): CriterionResult {
  if (value.type === 'error') {
    return { ok: false };
  }
  // A criterion that is a blank cell is 0, not "a blank cell".
  const src = value.type === 'empty' ? '0' : (coerceToText(value) ?? '');
  if (src.length > MAX_CRITERIA_LENGTH) {
    return { ok: false };
  }
  let op: CriteriaOp = '=';
  let rest = src;
  // Longest operators first so `<=` and `<>` are not read as a bare `<`.
  for (const candidate of ['<>', '<=', '>=', '=', '<', '>'] as const) {
    if (src.startsWith(candidate)) {
      op = candidate;
      rest = src.slice(candidate.length);
      break;
    }
  }
  const number = value.type === 'number' ? value.value : numberFromText(rest);
  const date = number === null ? momentFromText(rest) : null;
  const wildcards = op === '=' || op === '<>';
  const wildcard = wildcards ? compileWildcard(rest) : null;
  const folded = foldCase(wildcards && !wildcard ? unescapeWildcard(rest) : rest);
  const kind =
    number !== null ? 'number' : date !== null ? 'date' : kindOfText(src, op, folded, wildcard !== null);
  const operand = number ?? date ?? (folded === 'true' ? 1 : 0);
  const same = sameNumbers(operand);
  const last = op === '<' || op === '>=' ? same.low : op === '>' || op === '<=' ? same.high : operand;
  return { ok: true, criterion: { op, kind, number: last, same, text: rest, folded, wildcard } };
}

/** What an operand is that is neither a number nor a date. */
function kindOfText(src: string, op: CriteriaOp, folded: string, wildcard: boolean): Criterion['kind'] {
  if (folded === '') {
    return src === '' ? 'nothing' : op === '=' || op === '<>' ? 'blank' : 'text';
  }
  if (folded === 'true' || folded === 'false') {
    return 'boolean';
  }
  if ((ERROR_CODES as readonly string[]).includes(folded.toUpperCase())) {
    return 'error';
  }
  return wildcard ? 'wildcard' : 'text';
}

/** Test one cell value against a parsed criterion. */
export function matchesCriterion(value: FormulaValue, criterion: Criterion): boolean {
  switch (criterion.op) {
    case '=':
      return equalityMatch(value, criterion);
    case '<>':
      return !equalityMatch(value, criterion);
    default:
      return orderingMatch(value, criterion);
  }
}

function equalityMatch(value: FormulaValue, criterion: Criterion): boolean {
  const text = value.type === 'string' ? value.value : null;
  switch (criterion.kind) {
    case 'blank':
      return value.type === 'empty';
    case 'nothing':
      return value.type === 'empty' || text === '';
    case 'number':
      return isSame(
        value.type === 'number' ? value.value : text === null ? null : numberFromText(text),
        criterion,
      );
    case 'date':
      return isSame(numberBeside(value, criterion), criterion);
    case 'boolean':
      return value.type === 'boolean'
        ? Number(value.value) === criterion.number
        : text !== null && foldCase(text) === criterion.folded;
    case 'error':
      return value.type === 'error' && foldCase(value.code) === criterion.folded;
    case 'wildcard':
      return text !== null && criterion.wildcard !== null && matchWildcard(criterion.wildcard, text);
    case 'text':
      return text !== null && foldCase(text) === criterion.folded;
  }
}

const isSame = (number: number | null, { same }: Criterion): boolean =>
  number !== null && number >= same.low && number <= same.high;

/**
 * The number a cell is in order with a number or a date: its own, and beside a
 * date also the one its text names, because a date typed into a cell is kept
 * as text here.
 */
function numberBeside(value: FormulaValue, criterion: Criterion): number | null {
  if (value.type === 'string') {
    return criterion.kind === 'date' ? momentFromText(value.value) : null;
  }
  return value.type === 'number' ? value.value : null;
}

function orderingMatch(value: FormulaValue, criterion: Criterion): boolean {
  if (criterion.kind === 'number' || criterion.kind === 'date') {
    const n = numberBeside(value, criterion);
    return n !== null && compare(criterion.op, n < criterion.number ? -1 : n > criterion.number ? 1 : 0);
  }
  if (value.type !== 'string' || value.value === '') {
    return false; // a text criterion orders only against text cells
  }
  const a = foldCase(value.value);
  const b = criterion.folded;
  return compare(criterion.op, a < b ? -1 : a > b ? 1 : 0);
}

function compare(op: CriteriaOp, cmp: number): boolean {
  switch (op) {
    case '>':
      return cmp > 0;
    case '>=':
      return cmp >= 0;
    case '<':
      return cmp < 0;
    case '<=':
      return cmp <= 0;
    case '=':
      return cmp === 0;
    case '<>':
      return cmp !== 0;
  }
}

// ---------------------------------------------------------------------------
// Wildcards
// ---------------------------------------------------------------------------

/** What one compiled pattern symbol matches. */
const enum WildcardKind {
  /** Exactly this code point (already case-folded). */
  Literal = 0,
  /** Any one code point (`?`). */
  Any = 1,
  /** Any run of code points, including none (`*`). */
  Run = 2,
}

/**
 * A compiled wildcard pattern: one entry per code point, each tagged with what
 * it matches. Storing the kind separately from the character is what keeps an
 * **escaped** `~*` — a literal asterisk — from being treated as a wildcard
 * when the pattern is matched.
 *
 * Compiling once means the escape rules and case folding are applied once per
 * criteria argument rather than once per scanned cell.
 */
export interface WildcardPattern {
  /** Case-folded code points; meaningless for non-literal entries. */
  readonly chars: readonly string[];
  /** Parallel to {@link chars}: what each entry matches. */
  readonly kinds: readonly WildcardKind[];
}

/**
 * Compile wildcard syntax, or return null when the text holds no *active*
 * wildcard (so the caller can use plain equality, which is cheaper and is what
 * makes `"a~*b"` compare literally against `a*b`).
 */
export function compileWildcard(source: string): WildcardPattern | null {
  if (!/[*?~]/.test(source)) {
    return null;
  }
  const outChars: string[] = [];
  const outKinds: WildcardKind[] = [];
  let active = false;
  const chars = Array.from(source); // code points, never half a surrogate pair
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '~') {
      const next = chars[i + 1];
      if (next === '*' || next === '?' || next === '~') {
        // An escaped wildcard is a literal character, and must stay one when
        // the pattern is matched.
        outChars.push(foldCase(next));
        outKinds.push(WildcardKind.Literal);
        i += 1;
        continue;
      }
      outChars.push('~'); // a tilde before anything else is a literal tilde
      outKinds.push(WildcardKind.Literal);
      continue;
    }
    if (ch === '*' || ch === '?') {
      outChars.push(ch);
      outKinds.push(ch === '*' ? WildcardKind.Run : WildcardKind.Any);
      active = true;
      continue;
    }
    outChars.push(foldCase(ch));
    outKinds.push(WildcardKind.Literal);
  }
  if (!active) {
    return null; // only escapes, e.g. "a~*b" — compare as the literal "a*b"
  }
  return { chars: outChars, kinds: outKinds };
}

/** The literal text a pattern with no active wildcard reduces to. */
export function unescapeWildcard(source: string): string {
  if (!source.includes('~')) {
    return source;
  }
  let out = '';
  const chars = Array.from(source);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '~') {
      const next = chars[i + 1];
      if (next === '*' || next === '?' || next === '~') {
        out += next;
        i += 1;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

/**
 * Match `subject` against a compiled pattern, case-insensitively.
 *
 * The algorithm is the classic two-pointer wildcard scan: literals and `?`
 * advance both pointers, and `*` records a backtrack point that is retried one
 * code point later on failure. Only the *most recent* `*` is remembered, which
 * is what bounds the work at O(subject × pattern) and makes exponential
 * backtracking structurally impossible — unlike a regular expression built
 * from user input.
 */
export function matchWildcard(pattern: WildcardPattern, subject: string): boolean {
  const text = Array.from(foldCase(subject));
  const { chars, kinds } = pattern;
  const length = kinds.length;
  let ti = 0;
  let pi = 0;
  let starPi = -1;
  let starTi = 0;
  while (ti < text.length) {
    if (pi < length) {
      const kind = kinds[pi];
      if (kind === WildcardKind.Any || (kind === WildcardKind.Literal && chars[pi] === text[ti])) {
        ti += 1;
        pi += 1;
        continue;
      }
      if (kind === WildcardKind.Run) {
        starPi = pi;
        starTi = ti;
        pi += 1;
        continue;
      }
    }
    if (starPi >= 0) {
      // Backtrack: let the last `*` swallow one more code point. Only the most
      // recent one is remembered, which bounds the work at O(text x pattern).
      pi = starPi + 1;
      starTi += 1;
      ti = starTi;
      continue;
    }
    return false;
  }
  while (pi < length && kinds[pi] === WildcardKind.Run) {
    pi += 1;
  }
  return pi === length;
}

/**
 * Where a compiled pattern first matches in `subject` at or after the code
 * point `from`, case-insensitively, as a 0-based code-point position; -1 when
 * it does not. The pattern may stop before the text does.
 *
 * The parts between the `*`s are looked for one after the other. Once the
 * first is found, a later place for it cannot help the others, so nothing is
 * tried twice and the work is bounded as {@link matchWildcard}'s is.
 */
export function findWildcard(pattern: WildcardPattern, subject: string, from: number): number {
  const text = Array.from(subject, foldCase);
  const { chars, kinds } = pattern;
  let first = -1;
  let at = from;
  for (let start = 0; start <= kinds.length;) {
    let end = start;
    while (end < kinds.length && kinds[end] !== WildcardKind.Run) {
      end += 1;
    }
    const matchesAt = (position: number): boolean => {
      for (let i = start; i < end; i++) {
        if (kinds[i] === WildcardKind.Literal && chars[i] !== text[position + i - start]) {
          return false;
        }
      }
      return true;
    };
    const last = text.length - (end - start);
    while (at <= last && !matchesAt(at)) {
      at += 1;
    }
    if (at > last) {
      return -1;
    }
    first = first === -1 ? at : first;
    at += end - start;
    start = end + 1;
  }
  return first;
}
