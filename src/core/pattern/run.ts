// SPDX-License-Identifier: MIT
/**
 * Finds what a regular expression finds, in the same order and with the same
 * groups as `RegExp`, without trying the same thing at the same place twice:
 * the time grows with the length of the text times the length of the pattern.
 * A pattern that refers back to a group (`(a+)\1`) has no such bound, and
 * neither has the number of matches times what each reads, so the work is
 * counted, and ends in `PatternTooSlow`.
 */
import type { Program, Step } from './program';

/** Thrown when a pattern takes too long on a text. */
export class PatternTooSlow extends Error {
  constructor() {
    super('The pattern takes too long to match');
    this.name = 'PatternTooSlow';
  }
}

/** One match: the matched text, then the text of each group. */
export interface PatternMatch extends ReadonlyArray<string | undefined> {
  readonly 0: string;
  readonly index: number;
  readonly groups?: Readonly<Record<string, string | undefined>> | undefined;
}

/** Steps for one text: a few tenths of a second. */
const MAX_WORK = 20_000_000;
/** Bits of `failed` for one text (32 MB). */
const MAX_MEMO_BITS = 2 ** 28;
const UNSET = -1;
/** What the entries of `later` that are no place to go on start with, less the register. */
const RESTORE = -1;

const WORD_CHAR = /^\w$/;
const LINE_END = /^[\n\r\u2028\u2029]$/;

/** Matches one program against one text. */
export class PatternRun {
  private readonly registers: Int32Array;
  /** Where to go on when a step fails, newest last, in threes: step, position, `path` length; or register, old value. */
  private readonly later: number[] = [];
  /** The places (as numbered by `memoAt`) on the way to the current step: all other places visited have failed. */
  private readonly path: number[] = [];
  private readonly visited: Uint32Array | null;
  private work = 0;

  constructor(
    private readonly program: Program,
    private readonly text: string,
  ) {
    const bits = program.memoSize * (text.length + 1);
    if (bits > MAX_MEMO_BITS) {
      throw new PatternTooSlow();
    }
    this.registers = new Int32Array(program.registerCount);
    this.visited = program.memoSize > 0 ? new Uint32Array(Math.ceil(bits / 32)) : null;
  }

  /** The first match that starts at `from` or later. */
  next(from: number): PatternMatch | null {
    const { registers, later, path, text } = this;
    for (let start = from; start <= text.length; start++) {
      registers.fill(UNSET);
      later.length = 0;
      path.length = 0;
      const end = this.run(0, start);
      if (end !== UNSET) {
        this.forgetPath(0); // these places led to a match, and can again
        return this.found(start, end);
      }
    }
    return null;
  }

  private found(start: number, end: number): PatternMatch {
    const { program, registers, text } = this;
    const texts: Array<string | undefined> = [text.slice(start, end)];
    for (let group = 0; group < program.groupCount; group++) {
      texts.push(registers[2 * group + 1] === UNSET ? undefined : this.groupText(group));
    }
    let groups: Record<string, string | undefined> | undefined;
    if (program.names.size > 0) {
      groups = Object.create(null) as Record<string, string | undefined>;
      for (const [name, indexes] of program.names) {
        const index = indexes.find((group) => texts[group + 1] !== undefined);
        groups[name] = index === undefined ? undefined : texts[index + 1];
      }
    }
    return Object.assign(texts as [string], { index: start, groups });
  }

  private groupText(group: number): string {
    const { registers, text } = this;
    const [a, b] = [registers[2 * group], registers[2 * group + 1]];
    return text.slice(Math.min(a, b), Math.max(a, b)); // a look-behind reads a group from its end
  }

