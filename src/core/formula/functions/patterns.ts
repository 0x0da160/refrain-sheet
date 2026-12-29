// SPDX-License-Identifier: MIT
/**
 * Functions of regular expressions. A pattern from a formula runs through
 * `SafePattern`, so no text and no pattern can keep the app busy: what takes
 * too long is `#NUM!`, as other work beyond a limit is.
 */
import { PatternTooSlow, SafePattern, translatePattern, type PatternMatch } from '../../pattern';
import { booleanValue, type FormulaValue, MAX_TEXT_LENGTH, textValue } from '../value';
import { EACH, type FnArg, type FnContext, type FnResult, functionGroup, type FunctionDef } from './contract';
import { boundedGrid, gridOrScalar, NA_ERR, NUM_ERR, optionalNumber, textOf, VALUE_ERR } from './helpers';
import type { SearchedLine } from './searched-line';

const { defs, def } = functionGroup();

/** Steps for all texts of one formula: about a second. */
const MAX_STEPS = 100_000_000;
/** Of these, the steps of one text that nothing counts, as a power of two. */
const UNCOUNTED_STEPS = 12;
/** Patterns read lately: a column of formulas mostly has one. */
const MAX_KEPT = 16;
const kept = new Map<string, SafePattern | null>();

/** The pattern, or null when it is not one. */
function patternOf(source: string, ignoreCase: boolean): SafePattern | null {
  const key = `${ignoreCase ? 'i' : ''}/${source}`;
  let pattern = kept.get(key);
  if (pattern === undefined) {
    pattern = readPattern(source, ignoreCase);
    if (kept.size >= MAX_KEPT) {
      kept.delete(kept.keys().next().value!);
    }
    kept.set(key, pattern);
  }
  return pattern;
}

function readPattern(source: string, ignoreCase: boolean): SafePattern | null {
  const translated = translatePattern(source);
  if (!translated) {
    return null;
  }
  try {
    return new SafePattern(translated.source, {
      ignoreCase: ignoreCase || translated.ignoreCase,
      eachLine: translated.eachLine,
      nativeSteps: UNCOUNTED_STEPS,
    });
  } catch {
    return null;
  }
}

/** Every match of a pattern, or the first `most`, one after the other. */
type Matches = (most?: number) => PatternMatch[];

/**
 * A function of a text and a pattern, once per cell. The argument at
 * `options` is a number of its own, and the one after it tells whether
 * capital and small letters are the same.
 */
function defOfPattern(
  entry: Pick<FunctionDef, 'name' | 'minArgs' | 'maxArgs' | 'signature' | 'example' | 'dynamic'>,
  caseAt: number,
  work: (text: string, matches: Matches, args: readonly FnArg[]) => FnResult,
): void {
  def({
    ...entry,
    category: 'text',
    perCell: EACH,
    call: (args, ctx) => {
      const [text, source] = [textOf(args[0]), textOf(args[1])];
      if (!text.ok || !source.ok) {
        return text.ok ? (source as { error: FormulaValue }).error : text.error;
      }
      const ignoring = optionalNumber(args, caseAt, 0);
      if (!ignoring.ok) {
        return ignoring.error;
      }
      const isIgnored = Math.trunc(ignoring.n);
      const pattern = [0, 1].includes(isIgnored) ? patternOf(source.s, isIgnored === 1) : null;
      return pattern
        ? counted(pattern, ctx, () => work(text.s, (most) => matchesOf(pattern, text.s, most), args))
        : VALUE_ERR;
    },
  });
}

/** What `work` comes to, or `#NUM!` when the pattern takes too long, here or in the formula as a whole. */
function counted<T>(pattern: SafePattern, ctx: FnContext, work: () => T): T | FormulaValue {
  const before = pattern.steps;
  const spent = ctx.patternSteps ?? 0;
  if (spent > MAX_STEPS) {
    return NUM_ERR;
  }
  try {
    return work();
  } catch (error) {
    if (error instanceof PatternTooSlow) {
      return NUM_ERR;
    }
    throw error;
  } finally {
    ctx.patternSteps = spent + pattern.steps - before;
  }
}

/** The place of the first text of `line`, or with `last` the last, that the pattern in `source` is found in, or -1. */
export function findByPattern(
  line: SearchedLine,
  source: string,
  last: boolean,
  ctx: FnContext,
): number | FormulaValue {
  const pattern = patternOf(source, false);
  return pattern
    ? counted(pattern, ctx, () =>
        line.scan(last, (place) => {
          const value = line.at(place);
          return value.type === 'string' && pattern.test(value.value);
        }),
      )
    : VALUE_ERR;
}

