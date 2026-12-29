// SPDX-License-Identifier: MIT
/**
 * A regular expression's source as a tree. `RegExp` has already accepted the
 * source, so this only finds where each part starts and ends; what a single
 * character, class or escape matches is asked of `RegExp` itself, one
 * character at a time, which costs the same for every pattern.
 */

const CODE_UNITS = 0x10000;
const [NO, YES] = [1, 2];

/** The characters (UTF-16 code units) that a part of one character matches: `a`, `\d`, `[^,]`. */
export class CharSet {
  private readonly pattern: RegExp;
  /** What was asked before, by code unit. */
  private readonly known = new Uint8Array(CODE_UNITS);

  /** `literal` is the character itself, for a part that is one character written plainly. */
  constructor(
    source: string,
    private readonly flags: string,
    private readonly literal: string | null,
  ) {
    this.pattern = new RegExp(`^${source}$`, flags);
  }

  has(code: number): boolean {
    let found = this.known[code];
    if (found === 0) {
      found = this.pattern.test(String.fromCharCode(code)) ? YES : NO;
      this.known[code] = found;
    }
    return found === YES;
  }

  /** Whether a character is in both sets, or null when only a comparison of every character tells. */
  sharesAtOnce(other: CharSet): boolean | null {
    if (this === other) {
      return true;
    }
    if (this.flags === other.flags) {
      if (this.literal !== null) return other.has(this.literal.charCodeAt(0));
      if (other.literal !== null) return this.has(other.literal.charCodeAt(0));
    }
    return null;
  }

  shares(other: CharSet): boolean {
    for (let code = 0; code < CODE_UNITS; code++) {
      if (this.has(code) && other.has(code)) {
        return true;
      }
    }
    return false;
  }
}

export type PatternNode =
  | { readonly kind: 'char'; readonly set: CharSet }
  /** In the order they are matched: from the last one inside a look-behind. */
  | { readonly kind: 'sequence'; readonly items: readonly PatternNode[] }
  | { readonly kind: 'choice'; readonly options: readonly PatternNode[] }
  | {
      readonly kind: 'repeat';
      readonly body: PatternNode;
      readonly min: number;
      readonly max: number;
      readonly greedy: boolean;
      /** The groups inside the body, which start over each time: from (included), to (excluded). */
      readonly groups: readonly [number, number];
    }
  | { readonly kind: 'group'; readonly index: number; readonly body: PatternNode }
  | { readonly kind: 'look'; readonly behind: boolean; readonly negate: boolean; readonly body: PatternNode }
  | { readonly kind: 'edge'; readonly edge: '^' | '$' | 'b' | 'B'; readonly eachLine: boolean }
  /** The text of an earlier group again: the first of these that took part in the match. */
  | { readonly kind: 'backreference'; readonly groups: readonly number[]; readonly ignoreCase: boolean };

export interface ParsedPattern {
  readonly root: PatternNode;
  /** How many capturing groups there are. */
  readonly groupCount: number;
  /** The groups with names (one name can stand in several alternatives). */
  readonly names: ReadonlyMap<string, readonly number[]>;
  readonly hasBackreference: boolean;
}

const QUANTIFIER = /(?:([*+?])|\{(\d+)(?:(,)(\d*))?\})(\??)/y;
const GROUP_NAME = /\(\?<(?![=!])([^>]*)>/y;
/** An escape that stands for one character. A `\c` with no letter after it is a backslash on its own. */
const CHAR_ESCAPE = /\\(?:c[A-Za-z]|x[0-9A-Fa-f]{2}|u[0-9A-Fa-f]{4}|[0-3][0-7]{0,2}|[4-7][0-7]?|(?!c)[^])/y;
const CLASS = /\[(?:\\[^]|[^\]\\])*\]/y;

