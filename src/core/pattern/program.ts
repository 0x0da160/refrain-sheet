// SPDX-License-Identifier: MIT
/**
 * A parsed pattern as a list of steps for `run.ts`: match a character, or go
 * on in one of two places and come back to the other if that fails. A counted
 * repeat is written out as often as it says, so `a{2,4}` is `aa(?:a(?:a)?)?`.
 */
import type { CharSet, ParsedPattern, PatternNode } from './parse';

export type Step =
  /** Match one character of `set`, then move by one: back, in a look-behind. */
  | { op: 'char'; set: CharSet; back: boolean }
  /** Go on at `first`; when that fails, at `second`. */
  | { op: 'split'; first: number; second: number; memo: number; from: number; to: number }
  | { op: 'jump'; to: number }
  /** Keep the position in register `register`. */
  | { op: 'save'; register: number }
  /** The registers from (included), to (excluded) have no value. */
  | { op: 'clear'; from: number; to: number }
  /** Fail unless the position moved since it was kept in `register`. */
  | { op: 'moved'; register: number }
  | { op: 'edge'; edge: '^' | '$' | 'b' | 'B'; eachLine: boolean }
  /** Match the text of the first of `groups` that has one, or nothing. */
  | { op: 'same'; groups: readonly number[]; ignoreCase: boolean; back: boolean }
  /** Run the steps after this one up to their `match`, then go on at `next` from the same position. */
  | { op: 'look'; negate: boolean; next: number; memo: number; from: number; to: number }
  | { op: 'match' };

export interface Program {
  readonly steps: readonly Step[];
  readonly groupCount: number;
  readonly names: ReadonlyMap<string, readonly number[]>;
  /** Group g opens in register 2g and closes in 2g + 1; the positions of `moved` come after them. */
  readonly registerCount: number;
  /**
   * How many numbers `memo` uses. Where a match goes on at one position does
   * not depend on how it got there, so a place that failed once fails again:
   * a `split` or `look` is numbered from `memo`, plus how many of the
   * registers from `from` to `to` hold another position than the current one.
   * 0 when that is not so, because the pattern refers back to a group.
   */
  readonly memoSize: number;
}

/** A pattern of 1,024 characters fits many times; counted repeats inside each other can multiply past it. */
const MAX_STEPS = 100_000;

/** The steps of `parsed`, or null when there are too many. */
export function compileProgram(parsed: ParsedPattern): Program | null {
  return new Compiler(parsed).program();
}

class Compiler {
  private readonly steps: Step[] = [];
  private memoSize = 0;
  private registerCount: number;
  /** The registers of `moved` around the current step, within the innermost look-around. */
  private from: number;
  private to: number;
  private back = false;

  constructor(private readonly parsed: ParsedPattern) {
    this.registerCount = this.from = this.to = 2 * parsed.groupCount;
  }

  program(): Program | null {
    const { groupCount, names, hasBackreference } = this.parsed;
    this.add(this.parsed.root);
    this.steps.push({ op: 'match' });
    return this.full
      ? null
      : {
          steps: this.steps,
          groupCount,
          names,
          registerCount: this.registerCount,
          memoSize: hasBackreference ? 0 : this.memoSize,
        };
  }

  private get full(): boolean {
    return this.steps.length > MAX_STEPS;
  }

  private add(node: PatternNode): void {
    const { steps, back } = this;
    if (this.full) {
      return;
    }
    switch (node.kind) {
      case 'char':
        steps.push({ op: 'char', set: node.set, back });
        return;
      case 'edge':
        steps.push({ op: 'edge', edge: node.edge, eachLine: node.eachLine });
        return;
      case 'backreference':
        steps.push({ op: 'same', groups: node.groups, ignoreCase: node.ignoreCase, back });
        return;
      case 'sequence':
        node.items.forEach((item) => this.add(item));
        return;
      case 'group':
        steps.push({ op: 'save', register: 2 * node.index });
        this.add(node.body);
        steps.push({ op: 'save', register: 2 * node.index + 1 });
        return;
      case 'choice': {
        const ends: Array<{ to: number }> = [];
        node.options.forEach((option, i) => {
          if (i === node.options.length - 1) {
            this.add(option);
            return;
          }
          const split = this.split();
          split.first = steps.length;
          this.add(option);
          const end = { op: 'jump' as const, to: 0 };
          steps.push(end);
          ends.push(end);
          split.second = steps.length;
        });
        for (const end of ends) {
          end.to = steps.length;
        }
        return;
      }
      case 'look':
        this.look(node);
        return;
      case 'repeat':
        this.repeat(node);
        return;
    }
  }

  private look({ behind, negate, body }: PatternNode & { kind: 'look' }): void {
    const { steps, from, to, back } = this;
    const look = { op: 'look' as const, negate, next: 0, memo: this.number(), from, to };
    steps.push(look);
    this.from = to; // the steps inside go back to their own repeats only
    this.back = behind;
    this.add(body);
    steps.push({ op: 'match' });
    [this.from, this.to, this.back] = [from, to, back];
    look.next = steps.length;
  }

  private repeat({ body, min, max, greedy, groups }: PatternNode & { kind: 'repeat' }): void {
    const { steps, to } = this;
    const clear = (): void => {
      if (groups[0] < groups[1]) {
        steps.push({ op: 'clear', from: 2 * groups[0], to: 2 * groups[1] });
      }
    };
    for (let i = 0; i < min && !this.full; i++) {
      clear();
      this.add(body);
    }
    // One more time, or stop. Only here is a time that matches nothing refused.
    const mayStay = shortest(body) === 0;
    const splits: Array<Step & { op: 'split' }> = [];
    for (let i = min; i < max && !this.full; i++) {
      const again = steps.length;
      const split = this.split();
      splits.push(split);
      split.first = steps.length;
      if (mayStay) {
        steps.push({ op: 'save', register: to });
        this.to = to + 1;
        this.registerCount = Math.max(this.registerCount, this.to);
      }
      clear();
      this.add(body);
      if (mayStay) {
        steps.push({ op: 'moved', register: to });
        this.to = to;
      }
      if (max === Infinity) {
        steps.push({ op: 'jump', to: again });
        break;
      }
    }
    for (const split of splits) {
      split.second = steps.length;
      if (!greedy) {
        [split.first, split.second] = [split.second, split.first];
      }
    }
  }

  private split(): Step & { op: 'split' } {
    const { from, to } = this;
    const split = { op: 'split' as const, first: 0, second: 0, memo: this.number(), from, to };
    this.steps.push(split);
    return split;
  }

  private number(): number {
    const memo = this.memoSize;
    this.memoSize += this.to - this.from + 1;
    return memo;
  }
}

/** The fewest characters `node` can match. */
export function shortest(node: PatternNode): number {
  switch (node.kind) {
    case 'char':
      return 1;
    case 'group':
      return shortest(node.body);
    case 'sequence':
      return node.items.reduce((sum, item) => sum + shortest(item), 0);
    case 'choice':
      return Math.min(...node.options.map(shortest));
    case 'repeat':
      return node.min === 0 ? 0 : node.min * shortest(node.body);
    default:
      return 0;
  }
}
