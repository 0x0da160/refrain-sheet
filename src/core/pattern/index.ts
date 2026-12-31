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

export { translatePattern } from './dialect';
export { PatternTooSlow, type PatternMatch };

/** The steps `RegExp` may take for one text, as a power of two: a few milliseconds. */
const MAX_NATIVE_STEPS = 20;
/** The steps of a text that takes no time worth measuring: a few microseconds. */
const MAX_QUICK_STEPS = 12;
/** Lengths that `RegExp` may match, longest first, are looked for up to this power of two. */
const MAX_LENGTH_POWER = 30;

interface PatternOptions {
  ignoreCase?: boolean;
  /** `^` and `$` are the start and the end of each line. */
  eachLine?: boolean;
  /** The steps `RegExp` may take for one text, as a power of two, where there are very many texts. */
  nativeSteps?: number;
}

export class SafePattern {
  /** About how many steps matching has taken, all texts together. */
  steps = 0;
  private readonly native: RegExp;
  private readonly parsed: ParsedPattern | null;
  /** The length up to which `RegExp` matches a text, and up to which it does so in no time worth measuring. */
  private readonly nativeLength: number;
  readonly quickLength: number;
  private program: Program | null | undefined;

  /** Throws what `RegExp` throws when `source` is not a regular expression. */
  constructor(source: string, options: PatternOptions = {}) {
    const flags = `${options.ignoreCase ? 'i' : ''}${options.eachLine ? 'm' : ''}`;
    this.native = new RegExp(source, `g${flags}`);
    this.parsed = parsePattern(source, flags);
    const cost = this.parsed && new PatternCost(this.parsed.root);
    this.nativeLength = longestWithin(cost, options.nativeSteps ?? MAX_NATIVE_STEPS);
    this.quickLength = Math.min(this.nativeLength, longestWithin(cost, MAX_QUICK_STEPS));
  }

  /**
   * Calls `visit` with every match in `text`, in order, as
   * `String.prototype.matchAll` finds them, until it returns false. Throws
   * `PatternTooSlow` when they take too long to find.
   */
  eachMatch(text: string, visit: (match: PatternMatch) => unknown): void {
    const find = this.finder(text);
    for (let match = find(0); match;) {
      if (visit(match) === false) {
        return;
      }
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
    this.steps += text.length + 1;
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
    return (from) => {
      const before = run.work;
      try {
        return run.next(from);
      } finally {
        this.steps += run.work - before;
      }
    };
  }
}

/** The longest text whose bound is small enough, or -1. */
function longestWithin(cost: PatternCost | null, steps: number): number {
  const within = (length: number): boolean => cost !== null && cost.bound(length) <= steps;
  let longest = -1;
  for (let step = 2 ** MAX_LENGTH_POWER; step >= 1; step /= 2) {
    if (within(longest + step)) {
      longest += step;
    }
  }
  return longest;
}
