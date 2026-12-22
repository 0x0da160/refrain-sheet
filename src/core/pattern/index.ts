// SPDX-License-Identifier: MIT
/**
 * Regular expressions typed by the user or read from a file, matched in a
 * time that stays short whatever the pattern and the text. `RegExp` can take
 * hours for a short text (`(a+)+b` against a run of `a`), and nothing can
 * interrupt it: a page opened as a file has no worker to run it in. So
 * `RegExp` matches only what `PatternCost` says it does at once, and
 * `PatternRun` matches the rest, with the same results.
 */
import { PatternCost } from './cost';
import { parsePattern, type ParsedPattern } from './parse';
import { compileProgram, type Program } from './program';
import { PatternRun, PatternTooSlow, type PatternMatch } from './run';

export { PatternTooSlow, type PatternMatch };

/** The steps `RegExp` may take for one text, as a power of two: a few milliseconds. */
const MAX_NATIVE_STEPS = 20;
/** Lengths that `RegExp` may match, longest first, are looked for up to this power of two. */
const MAX_LENGTH_POWER = 30;

export class SafePattern {
  private readonly native: RegExp;
  private readonly parsed: ParsedPattern | null;
  /** The length up to which `RegExp` matches a text. */
  private readonly nativeLength: number;
  private program: Program | null | undefined;

  /** Throws what `RegExp` throws when `source` is not a regular expression. */
  constructor(source: string, options: { ignoreCase?: boolean } = {}) {
    const ignoreCase = options.ignoreCase ?? false;
    this.native = new RegExp(source, ignoreCase ? 'gi' : 'g');
    this.parsed = parsePattern(source, ignoreCase);
    this.nativeLength = this.parsed ? longestWithin(new PatternCost(this.parsed.root)) : -1;
  }

  /**
   * Calls `visit` with every match in `text`, in order, as
   * `String.prototype.matchAll` finds them. Throws `PatternTooSlow` when they
   * take too long to find.
   */
  eachMatch(text: string, visit: (match: PatternMatch) => void): void {
    const find = this.finder(text);
    for (let match = find(0); match;) {
      visit(match);
      const from = match.index + Math.max(1, match[0].length);
      match = from <= text.length ? find(from) : null;
    }
  }

  /** Whether `text` has a match. Throws `PatternTooSlow` as `eachMatch` does. */
  test(text: string): boolean {
    return this.finder(text)(0) !== null;
  }

  private finder(text: string): (from: number) => PatternMatch | null {
    const { native } = this;
    if (text.length <= this.nativeLength) {
      return (from) => {
        native.lastIndex = from;
        return native.exec(text) as PatternMatch | null;
      };
    }
    this.program ??= this.parsed && compileProgram(this.parsed);
    if (!this.program) {
      throw new PatternTooSlow();
    }
    const run = new PatternRun(this.program, text);
    return (from) => run.next(from);
  }
}

/** The longest text whose bound is small enough, or -1. */
function longestWithin(cost: PatternCost): number {
  const within = (length: number): boolean => cost.bound(length) <= MAX_NATIVE_STEPS;
  let longest = -1;
  for (let step = 2 ** MAX_LENGTH_POWER; step >= 1; step /= 2) {
    if (within(longest + step)) {
      longest += step;
    }
  }
  return longest;
}