function matchesOf(pattern: SafePattern, text: string, most = Infinity): PatternMatch[] {
  const found: PatternMatch[] = [];
  pattern.eachMatch(text, (match) => {
    found.push(match);
    return found.length < most;
  });
  return found;
}

defOfPattern(
  {
    name: 'REGEXTEST',
    minArgs: 2,
    maxArgs: 3,
    signature: 'REGEXTEST(text, pattern, [case_sensitivity])',
    example: '=REGEXTEST(A1, "^[0-9]{3}-[0-9]{4}$")',
  },
  2,
  (_text, matches) => booleanValue(matches(1).length > 0),
);

defOfPattern(
  {
    name: 'REGEXEXTRACT',
    minArgs: 2,
    maxArgs: 4,
    signature: 'REGEXEXTRACT(text, pattern, [return_mode], [case_sensitivity])',
    example: '=REGEXEXTRACT(A1, "[0-9]+")',
    dynamic: true,
  },
  3,
  (_text, matches, args) => {
    const asked = optionalNumber(args, 2, 0);
    if (!asked.ok) {
      return asked.error;
    }
    const mode = Math.trunc(asked.n);
    if (![0, 1, 2].includes(mode)) {
      return VALUE_ERR;
    }
    const found = matches(mode === 1 ? undefined : 1);
    if (found.length === 0) {
      return NA_ERR;
    }
    if (mode === 0) {
      return textValue(found[0][0]);
    }
    const texts = mode === 1 ? found.map((match) => match[0]) : found[0].slice(1).map((group) => group ?? '');
    // Without a group in the pattern there is none to give.
    return texts.length === 0 ? VALUE_ERR : gridOrScalar(boundedGrid([texts.map(textValue)]));
  },
);

defOfPattern(
  {
    name: 'REGEXREPLACE',
    minArgs: 3,
    maxArgs: 5,
    signature: 'REGEXREPLACE(text, pattern, replacement, [occurrence], [case_sensitivity])',
    example: '=REGEXREPLACE(A1, "([0-9]+)-([0-9]+)", "$2-$1")',
  },
  4,
  (text, matches, args) => {
    const [replacement, asked] = [textOf(args[2]), optionalNumber(args, 3, 0)];
    if (!replacement.ok || !asked.ok) {
      return replacement.ok ? (asked as { error: FormulaValue }).error : replacement.error;
    }
    const occurrence = Math.trunc(asked.n);
    const found = matches(occurrence > 0 ? occurrence : undefined);
    // Counted from the first one, or from the last one with a sign.
    const only = occurrence > 0 ? occurrence - 1 : found.length + occurrence;
    const parts = replacementParts(replacement.s);
    let out = '';
    let from = 0;
    for (const match of occurrence === 0 ? found : found.filter((_, i) => i === only)) {
      out += text.slice(from, match.index);
      for (const part of parts) {
        const piece = typeof part === 'string' ? part : groupText(match, part.group);
        if (piece === null) {
          return VALUE_ERR;
        }
        out += piece;
      }
      from = match.index + match[0].length;
      if (out.length > MAX_TEXT_LENGTH) {
        return VALUE_ERR;
      }
    }
    out += text.slice(from);
    return out.length > MAX_TEXT_LENGTH ? VALUE_ERR : textValue(out);
  },
);

/** The text of a group by its number or its name; null when the pattern has no such group. */
function groupText(match: PatternMatch, group: string): string | null {
  if (/^\d+$/.test(group)) {
    return Number(group) < match.length ? (match[Number(group)] ?? '') : null;
  }
  const { groups = {} } = match;
  return Object.keys(groups).includes(group) ? (groups[group] ?? '') : null;
}

/** A replacement in parts: texts, and groups as `$1`, `${1}`, `$name` and `${name}`. `$$` is a `$`. */
function replacementParts(replacement: string): Array<string | { group: string }> {
  const parts: Array<string | { group: string }> = [];
  let from = 0;
  for (const found of replacement.matchAll(/\$(?:(\$)|(\d{1,2}|[A-Za-z_]\w*)|\{(\w+)\})/g)) {
    parts.push(replacement.slice(from, found.index));
    parts.push(found[1] ?? { group: found[2] ?? found[3] });
    from = found.index + found[0].length;
  }
  parts.push(replacement.slice(from));
  return parts.filter((part) => part !== '');
}

export const PATTERN_FUNCTIONS: readonly FunctionDef[] = defs;