/** `(?i:…)`, `(?-i:…)`, `(?s-im:…)`: flags for one part. */
const FLAGS_GROUP = /\(\?([ims]*)(?:-([ims]*))?:/y;

/** Read `source`, with the flags `i` and `m` or not, or null when it uses syntax this does not know. */
export function parsePattern(source: string, flags: string): ParsedPattern | null {
  const reader = new Reader(source, flags);
  const root = reader.choice();
  return root && reader.done
    ? {
        root,
        groupCount: reader.groupCount,
        names: reader.names,
        hasBackreference: reader.hasBackreference,
      }
    : null;
}

class Reader {
  readonly groupCount: number;
  readonly names = new Map<string, number[]>();
  hasBackreference = false;
  private at = 0;
  private opened = 0;
  /** Whether the part being read is matched from right to left. */
  private backward = false;
  private readonly sets = new Map<string, CharSet>();

  constructor(
    private readonly source: string,
    /** The flags of the part being read: `i`, `m` and `s`. */
    private flags: string,
  ) {
    // What `\1` and `\k` mean depends on the groups of the whole pattern.
    let count = 0;
    for (let i = 0; i < source.length; i++) {
      if (source[i] === '\\') {
        i += 1;
      } else if (source[i] === '[') {
        i += (match(CLASS, source, i)?.[0].length ?? 1) - 1;
      } else if (source[i] === '(') {
        const name = match(GROUP_NAME, source, i)?.[1];
        if (name !== undefined) {
          this.names.set(name, [...(this.names.get(name) ?? []), count]);
        }
        count += name !== undefined || source[i + 1] !== '?' ? 1 : 0;
      }
    }
    this.groupCount = count;
  }

  get done(): boolean {
    return this.at === this.source.length;
  }

  choice(): PatternNode | null {
    const options: PatternNode[] = [];
    do {
      const option = this.sequence();
      if (!option) {
        return null;
      }
      options.push(option);
    } while (this.take('|'));
    return options.length === 1 ? options[0] : { kind: 'choice', options };
  }

  private sequence(): PatternNode | null {
    const items: PatternNode[] = [];
    while (!this.done && this.source[this.at] !== '|' && this.source[this.at] !== ')') {
      const before = this.opened;
      const atom = this.atom();
      if (!atom) {
        return null;
      }
      items.push(this.repeated(atom, before));
    }
    return items.length === 1
      ? items[0]
      : { kind: 'sequence', items: this.backward ? items.reverse() : items };
  }

  /** `atom` with the quantifier after it, if any. */
  private repeated(body: PatternNode, firstGroup: number): PatternNode {
    const found = match(QUANTIFIER, this.source, this.at);
    if (!found) {
      return body;
    }
    this.at += found[0].length;
    const [, mark, least, comma, most, lazy] = found;
    const min = mark === undefined ? Number(least) : mark === '+' ? 1 : 0;
    const max =
      mark !== undefined
        ? mark === '?'
          ? 1
          : Infinity
        : comma === undefined
          ? min
          : most === ''
            ? Infinity
            : Number(most);
    return { kind: 'repeat', body, min, max, greedy: lazy === '', groups: [firstGroup, this.opened] };
  }

  private atom(): PatternNode | null {
    const { source, at } = this;
    switch (source[at]) {
      case '(':
        return this.group();
      case '^':
      case '$':
        this.at += 1;
        return { kind: 'edge', edge: source[at] as '^' | '$', eachLine: this.flags.includes('m') };
      case '.':
        return this.char(1);
      case '[':
        return this.char(match(CLASS, source, at)?.[0].length ?? 1);
      case '\\':
        return this.escape();
      default:
        this.at += 1;
        return this.set(`\\u${source.charCodeAt(at).toString(16).padStart(4, '0')}`, source[at]);
    }
  }

  private group(): PatternNode | null {
    const { source, flags, backward } = this;
    const open = this.at;
    const name = match(GROUP_NAME, source, open);
    const change = match(FLAGS_GROUP, source, open);
    let wrap: (body: PatternNode) => PatternNode;
    if (name || source[open + 1] !== '?') {
      const index = this.opened;
      this.opened += 1;
      this.at += name ? name[0].length : 1;
      wrap = (body) => ({ kind: 'group', index, body });
    } else if (change) {
      this.at += change[0].length;
      const [, on, off = ''] = change;
      this.flags = [...'ims']
        .filter((f) => on.includes(f) || (flags.includes(f) && !off.includes(f)))
        .join('');
      wrap = (body) => body;
    } else {
      const behind = source[open + 2] === '<';
      const mark = source[open + (behind ? 3 : 2)];
      if (mark !== '=' && mark !== '!') {
        return null;
      }
      this.at += behind ? 4 : 3;
      this.backward = behind;
      wrap = (body) => ({ kind: 'look', behind, negate: mark === '!', body });
    }
    const body = this.choice();
    this.flags = flags;
    this.backward = backward;
    return body && this.take(')') ? wrap(body) : null;
  }

  private escape(): PatternNode | null {
    const { source, at, names } = this;
    const next = source[at + 1];
    if (next === 'b' || next === 'B') {
      this.at += 2;
      return { kind: 'edge', edge: next, eachLine: false };
    }
    const number = match(/\\([1-9]\d*)/y, source, at);
    if (number && Number(number[1]) <= this.groupCount) {
      this.at += number[0].length;
      return this.backreference([Number(number[1]) - 1]);
    }
    const name = names.size > 0 ? match(/\\k<([^>]*)>/y, source, at) : null;
    if (name) {
      this.at += name[0].length;
      const groups = names.get(name[1]);
      return groups ? this.backreference(groups) : null; // null: the name is spelled with an escape
    }
    const char = match(CHAR_ESCAPE, source, at);
    if (!char) {
      this.at += 1;
      return this.set('\\\\', '\\');
    }
    return this.char(char[0].length);
  }

  private backreference(groups: readonly number[]): PatternNode {
    this.hasBackreference = true;
    return { kind: 'backreference', groups, ignoreCase: this.flags.includes('i') };
  }

  /** The next `length` characters of the source, which match one character. */
  private char(length: number): PatternNode {
    const text = this.source.slice(this.at, this.at + length);
    this.at += length;
    return this.set(text, null);
  }

  private set(source: string, literal: string | null): PatternNode {
    const key = `${this.flags} ${source}`;
    let set = this.sets.get(key);
    if (!set) {
      set = new CharSet(source, this.flags, literal);
      this.sets.set(key, set);
    }
    return { kind: 'char', set };
  }

  private take(char: string): boolean {
    if (this.source[this.at] !== char) {
      return false;
    }
    this.at += 1;
    return true;
  }
}

function match(sticky: RegExp, text: string, at: number): RegExpExecArray | null {
  sticky.lastIndex = at;
  return sticky.exec(text);
}