  /** Run from step `at` at `position` to a `match`: the position there, or UNSET. */
  private run(at: number, position: number): number {
    const { registers, later, path, text } = this;
    const { steps } = this.program;
    const bottom = later.length;
    for (;;) {
      this.work += 1;
      if (this.work > MAX_WORK) {
        throw new PatternTooSlow();
      }
      const step = steps[at];
      let ok = true;
      at += 1;
      switch (step.op) {
        case 'char': {
          const index = step.back ? position - 1 : position;
          ok = index >= 0 && index < text.length && step.set.has(text.charCodeAt(index));
          position += step.back ? -1 : 1;
          break;
        }
        case 'split':
          ok = this.visit(step, position);
          if (ok) {
            later.push(step.second, position, path.length);
            at = step.first;
          }
          break;
        case 'jump':
          at = step.to;
          break;
        case 'save':
          this.set(step.register, position);
          break;
        case 'clear':
          for (let register = step.from; register < step.to; register++) {
            this.set(register, UNSET);
          }
          break;
        case 'moved':
          ok = registers[step.register] !== position;
          break;
        case 'edge':
          ok = this.atEdge(step.edge, step.eachLine, position);
          break;
        case 'same': {
          const group = step.groups.find((each) => registers[2 * each + 1] !== UNSET);
          const same = group === undefined ? '' : this.groupText(group);
          const from = step.back ? position - same.length : position;
          this.work += same.length;
          ok = from >= 0 && sameText(text.slice(from, from + same.length), same, step.ignoreCase);
          position = step.back ? from : from + same.length;
          break;
        }
        case 'look':
          ok = this.visit(step, position) && this.look(at, position) !== step.negate;
          at = step.next;
          break;
        case 'match':
          return position;
      }
      if (ok) {
        continue;
      }
      for (;;) {
        if (later.length === bottom) {
          return UNSET;
        }
        const length = later.pop() as number;
        const value = later.pop() as number;
        const target = later.pop() as number;
        if (target >= 0) {
          at = target;
          position = value;
          path.length = length;
          break;
        }
        registers[RESTORE - target] = value;
      }
    }
  }

  /** Whether the steps from `at` match at `position`. The groups they set stay set. */
  private look(at: number, position: number): boolean {
    const { later, path } = this;
    const [entries, places] = [later.length, path.length];
    if (this.run(at, position) === UNSET) {
      path.length = places;
      return false;
    }
    this.forgetPath(places);
    // A look-around is not tried another way later: only what restores registers stays.
    let kept = entries;
    for (let i = entries; i < later.length; i += 3) {
      if (later[i] < 0) {
        later.copyWithin(kept, i, i + 3);
        kept += 3;
      }
    }
    later.length = kept;
    return true;
  }

  private set(register: number, value: number): void {
    this.later.push(RESTORE - register, this.registers[register], 0);
    this.registers[register] = value;
  }

  /** Note that `step` is reached at `position`; false when it was before, and failed. */
  private visit(step: Step & { op: 'split' | 'look' }, position: number): boolean {
    const { visited, registers, path } = this;
    if (!visited) {
      return true;
    }
    let place = position * this.program.memoSize + step.memo;
    this.work += step.to - step.from;
    for (let register = step.from; register < step.to; register++) {
      place += registers[register] === position ? 0 : 1;
    }
    const bit = 1 << (place & 31);
    if ((visited[place >>> 5] & bit) !== 0) {
      return false;
    }
    visited[place >>> 5] |= bit;
    path.push(place);
    return true;
  }

  /** Take the places from `length` on off the path, as not visited. */
  private forgetPath(length: number): void {
    for (const place of this.path.splice(length)) {
      (this.visited as Uint32Array)[place >>> 5] &= ~(1 << (place & 31));
    }
  }

  private atEdge(edge: '^' | '$' | 'b' | 'B', eachLine: boolean, position: number): boolean {
    const { text } = this;
    switch (edge) {
      case '^':
        return position === 0 || (eachLine && LINE_END.test(text[position - 1]));
      case '$':
        return position === text.length || (eachLine && LINE_END.test(text[position]));
      default: {
        const before = position > 0 && WORD_CHAR.test(text[position - 1]);
        const after = position < text.length && WORD_CHAR.test(text[position]);
        return (before !== after) === (edge === 'b');
      }
    }
  }
}

function sameText(a: string, b: string, ignoreCase: boolean): boolean {
  if (a === b || !ignoreCase || a.length !== b.length) {
    return a === b;
  }
  return Array.from(a, (_, i) => i).every((i) => folded(a[i]) === folded(b[i]));
}

/** A character as `RegExp` compares it when upper and lower case are the same. */
function folded(char: string): string {
  const upper = char.toUpperCase();
  return upper.length !== 1 || (char.charCodeAt(0) >= 128 && upper.charCodeAt(0) < 128) ? char : upper;
}
