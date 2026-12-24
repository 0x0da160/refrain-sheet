// SPDX-License-Identifier: MIT
/**
 * How long `RegExp` can take to match a pattern against a text, at worst. It
 * tries one way after another, so the time is bounded by the number of ways
 * the pattern can be laid over the text: `(a+)+b` can split a run of 30
 * letters in 2^29 ways, and tries them all when no `b` follows.
 *
 * The bound may be far too high, never too low: a pattern over it is matched
 * in another way (`run.ts`), with the same result.
 */
import type { CharSet, PatternNode } from './parse';
import { shortest } from './program';

/**
 * What can follow a part, as the characters it can start with (none: the
 * match is complete, or the text has to end there); null when it cannot be
 * told.
 */
type Follow = readonly CharSet[] | null;

/** Pairs of character classes compared character by character, per pattern: more are taken to overlap. */
const MAX_COMPARED_PAIRS = 32;

export class PatternCost {
  /** The pairs compared so far. */
  private readonly compared = new Map<CharSet, Map<CharSet, boolean>>();
  private pairs = 0;
  /** Steps for one way through the pattern, without and with the characters its repeats read. */
  private readonly size: number;
  private readonly reach: number;

  constructor(private readonly root: PatternNode) {
    this.size = sizeOf(root);
    this.reach = longest(root);
  }

  /** The power of two that the steps of finding every match in a text of `length` stay below. */
  bound(length: number): number {
    const starts = startsAtEdge(this.root) ? 0 : Math.log2(length + 1);
    const steps = Math.min(length, this.reach) + this.size + 1;
    return starts + this.ways(this.root, length, []) + Math.log2(steps);
  }

  /** The power of two of the ways `node` can match, tried when what follows fails. */
  private ways(node: PatternNode, length: number, follow: Follow): number {
    switch (node.kind) {
      case 'char':
      case 'edge':
      case 'backreference':
        return 0;
      case 'group':
        return this.ways(node.body, length, follow);
      case 'look':
        return Math.log2(length + 1) + this.ways(node.body, length, []);
      case 'choice': {
        const ways = node.options.map((option) => this.ways(option, length, follow));
        // Options that start with different characters: one at most gets past its first.
        const starts = node.options.map((option) => startOf(option, null));
        const one = starts.every((start, i) =>
          starts.slice(0, i).every((other) => start?.every((set) => this.apart(set, other)) ?? false),
        );
        return one ? Math.max(...ways) : Math.log2(ways.reduce((sum, each) => sum + 2 ** each, 0));
      }
      case 'sequence': {
        let sum = 0;
        let after = follow;
        for (let i = node.items.length - 1; i >= 0; i--) {
          sum += this.ways(node.items[i], length, after);
          after = startOf(node.items[i], after);
        }
        return sum;
      }
      case 'repeat': {
        const { body, min, max } = node;
        const times = Math.min(max, Math.max(min, Math.floor(length / Math.max(1, shortest(body))) + 1));
        const again = max > 1 ? join(startOf(body, null), follow) : follow;
        const inside = this.ways(body, length, again);
        if (body.kind === 'char' && this.apart(body.set, follow)) {
          return 0; // giving a character back never helps: what follows cannot start with it
        }
        return Math.log2(times - min + 1) + (inside === 0 ? 0 : times * inside);
      }
    }
  }

  /** Whether no character is in both `set` and one of `follow`. */
  private apart(set: CharSet, follow: Follow): boolean {
    return follow !== null && follow.every((other) => !this.overlap(set, other));
  }

  private overlap(a: CharSet, b: CharSet): boolean {
    const quick = a.sharesAtOnce(b) ?? this.compared.get(a)?.get(b);
    if (quick !== undefined) {
      return quick;
    }
    if (this.pairs >= MAX_COMPARED_PAIRS) {
      return true;
    }
    this.pairs += 1;
    const found = a.shares(b);
    const pairs = this.compared.get(a) ?? new Map<CharSet, boolean>();
    this.compared.set(a, pairs.set(b, found));
    return found;
  }
}

/** Longest list of what can follow; past it, anything can. */
const MAX_FOLLOW = 64;

function join(a: Follow, b: Follow): Follow {
  return a === null || b === null || a.length + b.length > MAX_FOLLOW ? null : [...a, ...b];
}

/** The characters `node` can start with, or what follows it when it can match nothing. */
function startOf(node: PatternNode, after: Follow): Follow {
  switch (node.kind) {
    case 'char':
      return [node.set];
    case 'edge':
      return node.edge !== '$' ? after : node.eachLine ? null : [];
    case 'group':
      return startOf(node.body, after);
    case 'look':
    case 'backreference':
      return null;
    case 'choice':
      return node.options.map((option) => startOf(option, after)).reduce(join);
    case 'sequence':
      return node.items.reduceRight<Follow>((next, item) => startOf(item, next), after);
    case 'repeat': {
      const own = shortest(node.body) === 0 ? null : startOf(node.body, null);
      return node.min > 0 ? own : join(own, after);
    }
  }
}

/** The most characters `node` can read. */
function longest(node: PatternNode): number {
  switch (node.kind) {
    case 'char':
      return 1;
    case 'edge':
      return 0;
    case 'group':
      return longest(node.body);
    case 'sequence':
      return node.items.reduce((sum, item) => sum + longest(item), 0);
    case 'choice':
      return Math.max(...node.options.map(longest));
    case 'repeat':
      return node.max === 0 ? 0 : node.max * Math.max(1, longest(node.body));
    default:
      return Infinity;
  }
}

function sizeOf(node: PatternNode): number {
  switch (node.kind) {
    case 'group':
    case 'look':
      return 1 + sizeOf(node.body);
    case 'sequence':
      return node.items.reduce((sum, item) => sum + sizeOf(item), 1);
    case 'choice':
      return node.options.reduce((sum, option) => sum + sizeOf(option), 1);
    case 'repeat':
      return 1 + Math.max(1, node.min) * sizeOf(node.body);
    default:
      return 1;
  }
}

/** Whether the pattern can only match at the start of the text. */
function startsAtEdge(node: PatternNode): boolean {
  switch (node.kind) {
    case 'edge':
      return node.edge === '^' && !node.eachLine;
    case 'group':
      return startsAtEdge(node.body);
    case 'sequence':
      return node.items.length > 0 && startsAtEdge(node.items[0]);
    case 'choice':
      return node.options.every(startsAtEdge);
    default:
      return false;
  }
}
